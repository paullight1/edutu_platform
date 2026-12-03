import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import type { PoolClient } from "pg";
import { DocumentsService } from "../documents/documents.service";
import {
  renderDocument,
  type DocumentContent,
} from "../documents/documents-render";
import { WhatsAppConfig } from "./whatsapp-config";
import { MetaMessageRejected, type WhatsAppReply } from "./whatsapp-meta";
import { WhatsAppStore, type InboxRow } from "./whatsapp-store";
import { WhatsAppTurnService } from "./whatsapp-turn.service";

const REPLY_WINDOW = 24 * 60 * 60 * 1000;
type Channel = NonNullable<ReturnType<WhatsAppConfig["get"]>>;

@Injectable()
export class WhatsAppWorker {
  private running = false;
  private readonly logger = new Logger(WhatsAppWorker.name);

  constructor(
    private readonly config: WhatsAppConfig,
    private readonly store: WhatsAppStore,
    private readonly turns: WhatsAppTurnService,
    private readonly documents: DocumentsService,
  ) {}

  @Cron("*/3 * * * * *")
  async drain() {
    const channel = this.config.get();
    if (!channel || this.running) return;
    this.running = true;
    try {
      await this.store.withWorker(channel.phoneId, async (client) => {
        for (let i = 0; i < 10; i++) {
          const job = await this.store.next(client, channel.phoneId);
          if (!job) return;
          await this.process(client, channel, job);
        }
      });
    } catch {
      this.logger.error("WhatsApp inbox worker failed");
    } finally {
      this.running = false;
    }
  }

  private async process(client: PoolClient, channel: Channel, job: InboxRow) {
    const { phoneId } = channel;
    const id = job.message_id;
    if (
      Date.now() - job.message_at.getTime() >= REPLY_WINDOW - 60_000 ||
      job.message_at.getTime() > Date.now() + 5 * 60_000
    ) {
      await this.store.update(client, phoneId, id, "failed");
      return;
    }
    let reply = job.reply;
    let bindingId = job.binding_id;
    if (job.state === "queued") {
      if (
        !job.payload ||
        (await this.store.overRate(phoneId, job)) ||
        (await this.store.hasNewerTurn(client, phoneId, job))
      ) {
        await this.store.update(client, phoneId, id, "failed");
        return;
      }
      const unlinking = /^unlink$/i.test(job.payload.text ?? "");
      const binding =
        job.received_binding_id || unlinking
          ? await this.store.binding(phoneId, job.sender)
          : null;
      const currentBinding = binding?.binding_id ?? null;
      if (currentBinding !== job.received_binding_id) {
        await this.store.update(client, phoneId, id, "failed");
        return;
      }
      await this.store.update(client, phoneId, id, "processing");
      bindingId = unlinking ? null : currentBinding;
      try {
        reply = await this.turns.reply(channel, job.payload, binding);
      } catch {
        this.logger.warn("WhatsApp turn failed");
        reply = {
          text: "I couldn't finish that request. Check your Edutu account before trying again, or reply SUPPORT.",
        };
      }
      await this.store.update(client, phoneId, id, "ready", {
        reply,
        bindingId,
      });
    }
    if (
      !reply ||
      Date.now() - job.message_at.getTime() >= REPLY_WINDOW - 30_000
    ) {
      await this.store.update(client, phoneId, id, "failed");
      return;
    }
    await this.deliver(client, channel, job, reply, bindingId);
  }

  private async deliver(
    client: PoolClient,
    channel: Channel,
    job: InboxRow,
    reply: WhatsAppReply,
    bindingId: string | null,
  ) {
    const { phoneId } = channel;
    const id = job.message_id;
    let media: { id: string; filename: string } | undefined;
    if (reply.file) {
      try {
        const binding = await this.store.binding(phoneId, job.sender);
        if (!binding || binding.binding_id !== bindingId) {
          await this.store.update(client, phoneId, id, "failed");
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
        const mediaId = await this.store.whileLinked(
          client,
          phoneId,
          job.sender,
          binding.binding_id,
          () => channel.meta.uploadPdf(buffer, filename),
        );
        if (!mediaId) {
          await this.store.update(client, phoneId, id, "failed");
          return;
        }
        media = { id: mediaId, filename };
      } catch {
        reply = {
          text:
            "Your CV was saved in Edutu, but I couldn't attach the PDF. Open " +
            channel.appUrl +
            "/app/documents to download it.",
        };
      }
    }
    await this.store.update(client, phoneId, id, "sending");
    try {
      const send = (recipient: string) =>
        channel.meta.send(recipient, reply.text, media);
      const providerId = bindingId
        ? await this.store.whileLinked(
            client,
            phoneId,
            job.sender,
            bindingId,
            send,
          )
        : await send(
            await this.store.deliveryRecipient(client, phoneId, job.sender),
          );
      await this.store.update(
        client,
        phoneId,
        id,
        providerId ? "sent" : "failed",
        { providerId: providerId ?? undefined },
      );
    } catch (error) {
      if (
        error instanceof MetaMessageRejected &&
        error.status === 429 &&
        (await this.store.retryRejectedSend(
          client,
          phoneId,
          id,
          reply,
          bindingId,
        ))
      )
        return;
      const definitelyRejected =
        error instanceof MetaMessageRejected && error.status < 500;
      await this.store.update(
        client,
        phoneId,
        id,
        definitelyRejected ? "failed" : "uncertain",
      );
      this.logger.warn("WhatsApp reply delivery failed");
    }
  }
}
