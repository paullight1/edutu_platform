import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import type { PoolClient } from "pg";
import { DocumentsService } from "../documents/documents.service";
import {
  renderDocument,
  type DocumentContent,
} from "../documents/documents-render";
import { MessagingChannels } from "../messaging/messaging-channels";
import {
  ChatSendRejected,
  type MessagingChannel,
  type SendChatText,
} from "../messaging/messaging-channel";
import type { WhatsAppReply } from "./whatsapp-meta";
import { WhatsAppStore, type InboxRow } from "./whatsapp-store";
import { WhatsAppTurnService } from "./whatsapp-turn.service";

const REPLY_WINDOW = 24 * 60 * 60 * 1000;

@Injectable()
export class WhatsAppWorker {
  private running = false;
  private readonly logger = new Logger(WhatsAppWorker.name);

  constructor(
    private readonly channels: MessagingChannels,
    private readonly store: WhatsAppStore,
    private readonly turns: WhatsAppTurnService,
    private readonly documents: DocumentsService,
  ) {}

  @Cron("*/3 * * * * *")
  async drain() {
    if (this.running) return;
    this.running = true;
    try {
      // Leave a pool connection available for domain services even on small deployments.
      const channels = this.channels.enabled();
      const batchSize = channels.length > 1 ? 1 : 10;
      for (const channel of channels) {
        try {
          await this.store.withWorker(channel.key, async (client) => {
            for (let i = 0; i < batchSize; i++) {
              const job = await this.store.next(client, channel.key);
              if (!job) break;
              await this.process(client, channel, job);
            }
          });
        } catch {
          this.logger.error(channel.provider + " inbox worker failed");
        }
      }
    } finally {
      this.running = false;
    }
  }

  private async process(
    client: PoolClient,
    channel: MessagingChannel,
    job: InboxRow,
  ) {
    const channelKey = channel.key;
    const id = job.message_id;
    if (
      Date.now() - job.message_at.getTime() >= REPLY_WINDOW - 60_000 ||
      job.message_at.getTime() > Date.now() + 5 * 60_000
    ) {
      await this.store.update(client, channelKey, id, "failed");
      return;
    }
    let reply = job.reply;
    let bindingId = job.binding_id;
    if (job.state === "queued") {
      const control =
        /^(?:stop|updates off|reminders off|voice off|unlink)$/i.test(
          job.payload?.text ?? "",
        );
      if (
        !job.payload ||
        (!control &&
          ((!job.received_binding_id &&
            (await this.store.overRate(channelKey, job))) ||
            (await this.store.hasNewerTurn(client, channelKey, job))))
      ) {
        await this.store.update(client, channelKey, id, "failed");
        return;
      }
      const unlinking = /^unlink$/i.test(job.payload.text ?? "");
      const binding =
        job.received_binding_id || unlinking
          ? await this.store.binding(channelKey, job.sender)
          : null;
      const currentBinding = binding?.binding_id ?? null;
      if (currentBinding !== job.received_binding_id) {
        await this.store.update(client, channelKey, id, "failed");
        return;
      }
      const limit =
        binding && !control ? await this.store.takeTurn(binding.user_id) : "ok";
      if (limit === "silent") {
        await this.store.update(client, channelKey, id, "failed");
        return;
      }
      await this.store.update(client, channelKey, id, "processing");
      bindingId = unlinking ? null : currentBinding;
      try {
        reply =
          limit === "ok"
            ? await this.turns.reply(channel, job.payload, binding)
            : {
                text:
                  limit === "day"
                    ? "You reached the daily chat request limit across WhatsApp and Telegram. It resets at 00:00 UTC."
                    : "You reached the chat request limit across WhatsApp and Telegram. Try again in a minute.",
              };
      } catch {
        this.logger.warn(channel.provider + " turn failed");
        reply = {
          text: "I couldn't finish that request. Check your Edutu account before trying again, or reply SUPPORT.",
        };
      }
      if (control && (await this.store.overRate(channelKey, job))) {
        await this.store.update(client, channelKey, id, "handled");
        return;
      }
      await this.store.update(client, channelKey, id, "ready", {
        reply,
        bindingId,
      });
    }
    if (
      !reply ||
      Date.now() - job.message_at.getTime() >= REPLY_WINDOW - 30_000
    ) {
      await this.store.update(client, channelKey, id, "failed");
      return;
    }
    await this.deliver(client, channel, job, reply, bindingId);
  }

  private async deliver(
    client: PoolClient,
    channel: MessagingChannel,
    job: InboxRow,
    reply: WhatsAppReply,
    bindingId: string | null,
  ) {
    const channelKey = channel.key;
    const id = job.message_id;
    let sendReply: SendChatText = (recipient, text) =>
      channel.transport.send(recipient, text);
    if (reply.file) {
      try {
        const binding = await this.store.binding(channelKey, job.sender);
        if (!binding || binding.binding_id !== bindingId) {
          await this.store.update(client, channelKey, id, "failed");
          return;
        }
        const document = await this.documents.get(
          binding.user_id,
          reply.file.documentId,
        );
        const buffer = await renderDocument(
          document.title,
          document.content as DocumentContent,
          "pdf",
        );
        // The file is owned by the current binding. No signed link is shared.
        const filename = reply.file.fileName;
        const sendPdf = await this.store.whileLinked(
          client,
          channelKey,
          job.sender,
          binding.binding_id,
          () => channel.transport.preparePdf(buffer, filename),
        );
        if (!sendPdf) {
          await this.store.update(client, channelKey, id, "failed");
          return;
        }
        sendReply = sendPdf;
      } catch {
        reply = {
          text:
            "I couldn't attach the PDF. Open " +
            channel.appUrl +
            "/app/documents to download it.",
        };
      }
    }
    await this.store.update(client, channelKey, id, "sending");
    try {
      const send = (recipient: string) => sendReply(recipient, reply.text);
      const providerId = bindingId
        ? await this.store.whileLinked(
            client,
            channelKey,
            job.sender,
            bindingId,
            send,
          )
        : await send(
            await this.store.deliveryRecipient(client, channelKey, job.sender),
          );
      await this.store.update(
        client,
        channelKey,
        id,
        providerId ? "sent" : "failed",
        { providerId: providerId ?? undefined },
      );
    } catch (error) {
      if (
        error instanceof ChatSendRejected &&
        error.status === 429 &&
        (await this.store.retryRejectedSend(
          client,
          channelKey,
          id,
          reply,
          bindingId,
          error.retryAfter,
        ))
      )
        return;
      const definitelyRejected =
        error instanceof ChatSendRejected && error.status < 500;
      await this.store.update(
        client,
        channelKey,
        id,
        definitelyRejected ? "failed" : "uncertain",
      );
      this.logger.warn(channel.provider + " reply delivery failed");
    }
  }
}
