import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { z } from "zod";
import { CreatorService } from "../creator/creator.service";
import { MarketplaceListingSchema } from "../creator/dto/creator.dto";
import { MarketplaceCatalogService } from "../creator/marketplace-catalog.service";
import type { MessagingProvider } from "../messaging/messaging-channel";
import type { WhatsAppReply } from "./whatsapp-meta";
import { WhatsAppStore, type Binding } from "./whatsapp-store";

const publicCommand = /^(?:marketplace(?:\s+.+)?|listing\s+.+)$/is;
const privateCommand =
  /^(?:enroll\s+.+|my enrollments|creator (?:status|dashboard|apply|list(?:\s+.+)?)|confirm (?:enroll|listing)\s+.+)$/is;
const UUID = z.string().uuid();

function priceLabel(price: number) {
  return price === 0 ? "Free" : price + " credits";
}

function accessLink(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
}

@Injectable()
export class WhatsAppMarketplaceService {
  constructor(
    private readonly marketplace: MarketplaceCatalogService,
    private readonly creators: CreatorService,
    private readonly store: WhatsAppStore,
  ) {}

  async reply(
    text: string,
    binding: Binding | null,
    provider: MessagingProvider = "whatsapp",
  ): Promise<WhatsAppReply | null> {
    if (!publicCommand.test(text) && !privateCommand.test(text)) return null;
    try {
      const browse = /^marketplace(?:\s+(.+))?$/is.exec(text);
      if (browse) {
        const { items } = await this.marketplace.listPublic({
          q: browse[1]?.trim().slice(0, 160) || undefined,
          limit: 5,
        });
        return {
          text: items.length
            ? items
                .map(
                  (item) =>
                    `${item.title.slice(0, 180)} · ${priceLabel(item.price)}\nSend LISTING ${item.id}`,
                )
                .join("\n\n")
            : "No listings match. Send MARKETPLACE with a different search.",
        };
      }
      const detail = /^listing\s+(\S+)$/i.exec(text);
      if (detail && UUID.safeParse(detail[1]).success) {
        const item = await this.marketplace.getPublic(detail[1].toLowerCase());
        return {
          text: [
            item.title.slice(0, 180) + " · " + priceLabel(item.price),
            item.description?.slice(0, 700),
            item.soldOut
              ? "Sold out"
              : provider === "telegram" && item.price > 0
                ? "Paid enrollment is unavailable in this chat."
                : "Send ENROLL " + item.id,
          ]
            .filter(Boolean)
            .join("\n\n"),
        };
      }
      if (publicCommand.test(text))
        return { text: "Reply MARKETPLACE to find a listing." };
      if (!binding)
        return {
          text: "Reply LINK to use your Edutu marketplace or creator account.",
        };

      if (/^my enrollments$/i.test(text)) {
        const items = (
          await this.marketplace.listEnrollments(binding.user_id)
        ).slice(0, 5);
        return {
          text: items.length
            ? items
                .map((item) =>
                  [
                    String(item.title ?? "Marketplace listing").slice(0, 180),
                    accessLink(item.accessUrl),
                  ]
                    .filter(Boolean)
                    .join("\n"),
                )
                .join("\n\n")
            : "You have no marketplace enrollments yet.",
        };
      }

      const enroll = /^enroll\s+(\S+)$/i.exec(text);
      if (enroll && UUID.safeParse(enroll[1]).success) {
        const item = await this.marketplace.getPublic(enroll[1].toLowerCase());
        if (provider === "telegram" && item.price > 0)
          return {
            text: "Paid enrollment is unavailable in this chat. Send MY ENROLLMENTS to access your existing items.",
          };
        const proof = await this.store.requestAction(
          binding.binding_id,
          "enroll",
          item.id,
          String(item.price),
        );
        return {
          text: proof
            ? `Enroll in “${item.title}” for ${priceLabel(item.price)}? Send CONFIRM ENROLL ${proof} within 10 minutes.`
            : "Link your account again before enrolling.",
        };
      }
      const confirmEnroll = /^confirm enroll ([a-f0-9]{12})$/i.exec(text);
      if (confirmEnroll) {
        const action = await this.store.consumeAction(
          binding.binding_id,
          "enroll",
          confirmEnroll[1].toLowerCase(),
        );
        if (!action?.action_text || !/^\d{1,7}$/.test(action.action_text)) {
          return {
            text: "That confirmation is invalid or expired. Reply MARKETPLACE to start again.",
          };
        }
        if (provider === "telegram" && Number(action.action_text) !== 0)
          return { text: "Paid enrollment is unavailable in this chat." };
        const enrollment = await this.creators.enrollInListing(
          binding.user_id,
          action.action_target_id,
          Number(action.action_text),
        );
        const link = accessLink(enrollment.accessUrl);
        return {
          text: link
            ? "Enrollment confirmed. Your access link: " + link
            : "Enrollment confirmed. Reply MY ENROLLMENTS to see your listings.",
        };
      }

      if (/^creator status$/i.test(text)) {
        const [creator, mentor] = await Promise.all([
          this.creators.getApplicationStatus(binding.user_id, "creator"),
          this.creators.getApplicationStatus(binding.user_id, "mentor"),
        ]);
        return {
          text: `Creator application: ${creator?.status ?? "No application"}\nMentor application: ${mentor?.status ?? "No application"}`,
        };
      }
      if (/^creator apply$/i.test(text)) {
        return {
          text: "Open the Edutu mobile app and choose Become a Creator or Become a Mentor to submit your application and supporting documents.",
        };
      }
      if (/^creator dashboard$/i.test(text)) {
        const dashboard = await this.creators.getCreatorDashboard(
          binding.user_id,
        );
        return {
          text: [
            `Listings: ${dashboard.totalListings}\nEnrollments: ${dashboard.totalEnrollments}\nCredits earned: ${dashboard.totalEarnings}`,
            ...dashboard.listings
              .slice(0, 5)
              .map(
                (listing) =>
                  `${listing.title.slice(0, 180)} · ${listing.status}`,
              ),
            "Reply CREATOR LIST for listing submission instructions.",
          ].join("\n\n"),
        };
      }

      const instructions =
        "Send CREATOR LIST title | category | credits | learner access URL | description. Use 0 credits for a free listing and leave the URL blank if the free listing needs no link.";
      const listing = /^creator list\s+(.+)$/is.exec(text);
      if (listing) {
        const parts = listing[1].split("|");
        const [title, category, price, previewUrl] = parts
          .slice(0, 4)
          .map((part) => part.trim());
        const description = parts.slice(4).join("|").trim();
        if (parts.length < 5 || !/^\d{1,7}$/.test(price))
          return { text: instructions };
        const draft = MarketplaceListingSchema.safeParse({
          title,
          category,
          price: Number(price),
          previewUrl: previewUrl || undefined,
          description: description || undefined,
        });
        if (!draft.success)
          return { text: draft.error.issues[0]?.message ?? instructions };
        const payload = JSON.stringify(draft.data);
        if (payload.length > 2000)
          return {
            text: "Shorten the description or learner access URL and try again.",
          };
        const proof = await this.store.requestAction(
          binding.binding_id,
          "listing",
          binding.user_id,
          payload,
        );
        return {
          text: proof
            ? `Submit “${draft.data.title}” at ${priceLabel(draft.data.price ?? 0)} for Edutu review? Send CONFIRM LISTING ${proof} within 10 minutes.`
            : "Link your account again before submitting.",
        };
      }
      const confirmListing = /^confirm listing ([a-f0-9]{12})$/i.exec(text);
      if (confirmListing) {
        const action = await this.store.consumeAction(
          binding.binding_id,
          "listing",
          confirmListing[1].toLowerCase(),
        );
        if (
          action?.action_target_id !== binding.user_id ||
          !action.action_text
        ) {
          return {
            text: "That confirmation is invalid or expired. Reply CREATOR LIST to start again.",
          };
        }
        const draft = MarketplaceListingSchema.parse(
          JSON.parse(action.action_text),
        );
        await this.creators.createListing(binding.user_id, draft);
        return {
          text: "Listing submitted for Edutu review. Reply CREATOR DASHBOARD to check its status.",
        };
      }
      return {
        text: /^creator list$/i.test(text)
          ? instructions
          : "Reply MARKETPLACE to find an item or CREATOR STATUS to check your application.",
      };
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException ||
        error instanceof NotFoundException
      ) {
        return { text: error.message };
      }
      throw error;
    }
  }
}
