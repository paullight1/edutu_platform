import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Headers,
  HttpCode,
  NotFoundException,
  Post,
  Query,
  Req,
  UnauthorizedException,
  type RawBodyRequest,
} from "@nestjs/common";
import type { Request } from "express";
import { SkipThrottle, Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { CurrentUser, Public } from "../auth";
import { WhatsAppConfig } from "./whatsapp-config";
import {
  decodeDeliveryStatuses,
  decodeMessages,
  equalSecret,
  validSignature,
} from "./whatsapp-meta";
import { WhatsAppStore } from "./whatsapp-store";

@Controller("whatsapp")
export class WhatsAppController {
  constructor(
    private readonly config: WhatsAppConfig,
    private readonly store: WhatsAppStore,
  ) {}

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
    const now = Date.now();
    const messages = decodeMessages(request.body, config.phoneId).filter(
      (item) =>
        item.at >= now - 24 * 60 * 60_000 && item.at <= now + 5 * 60_000,
    );
    await this.store.enqueue(config.phoneId, messages);
    const statuses = decodeDeliveryStatuses(
      request.body,
      config.phoneId,
    ).filter(
      (item) =>
        item.at >= now - 30 * 24 * 60 * 60_000 && item.at <= now + 5 * 60_000,
    );
    await this.store.recordDeliveryStatuses(config.phoneId, statuses);
    return { received: true };
  }

  @Post("claim")
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @HttpCode(200)
  async claim(
    @CurrentUser("id") userId: string,
    @CurrentUser("authId") authId: string,
    @Body() body: unknown,
  ) {
    const config = this.enabled();
    if (!userId || !authId) throw new UnauthorizedException();
    const parsed = z
      .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
      .safeParse(body);
    if (!parsed.success)
      throw new BadRequestException("Open the link from your WhatsApp chat.");
    const code = await this.store.claim(
      config.phoneId,
      parsed.data.token,
      userId,
      authId,
    );
    if (!code)
      throw new ConflictException(
        "This link has expired, was used, or your account already has a linked number. Reply LINK in WhatsApp for a new link.",
      );
    return { command: "LINK " + code };
  }

  @Get("link")
  @Header("Cache-Control", "private, no-store")
  async linkStatus(@CurrentUser("id") userId: string) {
    if (!userId) throw new UnauthorizedException();
    const channel = this.config.get();
    if (!channel) return { available: false, connected: false, chatNumber: null };
    return {
      available: true,
      connected: await this.store.isLinked(channel.phoneId, userId),
      chatNumber: this.config.publicChatNumber(),
    };
  }

  @Delete("link")
  @HttpCode(204)
  async unlink(@CurrentUser("id") userId: string) {
    const config = this.enabled();
    if (!userId) throw new UnauthorizedException();
    await this.store.unlink(config.phoneId, { userId });
  }

  private enabled() {
    const config = this.config.get();
    if (!config) throw new NotFoundException();
    return config;
  }
}
