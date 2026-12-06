import { z } from "zod";
import {
  CV_MIME_TYPES,
  MAX_MEDIA_BYTES,
  readBoundedMedia,
  truncate,
} from "../messaging/chat-media";
import {
  ChatSendRejected,
  type ChatTransport,
  type InboundMessage,
} from "../messaging/messaging-channel";

const userId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const fileId = z.string().regex(/^[A-Za-z0-9_-]{1,512}$/);
const privateUpdate = z.object({
  update_id: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  message: z.object({
    date: z.number().int().positive(),
    from: z.object({ id: userId, is_bot: z.literal(false) }),
    chat: z.object({ id: userId, type: z.literal("private") }),
    // Business chats and messages from other bots can represent other parties.
    business_connection_id: z.never().optional(),
    sender_chat: z.never().optional(),
    via_bot: z.never().optional(),
    forward_origin: z.never().optional(),
    guest_query_id: z.never().optional(),
    text: z.string().max(4096).optional(),
    voice: z
      .object({ file_id: fileId, mime_type: z.string().max(150).optional() })
      .optional(),
    document: z
      .object({
        file_id: fileId,
        file_name: z.string().min(1).max(255).optional(),
        mime_type: z.string().max(150).optional(),
      })
      .optional(),
  }),
});

function commandText(text: string) {
  const start = /^\/start(?: (link|matches|link_([a-f0-9]{24})))?$/i.exec(text);
  if (start) {
    if (start[2]) return "LINK " + start[2];
    return start[1]?.toUpperCase() ?? "HELP";
  }
  if (text === "/settings") return "SETTINGS";
  if (
    /^\/(?:help|link|unlink|stop|matches|deadlines|profile|support)$/i.test(
      text,
    )
  )
    return text.slice(1).toUpperCase();
  return text;
}

export function decodeTelegramUpdate(
  body: unknown,
  now = Date.now(),
): InboundMessage | null {
  const parsed = privateUpdate.safeParse(body);
  if (!parsed.success) return null;
  const { message, update_id } = parsed.data;
  const at = message.date * 1000;
  if (
    message.from.id !== message.chat.id ||
    at < now - 86_400_000 ||
    at > now + 300_000
  )
    return null;
  const item = { id: String(update_id), sender: String(message.from.id), at };
  if (message.text) return { ...item, text: commandText(message.text.trim()) };
  if (message.voice)
    return {
      ...item,
      audio: {
        id: message.voice.file_id,
        mime_type: message.voice.mime_type ?? "audio/ogg",
      },
    };
  if (message.document)
    return {
      ...item,
      document: {
        id: message.document.file_id,
        filename: message.document.file_name ?? "document",
        mime_type: message.document.mime_type ?? "application/octet-stream",
      },
    };
  return null;
}

export class TelegramBot implements ChatTransport {
  constructor(private readonly token: string) {}

  private async call(method: string, body: Record<string, unknown> | FormData) {
    const multipart = body instanceof FormData;
    const response = await fetch(
      "https://api.telegram.org/bot" + this.token + "/" + method,
      {
        method: "POST",
        headers: multipart ? undefined : { "Content-Type": "application/json" },
        body: multipart ? body : JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      },
    );
    const result = z
      .object({
        ok: z.boolean(),
        result: z.unknown().optional(),
        error_code: z.number().int().optional(),
        parameters: z
          .object({ retry_after: z.number().int().positive().optional() })
          .optional(),
      })
      .safeParse(await response.json().catch(() => null));
    if (!response.ok || (result.success && !result.data.ok))
      throw new ChatSendRejected(
        result.success
          ? (result.data.error_code ?? response.status)
          : response.status,
        result.success ? result.data.parameters?.retry_after : undefined,
      );
    if (!result.success) throw new Error("Invalid Telegram response");
    return result.data.result;
  }

  private async downloadFile(id: string, limit: number) {
    const file = z
      .object({
        file_path: z.string().min(1).max(512),
        file_size: z.number().int().positive().max(limit).optional(),
      })
      .parse(await this.call("getFile", { file_id: fileId.parse(id) }));
    if (
      !file.file_path
        .split("/")
        .every(
          (part) => /^[\w.-]+$/.test(part) && part !== "." && part !== "..",
        )
    )
      throw new Error("Invalid Telegram file path");
    const response = await fetch(
      "https://api.telegram.org/file/bot" + this.token + "/" + file.file_path,
      {
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      },
    );
    return readBoundedMedia(response, limit);
  }

  async download(file: NonNullable<InboundMessage["document"]>) {
    if (!CV_MIME_TYPES.has(file.mime_type))
      throw new Error("Unsupported document format");
    return this.downloadFile(file.id, MAX_MEDIA_BYTES);
  }

  async downloadVoice(file: NonNullable<InboundMessage["audio"]>) {
    if (file.mime_type.split(";")[0].trim().toLowerCase() !== "audio/ogg")
      throw new Error("Unsupported voice format");
    return this.downloadFile(file.id, 2 * 1024 * 1024);
  }

  async send(recipient: string, text: string) {
    const result = await this.call("sendMessage", {
      chat_id: recipient,
      text: truncate(text, 4096),
      link_preview_options: { is_disabled: true },
    });
    return this.messageId(result);
  }

  async preparePdf(bytes: Buffer, filename: string) {
    return async (recipient: string, caption: string) => {
      const form = new FormData();
      form.set("chat_id", recipient);
      form.set("caption", truncate(caption, 1024));
      form.set(
        "document",
        new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
        filename,
      );
      return this.messageId(await this.call("sendDocument", form));
    };
  }

  private messageId(result: unknown) {
    // Telegram message IDs are unique within their chat.
    const sent = z
      .object({ message_id: z.number().int(), chat: z.object({ id: userId }) })
      .parse(result);
    return sent.chat.id + "/" + sent.message_id;
  }
}
