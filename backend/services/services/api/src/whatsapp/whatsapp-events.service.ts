import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { ClerkClient } from "@clerk/backend";
import { z } from "zod";
import { EventsService } from "../events/events.service";
import type { MessagingProvider } from "../messaging/messaging-channel";
import type { WhatsAppReply } from "./whatsapp-meta";
import { WhatsAppStore, type Binding } from "./whatsapp-store";

const eventCommand = /^(?:upcoming events|events(?:\s+.+)?)$/i;
const rsvpCommand = /^rsvp\s+(\S+)$/i;
const confirmCommand = /^confirm rsvp\s+([a-f0-9]{12})$/i;
const UUID = z.string().uuid();

@Injectable()
export class WhatsAppEventsService {
  constructor(
    private readonly events: EventsService,
    private readonly store: WhatsAppStore,
    @Inject("ClerkClient") private readonly clerk: ClerkClient,
  ) {}

  async reply(
    text: string,
    appUrl: string,
    binding: Binding | null,
    provider: MessagingProvider = "whatsapp",
  ): Promise<WhatsAppReply | null> {
    if (eventCommand.test(text)) {
      const search = text
        .replace(/^(?:upcoming )?events\s*/i, "")
        .slice(0, 100);
      const events = await this.events.findAll({
        limit: 4,
        search,
        publicUpcoming: true,
      });
      return {
        text: events.length
          ? events
              .map((event) =>
                [
                  event.title,
                  event.startsAt
                    ? new Date(event.startsAt).toISOString().slice(0, 10)
                    : "",
                  appUrl + "/events/" + encodeURIComponent(event.slug),
                  "Send RSVP " + event.id,
                ]
                  .filter(Boolean)
                  .join("\n"),
              )
              .join("\n\n")
          : "No upcoming events match. Reply EVENTS to see all upcoming events.",
      };
    }

    const rsvp = rsvpCommand.exec(text);
    const confirm = confirmCommand.exec(text);
    if (!rsvp && !confirm) return null;
    if (!binding)
      return {
        text: "Reply LINK to connect your Edutu account before you RSVP.",
      };

    try {
      if (rsvp) {
        if (!UUID.safeParse(rsvp[1]).success)
          return { text: "Reply EVENTS to find an event's RSVP command." };
        const event = await this.events.findOnePublic(rsvp[1].toLowerCase());
        if (
          event.audience !== "public" ||
          !event.startsAt ||
          new Date(event.startsAt).getTime() < Date.now()
        ) {
          return {
            text: "This event is unavailable. Reply EVENTS to see upcoming events.",
          };
        }
        const code = await this.store.requestAction(
          binding.binding_id,
          "event",
          event.id,
        );
        return {
          text: code
            ? `Register for “${event.title}” using your Edutu account and its verified email? Reply CONFIRM RSVP ${code} within 10 minutes.`
            : "Please link your Edutu account again before you RSVP.",
        };
      }

      if (!confirm) return null;
      const action = await this.store.consumeAction(
        binding.binding_id,
        "event",
        confirm[1].toLowerCase(),
      );
      if (!action)
        return {
          text: "That confirmation expired or was already used. Reply EVENTS to start again.",
        };
      const account = await this.clerk.users.getUser(binding.auth_id);
      const primary = account.emailAddresses.find(
        (entry) =>
          entry.id === account.primaryEmailAddressId &&
          entry.verification?.status === "verified",
      );
      if (!primary)
        return {
          text: "Verify your primary email in Edutu before registering from this chat.",
        };
      const { event } = await this.events.join(
        action.action_target_id,
        {
          userId: binding.user_id,
          email: primary.emailAddress,
          name: undefined,
          source: provider,
          metadata: {},
        },
        { publicUpcoming: true },
      );
      return {
        text: `You're registered for “${event.title}”. Event details: ${appUrl}/events/${encodeURIComponent(event.slug)}`,
      };
    } catch (error) {
      if (error instanceof NotFoundException)
        return {
          text: "This event is unavailable. Reply EVENTS to see upcoming events.",
        };
      if (
        error instanceof BadRequestException &&
        error.message === "Event is at capacity"
      ) {
        return {
          text: "This event is full. Reply EVENTS to see other upcoming events.",
        };
      }
      throw error;
    }
  }
}
