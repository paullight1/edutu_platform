import { Injectable } from "@nestjs/common";
import { TelegramConfig } from "../telegram/telegram-config";
import { WhatsAppConfig } from "../whatsapp/whatsapp-config";
import type { MessagingChannel } from "./messaging-channel";

@Injectable()
export class MessagingChannels {
  constructor(
    private readonly whatsapp: WhatsAppConfig,
    private readonly telegram: TelegramConfig,
  ) {}

  enabled(): MessagingChannel[] {
    return [this.whatsapp.get(), this.telegram.get()].filter(
      (channel) => channel !== null,
    );
  }
}
