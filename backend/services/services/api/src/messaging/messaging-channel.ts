export type MessagingProvider = "whatsapp" | "telegram";

export type InboundMessage = {
  id: string;
  sender: string;
  legacySender?: string;
  at: number;
  text?: string;
  audio?: { id: string; mime_type: string };
  document?: {
    id: string;
    filename: string;
    mime_type: string;
    caption?: string;
  };
};

export type ChatReply = {
  text: string;
  file?: { documentId: string; fileName: string };
  outcome?: "match" | "linked" | "cv" | "saved" | "tracked" | "support";
};

export type SendChatText = (recipient: string, text: string) => Promise<string>;

export interface ChatTransport {
  send: SendChatText;
  preparePdf(bytes: Buffer, filename: string): Promise<SendChatText>;
  download(document: NonNullable<InboundMessage["document"]>): Promise<Buffer>;
  downloadVoice(audio: NonNullable<InboundMessage["audio"]>): Promise<Buffer>;
}

export interface MessagingChannel {
  provider: MessagingProvider;
  // The existing inbox and accounts are partitioned by this key.
  key: string;
  appUrl: string;
  transport: ChatTransport;
  sendApplicationUpdate?: (
    recipient: string,
    title: string,
    status: string,
    applicationId: string,
  ) => Promise<string>;
  sendScheduledReminder?: (
    recipient: string,
    title: string,
    opportunityId: string,
  ) => Promise<string>;
  sendDeadlineReminder?: (recipient: string) => Promise<string>;
}

export class ChatSendRejected extends Error {
  constructor(
    readonly status: number,
    readonly retryAfter?: number,
  ) {
    super("Chat provider rejected the message (" + status + ")");
  }
}
