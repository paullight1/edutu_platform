import {
  CV_MIME_TYPES,
  MAX_MEDIA_BYTES,
  equalSecret,
  readBoundedMedia,
  truncate,
} from "../messaging/chat-media";
export {
  CV_MIME_TYPES,
  equalSecret,
  readBoundedMedia,
} from "../messaging/chat-media";
import { createHmac } from "node:crypto";
import { z } from "zod";
import {
  ChatSendRejected,
  type ChatTransport,
  type InboundMessage,
} from "../messaging/messaging-channel";
export type {
  InboundMessage,
  ChatReply as WhatsAppReply,
} from "../messaging/messaging-channel";

const metaId = z.string().regex(/^[a-zA-Z0-9_.=+:/-]{1,300}$/);
const numericId = z.string().regex(/^\d{1,30}$/);
const businessScopedUserId = z.string().regex(/^[A-Z]{2}\.[a-zA-Z0-9]{1,128}$/);
const record = z.record(z.string(), z.unknown());
const envelope = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      changes: z.array(z.object({ field: z.string(), value: record })),
    }),
  ),
});
const message = z.object({
  id: metaId,
  from: z.unknown().optional(),
  from_user_id: z.unknown().optional(),
  timestamp: z.string().regex(/^\d{1,12}$/),
  type: z.string(),
  text: z.object({ body: z.string().max(4096) }).optional(),
  audio: z.object({ id: numericId, mime_type: z.string().max(150) }).optional(),
  document: z
    .object({
      id: numericId,
      filename: z.string().min(1).max(255),
      mime_type: z.string().max(150),
      caption: z.string().max(1024).optional(),
    })
    .optional(),
});
const deliveryStatus = z.object({
  id: metaId,
  status: z.enum(["sent", "delivered", "read", "failed"]),
  timestamp: z.string().regex(/^\d{1,12}$/),
});

export type WhatsAppDeliveryStatus = {
  id: string;
  status: z.infer<typeof deliveryStatus>["status"];
  at: number;
};

export class MetaMessageRejected extends ChatSendRejected {}

export function validSignature(
  body: Buffer,
  signature: string,
  secret: string,
): boolean {
  return (
    /^sha256=[0-9a-f]{64}$/.test(signature) &&
    equalSecret(
      signature,
      "sha256=" + createHmac("sha256", secret).update(body).digest("hex"),
    )
  );
}

function* messageChanges(
  payload: unknown,
  phoneId: string,
  field = "messages",
) {
  const parsed = envelope.safeParse(payload);
  if (!parsed.success) return;
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (
        change.field === field &&
        record.safeParse(change.value.metadata).data?.phone_number_id ===
          phoneId
      ) {
        yield change.value;
      }
    }
  }
}

export function decodeMessages(
  payload: unknown,
  phoneId: string,
): InboundMessage[] {
  const result: InboundMessage[] = [];
  for (const { messages } of messageChanges(payload, phoneId)) {
    if (!Array.isArray(messages)) continue;
    for (const raw of messages) {
      const parsedMessage = message.safeParse(raw);
      if (!parsedMessage.success) continue;
      const item = parsedMessage.data;
      // A business-scoped ID stays usable when a username hides the phone number.
      const scopedSender = businessScopedUserId.safeParse(
        item.from_user_id,
      ).data;
      const phoneSender = numericId.safeParse(item.from).data;
      const sender = scopedSender ?? phoneSender;
      if (!sender) continue;
      result.push({
        id: item.id,
        sender,
        ...(scopedSender && phoneSender ? { legacySender: phoneSender } : {}),
        at: Number(item.timestamp) * 1000,
        text: item.type === "text" ? item.text?.body.trim() : undefined,
        audio: item.type === "audio" ? item.audio : undefined,
        document: item.type === "document" ? item.document : undefined,
      });
    }
  }
  return result;
}

export function decodeDeliveryStatuses(
  payload: unknown,
  phoneId: string,
): WhatsAppDeliveryStatus[] {
  const result: WhatsAppDeliveryStatus[] = [];
  for (const { statuses } of messageChanges(payload, phoneId)) {
    if (!Array.isArray(statuses)) continue;
    for (const raw of statuses) {
      const parsed = deliveryStatus.safeParse(raw);
      if (parsed.success) {
        const { id, status, timestamp } = parsed.data;
        result.push({ id, status, at: Number(timestamp) * 1000 });
      }
    }
  }
  return result;
}

const callStatus = z.object({
  id: metaId,
  status: z.enum(["ACCEPTED", "REJECTED"]),
});
const callEvent = z.object({
  id: metaId,
  event: z.enum(["connect", "terminate"]),
  direction: z.literal("BUSINESS_INITIATED"),
  biz_opaque_callback_data: z.string().uuid().optional(),
  session: z
    .object({
      sdp_type: z.literal("answer"),
      sdp: z.string().min(1).max(65536),
    })
    .optional(),
});
export type CallSignal = {
  id: string;
  localId?: string;
  answer?: string;
  accepted?: boolean;
  ended?: boolean;
};
export function decodeCallSignals(payload: unknown, phone: string) {
  const signals: CallSignal[] = [];
  for (const value of messageChanges(payload, phone, "calls")) {
    for (const raw of Array.isArray(value.calls) ? value.calls : []) {
      const call = callEvent.safeParse(raw).data;
      if (
        call &&
        (call.event === "terminate" ||
          (call.session && Buffer.byteLength(call.session.sdp) <= 65536))
      )
        signals.push({
          id: call.id,
          localId: call.biz_opaque_callback_data,
          answer: call.session?.sdp,
          ended: call.event === "terminate",
        });
    }
    for (const raw of Array.isArray(value.statuses) ? value.statuses : []) {
      const status = callStatus.safeParse(raw).data;
      if (status)
        signals.push({
          id: status.id,
          accepted: status.status === "ACCEPTED",
          ended: status.status === "REJECTED",
        });
    }
  }
  return signals;
}

export class MetaWhatsApp implements ChatTransport {
  constructor(
    private readonly version: string,
    private readonly phoneId: string,
    private readonly token: string,
  ) {}

  private request(url: string, init?: RequestInit) {
    return fetch(url, {
      ...init,
      headers: { ...init?.headers, Authorization: "Bearer " + this.token },
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
  }

  private graph(path: string) {
    return `https://graph.facebook.com/${this.version}/${path}`;
  }

  async download(document: NonNullable<InboundMessage["document"]>) {
    return this.downloadMedia(document, CV_MIME_TYPES, MAX_MEDIA_BYTES);
  }

  async downloadVoice(audio: NonNullable<InboundMessage["audio"]>) {
    return this.downloadMedia(audio, new Set(["audio/ogg"]), 2 * 1024 * 1024);
  }

  private async downloadMedia(
    item: { id: string; mime_type: string },
    allowedTypes: ReadonlySet<string>,
    limit: number,
  ) {
    const mime = (value: string) => value.split(";", 1)[0].trim().toLowerCase();
    const itemType = mime(item.mime_type);
    if (!allowedTypes.has(itemType)) throw new Error("Unsupported media type");
    const response = await this.request(
      this.graph(item.id + "?phone_number_id=" + this.phoneId),
    );
    if (!response.ok) throw new Error("Media lookup failed");
    const media = z
      .object({
        url: z.string().url(),
        mime_type: z.string(),
        file_size: z.coerce.number().positive().max(limit),
      })
      .parse(await response.json());
    const url = new URL(media.url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      ![
        "lookaside.fbsbx.com",
        "lookaside.facebook.com",
        "graph.facebook.com",
      ].includes(url.hostname) ||
      mime(media.mime_type) !== itemType
    ) {
      throw new Error("Unexpected media metadata");
    }
    return readBoundedMedia(await this.request(url.href), limit);
  }

  async uploadPdf(buffer: Buffer, fileName: string) {
    const form = new FormData();
    form.set("messaging_product", "whatsapp");
    form.set("type", "application/pdf");
    form.set(
      "file",
      new Blob([new Uint8Array(buffer)], { type: "application/pdf" }),
      fileName,
    );
    const response = await this.request(this.graph(this.phoneId + "/media"), {
      method: "POST",
      body: form,
    });
    if (!response.ok) throw new Error("Media upload failed");
    return z.object({ id: numericId }).parse(await response.json()).id;
  }

  async preparePdf(bytes: Buffer, filename: string) {
    const id = await this.uploadPdf(bytes, filename);
    return (recipient: string, caption: string) =>
      this.send(recipient, caption, { id, filename });
  }

  async send(
    sender: string,
    text: string,
    media?: { id: string; filename: string },
  ) {
    const body = media
      ? {
          type: "document",
          document: { ...media, caption: truncate(text, 1024) },
        }
      : {
          type: "text",
          text: { body: truncate(text, 4096), preview_url: false },
        };
    return this.sendMessage(sender, body);
  }

  async sendTemplate(
    sender: string,
    name: string,
    language: string,
    values?: string[],
  ) {
    return this.sendMessage(sender, {
      type: "template",
      template: {
        name,
        language: { code: language },
        ...(values
          ? {
              components: [
                {
                  type: "body",
                  parameters: values.map((text) => ({ type: "text", text })),
                },
              ],
            }
          : {}),
      },
    });
  }

  async callPermission(sender: string) {
    const recipient = businessScopedUserId.safeParse(sender).success
      ? "recipient"
      : "user_wa_id";
    const url = new URL(this.graph(this.phoneId + "/call_permissions"));
    url.searchParams.set(recipient, sender);
    const response = await this.request(url.href);
    if (!response.ok) throw new MetaMessageRejected(response.status);
    const data = z
      .object({
        permission: z.object({ status: z.string() }),
        actions: z.array(
          z.object({
            action_name: z.string(),
            can_perform_action: z.boolean(),
          }),
        ),
      })
      .parse(await response.json());
    const allowed = (action: string) =>
      data.actions.some(
        (a) => a.action_name === action && a.can_perform_action,
      );
    return {
      call:
        ["temporary", "permanent"].includes(data.permission.status) &&
        allowed("start_call"),
      request:
        data.permission.status === "no_permission" &&
        allowed("send_call_permission_request"),
    };
  }

  requestCallPermission(sender: string) {
    return this.sendMessage(sender, {
      type: "interactive",
      interactive: {
        type: "call_permission_request",
        action: { name: "call_permission_request" },
        body: {
          text: "Allow Edutu to call you on WhatsApp when you ask for voice coaching.",
        },
      },
    });
  }

  private async callAction(body: Record<string, unknown>) {
    return this.request(this.graph(this.phoneId + "/calls"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
    });
  }

  async dial(sender: string, sdp: string, localId: string) {
    const recipient = businessScopedUserId.safeParse(sender).success
      ? { recipient: sender }
      : { to: numericId.parse(sender) };
    const response = await this.callAction({
      ...recipient,
      action: "connect",
      biz_opaque_callback_data: localId,
      session: { sdp_type: "offer", sdp },
    });
    if (!response.ok) throw new MetaMessageRejected(response.status);
    return z
      .object({ calls: z.array(z.object({ id: metaId })).min(1) })
      .parse(await response.json()).calls[0].id;
  }

  async hangup(id: string) {
    const response = await this.callAction({
      action: "terminate",
      call_id: id,
    });
    if (!response.ok && response.status !== 404)
      throw new MetaMessageRejected(response.status);
  }

  private async sendMessage(sender: string, body: object) {
    const recipient = businessScopedUserId.safeParse(sender).success
      ? { recipient: sender }
      : { to: numericId.parse(sender) };
    const response = await this.request(
      this.graph(this.phoneId + "/messages"),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          ...recipient,
          ...body,
        }),
      },
    );
    if (!response.ok) throw new MetaMessageRejected(response.status);
    return z
      .object({ messages: z.array(z.object({ id: metaId })).min(1) })
      .parse(await response.json()).messages[0].id;
  }
}
