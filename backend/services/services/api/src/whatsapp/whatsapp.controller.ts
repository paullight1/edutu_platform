import { WhatsAppCallingService } from "./whatsapp-calling.service";
import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Post,
  Query,
  Req,
  type RawBodyRequest,
} from "@nestjs/common";
import { MessagingLinkController } from "../messaging/messaging-link.controller";
import type { Request } from "express";
import { SkipThrottle } from "@nestjs/throttler";
import { Public } from "../auth";
import { WhatsAppConfig } from "./whatsapp-config";
import {
  decodeCallSignals,
  decodeDeliveryStatuses,
  decodeMessages,
  equalSecret,
  validSignature,
} from "./whatsapp-meta";
import { WhatsAppStore } from "./whatsapp-store";

type Channel = NonNullable<ReturnType<WhatsAppConfig["get"]>>;

@Controller("whatsapp")
export class WhatsAppController extends MessagingLinkController<Channel> {
  constructor(
    private readonly config: WhatsAppConfig,
    store: WhatsAppStore,
    private readonly calling: WhatsAppCallingService,
  ) {
    super(store, "whatsapp");
  }

  protected channel() {
    return this.config.get();
  }
  protected destination(channel: Channel | null) {
    return { chatNumber: channel ? this.config.publicChatNumber() : null };
  }

  @Public()
  @Get("webhook")
  verify(
    @Query("hub.mode") mode: string,
    @Query("hub.verify_token") token: string,
    @Query("hub.challenge") challenge: string,
  ) {
    const config = this.enabled();
    if (
      mode !== "subscribe" ||
      typeof token !== "string" ||
      !equalSecret(token, config.verifyToken) ||
      typeof challenge !== "string" ||
      !/^\d{1,40}$/.test(challenge)
    ) {
      throw new ForbiddenException();
    }
    return challenge;
  }

  @Public()
  @SkipThrottle()
  @Post("webhook")
  @HttpCode(200)
  async receive(
    @Req() request: RawBodyRequest<Request>,
    @Headers("x-hub-signature-256") signature?: string,
  ) {
    const config = this.enabled();
    if (
      !request.rawBody ||
      !signature ||
      !validSignature(request.rawBody, signature, config.secret)
    ) {
      throw new ForbiddenException();
    }
    await this.calling.signals(
      config.key,
      decodeCallSignals(request.body, config.key),
    );
    const now = Date.now();
    const messages = decodeMessages(request.body, config.key).filter(
      (item) =>
        item.at >= now - 24 * 60 * 60_000 && item.at <= now + 5 * 60_000,
    );
    await this.store.enqueue(config.key, messages);
    const statuses = decodeDeliveryStatuses(request.body, config.key).filter(
      (item) =>
        item.at >= now - 30 * 24 * 60 * 60_000 && item.at <= now + 5 * 60_000,
    );
    await this.store.recordDeliveryStatuses(config.key, statuses);
    return { received: true };
  }
}
