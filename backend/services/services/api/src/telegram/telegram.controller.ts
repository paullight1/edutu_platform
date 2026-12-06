import {
  Body,
  Controller,
  ForbiddenException,
  Headers,
  HttpCode,
  Post,
} from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import { Public } from "../auth";
import { equalSecret } from "../messaging/chat-media";
import { MessagingLinkController } from "../messaging/messaging-link.controller";
import { WhatsAppStore } from "../whatsapp/whatsapp-store";
import { decodeTelegramUpdate } from "./telegram-bot";
import { TelegramConfig } from "./telegram-config";

type Channel = NonNullable<ReturnType<TelegramConfig["get"]>>;

@Controller("telegram")
export class TelegramController extends MessagingLinkController<Channel> {
  constructor(
    private readonly config: TelegramConfig,
    store: WhatsAppStore,
  ) {
    super(store, "telegram");
  }
  protected channel() {
    return this.config.get();
  }
  protected destination(channel: Channel | null) {
    return { botUsername: channel?.username ?? null };
  }

  @Public()
  @SkipThrottle()
  @Post("webhook")
  @HttpCode(200)
  async receive(
    @Body() body: unknown,
    @Headers("x-telegram-bot-api-secret-token") secret?: string,
  ) {
    const channel = this.enabled();
    if (typeof secret !== "string" || !equalSecret(secret, channel.secret))
      throw new ForbiddenException();
    const message = decodeTelegramUpdate(body);
    if (message) await this.store.enqueue(channel.key, [message]);
    return { received: true };
  }
}
