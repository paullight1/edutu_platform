import {
  BadRequestException,
  Body,
  ConflictException,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { CurrentUser } from "../auth";
import { WhatsAppStore } from "../whatsapp/whatsapp-store";
import type { MessagingChannel, MessagingProvider } from "./messaging-channel";

// Both controllers inherit these Clerk-protected routes. Only webhook methods are public.
export abstract class MessagingLinkController<T extends MessagingChannel> {
  protected abstract channel(): T | null;
  protected abstract destination(channel: T | null): object;
  constructor(
    protected readonly store: WhatsAppStore,
    private readonly provider: MessagingProvider,
  ) {}

  protected enabled(): T {
    const channel = this.channel();
    if (!channel) throw new NotFoundException();
    return channel;
  }

  @Post("claim")
  @Header("Cache-Control", "private, no-store")
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @HttpCode(200)
  async claim(
    @CurrentUser("id") userId: string,
    @CurrentUser("authId") authId: string,
    @Body() body: unknown,
  ) {
    const channel = this.enabled();
    if (!userId || !authId) throw new UnauthorizedException();
    const parsed = z
      .object({ token: z.string().regex(/^[a-f0-9]{64}$/) })
      .safeParse(body);
    if (!parsed.success)
      throw new BadRequestException("Open the link from your Edutu chat.");
    const code = await this.store.claim(
      channel.key,
      parsed.data.token,
      userId,
      authId,
    );
    if (!code)
      throw new ConflictException(
        "This link has expired, was used, or your account already has a connected chat on this channel. Send LINK for a new link.",
      );
    return { command: "LINK " + code };
  }

  @Get("link")
  @Header("Cache-Control", "private, no-store")
  async linkStatus(@CurrentUser("id") userId: string) {
    if (!userId) throw new UnauthorizedException();
    const channel = this.channel();
    return {
      available: !!channel,
      ...(await this.store.linkStatus(
        this.provider,
        channel?.key ?? null,
        userId,
      )),
      ...this.destination(channel),
    };
  }

  @Delete("link")
  @HttpCode(204)
  async unlink(@CurrentUser("id") userId: string) {
    if (!userId) throw new UnauthorizedException();
    await this.store.disconnectProvider(this.provider, userId);
  }
}
