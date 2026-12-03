import { HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import { ChatService } from "../chat/chat.service";
import { CvService } from "../cv/cv.service";
import { DocumentsService } from "../documents/documents.service";
import { MeService } from "../me/me.service";
import { MonetizationService } from "../monetization/monetization.service";
import type { AiMeteredAction } from "../monetization/ai-metered.decorator";
import { WebPaidToolsGuard } from "../monetization/web-paid-tools.guard";
import { OpportunitiesService } from "../opportunities/opportunities.service";
import { isPublicOpportunityRow } from "../opportunities/opportunity-visibility";
import { UploadsService } from "../uploads/uploads.service";
import { WhatsAppAccountService } from "./whatsapp-account.service";
import { WhatsAppCommunityService } from "./whatsapp-community.service";
import { WhatsAppConfig } from "./whatsapp-config";
import { WhatsAppEventsService } from "./whatsapp-events.service";
import { WhatsAppMarketplaceService } from "./whatsapp-marketplace.service";
import {
  CV_MIME_TYPES,
  type InboundMessage,
  type WhatsAppReply,
} from "./whatsapp-meta";
import { WhatsAppPlanningService } from "./whatsapp-planning.service";
import { WhatsAppRemindersService } from "./whatsapp-reminders.service";
import { WhatsAppStore, type Binding } from "./whatsapp-store";
import { WhatsAppStudyService } from "./whatsapp-study.service";
import { WhatsAppVoiceService } from "./whatsapp-voice.service";

type Channel = NonNullable<ReturnType<WhatsAppConfig["get"]>>;

const UUID = z.string().uuid();
const COACH_TOOLS = new Set([
  "recommend_opportunities",
  "search_opportunities",
  "get_upcoming_deadlines",
  "get_user_profile",
  "list_applications",
  "get_application_status",
  "analyze_fit",
]);
const HELP =
  "Try: Find scholarships for nursing in Canada.\n\n" +
  "Reply LINK for personalized matches, saved opportunities, CV help and application tracking.\n" +
  "Reply EVENTS to find upcoming Edutu events or MARKETPLACE to browse listings.\n" +
  "After linking, try MATCHES, SAVE 1, TRACK 1, APPLICATIONS, CV HELP, GOALS, ROADMAPS, DECKS, QUIZZES, COMMUNITIES, PROFILE, PREFERENCES, NOTIFICATIONS, REMINDERS, WALLET, or VOICE HELP. Reply UNLINK to disconnect.";

function openOpportunity(row: Record<string, unknown> | null) {
  if (!row || !isPublicOpportunityRow(row)) return false;
  const deadline = row.close_date ?? row.closeDate ?? row.deadline;
  if (deadline instanceof Date || typeof deadline === "string") {
    const date = new Date(deadline);
    return (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) >= new Date().toISOString().slice(0, 10)
    );
  }
  return true;
}

@Injectable()
export class WhatsAppTurnService {
  constructor(
    private readonly store: WhatsAppStore,
    private readonly opportunities: OpportunitiesService,
    private readonly chat: ChatService,
    private readonly uploads: UploadsService,
    private readonly cv: CvService,
    private readonly documents: DocumentsService,
    private readonly me: MeService,
    private readonly monetization: MonetizationService,
    private readonly guard: WebPaidToolsGuard,
    private readonly planning: WhatsAppPlanningService,
    private readonly events: WhatsAppEventsService,
    private readonly study: WhatsAppStudyService,
    private readonly account: WhatsAppAccountService,
    private readonly community: WhatsAppCommunityService,
    private readonly marketplace: WhatsAppMarketplaceService,
    private readonly voice: WhatsAppVoiceService,
    private readonly reminders: WhatsAppRemindersService,
  ) {}

  async reply(
    channel: Channel,
    message: InboundMessage,
    binding: Binding | null,
  ): Promise<WhatsAppReply> {
    const { phoneId, appUrl } = channel;
    const text = message.text ?? "";
    if (/^help$/i.test(text)) return { text: HELP };
    const reminderReply = await this.reminders.settings(message, binding);
    if (reminderReply) return reminderReply;
    if (/^(support|human)$/i.test(text))
      return {
        text: "Contact Edutu support at " + appUrl + "/help",
        outcome: "support",
      };
    if (/^unlink$/i.test(text)) {
      await this.store.unlink(phoneId, { sender: message.sender });
      return {
        text: "This chat is disconnected from Edutu. Your Edutu records are still available in your account.",
      };
    }
    const linkProof = /^link ([a-f0-9]{24})$/i.exec(text);
    if (linkProof) {
      const linked = await this.store.confirm(
        phoneId,
        message.sender,
        linkProof[1].toLowerCase(),
      );
      return {
        text: linked
          ? "Account linked. Send MATCHES to see your picks, or SEARCH followed by a topic."
          : "That code is invalid or expired. Reply LINK to start again.",
        outcome: linked ? "linked" : undefined,
      };
    }
    if (/^link$/i.test(text)) {
      const token = await this.store.startLink(phoneId, message.sender);
      return {
        text: token
          ? "Sign in to Edutu using this link, then send the code back here within 10 minutes. " +
            appUrl +
            "/whatsapp#link=" +
            token
          : "This chat is already linked. Reply UNLINK to disconnect.",
      };
    }

    const eventReply = text
      ? await this.events.reply(text, appUrl, binding)
      : null;
    if (eventReply) return eventReply;
    const marketplaceReply = text
      ? await this.marketplace.reply(text, binding)
      : null;
    if (marketplaceReply) return marketplaceReply;

    if (!binding) {
      if (
        message.document ||
        message.audio ||
        this.planning.recognizes(text) ||
        this.study.recognizes(text) ||
        this.account.recognizes(text) ||
        this.community.recognizes(text) ||
        this.voice.recognizes(text) ||
        /\b(?:my applications?|my profile|my deadlines|personalized|matches|bookmark|tailor|cv|resume|track|save)\b/i.test(
          text,
        )
      ) {
        return {
          text: "Reply LINK before sending a CV, using voice notes, or accessing your Edutu account. You can search for public opportunities here anytime.",
        };
      }
      if (!text || /^(?:hi|hello|hey|start)[!.]?$/i.test(text))
        return { text: HELP };
      return this.search(channel, message.sender, text);
    }

    try {
      if (message.audio) {
        if (binding.voice_consent)
          await this.guard.assertAccess(binding.user_id, "/chat/messages");
        return await this.voice.reply(
          channel,
          { ...message, audio: message.audio },
          binding,
          (transcript) =>
            this.coachReply(channel, message.sender, transcript, binding),
        );
      }
      if (this.voice.recognizes(text))
        return await this.voice.settings(text, binding);
      return await this.linkedReply(channel, message, binding);
    } catch (error) {
      if (error instanceof HttpException) {
        const status = error.getStatus();
        if (status === 402 || status === 429)
          return {
            text: "This action needs more credits or you have reached your daily limit. Check your Edutu account and try again.",
          };
        if (status === 403)
          return {
            text: "This feature is currently unavailable for your account. Reply SUPPORT for help.",
          };
      }
      throw error;
    }
  }

  private async search(
    channel: Channel,
    sender: string,
    text: string,
  ): Promise<WhatsAppReply> {
    const query = text
      .replace(
        /^(?:(?:please\s+)?(?:find|search(?: for)?|show me|recommend)(?: me)?\s+|I(?: am|'m) looking for\s+)+/i,
        "",
      )
      .slice(0, 240)
      .trim();
    if (query.length < 2) return { text: HELP };
    const rows = await this.opportunities.hybridSearch(query, {}, 3);
    return this.matches(channel, sender, rows);
  }

  private async matches(
    channel: Channel,
    sender: string,
    rows: Record<string, unknown>[],
  ): Promise<WhatsAppReply> {
    const matches = rows
      .filter(
        (row) =>
          UUID.safeParse(row.id).success && typeof row.title === "string",
      )
      .slice(0, 3);
    await this.store.rememberOpportunities(
      channel.phoneId,
      sender,
      matches.map((row) => String(row.id)),
    );
    if (!matches.length) {
      return {
        text: "I couldn't find an open match. Try a field, opportunity type, or country, such as nursing scholarships in Canada.",
      };
    }
    const cards = matches.map((row, index) => {
      const deadline = row.deadline ?? row.close_date ?? row.closeDate;
      const date =
        typeof deadline === "string" || deadline instanceof Date
          ? new Date(deadline)
          : null;
      const day =
        date && Number.isFinite(date.getTime())
          ? date.toISOString().slice(0, 10)
          : "see listing";
      const details = row.matchReason ?? row.summary;
      return (
        `${index + 1}. ${String(row.title).slice(0, 155)}\nDeadline: ${day}` +
        (typeof details === "string" && details.trim()
          ? "\n" + details.trim().slice(0, 220)
          : "") +
        "\n" +
        channel.appUrl +
        "/opportunities/" +
        row.id
      );
    });
    return {
      text:
        cards.join("\n\n") +
        "\n\nCheck the listing for eligibility. Use SAVE 1 to bookmark or TRACK 1 to start an application draft in your linked account.",
      outcome: "match",
    };
  }

  private async linkedReply(
    channel: Channel,
    message: InboundMessage,
    binding: Binding,
  ): Promise<WhatsAppReply> {
    const text = message.text ?? "";
    const { user_id: userId, auth_id: authId, binding_id: bindingId } = binding;
    if (text) {
      const planningReply = await this.planning.reply(text, userId);
      if (planningReply) return planningReply;
      const studyReply = await this.study.reply(text, userId);
      if (studyReply) return studyReply;
      const accountReply = await this.account.reply(
        text,
        channel.appUrl,
        binding,
      );
      if (accountReply) return accountReply;
      const communityReply = await this.community.reply(
        text,
        channel.appUrl,
        binding,
      );
      if (communityReply) return communityReply;
    }
    if (
      /^(?:cv help|(?:help with|improve|optimi[sz]e|tailor|review) my (?:cv|resume|résumé))[.!?]?$/i.test(
        text,
      )
    ) {
      return {
        text:
          "Edutu reads your CV and uses AI to help tailor it. Your uploads and drafts are saved to your Edutu account. Review the privacy notice at " +
          channel.appUrl +
          "/privacy. To continue, reply ACCEPT CV and send a PDF, DOCX or text file up to 10 MB.",
      };
    }
    if (/^accept cv$/i.test(text)) {
      await this.store.setContext(bindingId, { consent: true });
      return {
        text: "Send your CV now. Then find an opportunity and reply TAILOR 1 to select result 1.",
      };
    }
    if (message.document) {
      if (!binding.cv_consent)
        return {
          text: "Before sending your CV, reply CV HELP to review how Edutu handles it.",
        };
      await this.guard.assertAccess(userId, "/cv/ai/tailor");
      if (!CV_MIME_TYPES.has(message.document.mime_type)) {
        return { text: "Send a PDF, DOCX or plain text CV up to 10 MB." };
      }
      let buffer: Buffer;
      try {
        buffer = await channel.meta.download(message.document);
      } catch {
        return {
          text: "I couldn't download that CV. Check the format and size, then send it again.",
        };
      }
      if (
        (await this.store.binding(channel.phoneId, message.sender))
          ?.binding_id !== bindingId
      ) {
        return { text: "Link your Edutu account again before uploading." };
      }
      const upload = await this.uploads.uploadFile(
        userId,
        {
          originalname: message.document.filename,
          mimetype: message.document.mime_type,
          buffer,
        },
        "cv",
      );
      const parsed = await this.uploads.ingest(userId, upload.uploadId);
      if (parsed.parseStatus !== "done" || parsed.chars === 0) {
        return {
          text: "I couldn't read any text in that file. Send an editable DOCX, a text PDF, or a plain text file.",
        };
      }
      await this.store.setContext(bindingId, { uploadId: upload.uploadId });
      return {
        text: "Your CV is ready. Find an opportunity and reply TAILOR 1 to select result 1.",
      };
    }
    if (
      /^(?:applications|(?:show me |list )?my applications)[.!?]?$/i.test(text)
    ) {
      const records = await this.me.listApplications(authId);
      if (!records.length)
        return {
          text: "You have no tracked applications yet. Find an opportunity and reply TRACK 1.",
        };
      return {
        text:
          records
            .slice(0, 8)
            .map(
              (record, index) =>
                `${index + 1}. ${record.opportunity_title} · ${"status" in record ? record.status : "draft"}`,
            )
            .join("\n") +
          "\n\nAlready applied? Reply SUBMITTED 1 to record it. All applications: " +
          channel.appUrl +
          "/app/applications",
      };
    }

    if (
      /^(?:deadlines|(?:show me )?my (?:upcoming )?deadlines)[.!?]?$/i.test(
        text,
      )
    ) {
      const { items } = await this.me.listDeadlines(authId);
      const upcoming = items.filter((item) => item.daysUntil >= 0).slice(0, 6);
      return {
        text: upcoming.length
          ? upcoming
              .map(
                (item) =>
                  item.title + " · " + String(item.deadline).slice(0, 10),
              )
              .join("\n") +
            "\n\nAll deadlines: " +
            channel.appUrl +
            "/deadlines"
          : "You have no upcoming deadlines on your saved opportunities, applications, or goals.",
      };
    }

    const submit = /^submitted ([1-8])$/i.exec(text);
    if (submit) {
      const record: Record<string, unknown> | undefined = (
        await this.me.listApplications(authId)
      )[Number(submit[1]) - 1];
      const id = UUID.safeParse(record?.id);
      if (!id.success || !record)
        return { text: "Reply APPLICATIONS to see your tracked applications." };
      if (record.status !== "draft" && record.status !== "in_progress") {
        return {
          text:
            "This application is already marked " +
            String(record.status ?? "updated") +
            ".",
        };
      }
      const code = await this.store.requestAction(
        bindingId,
        "submitted",
        id.data,
      );
      return {
        text: code
          ? "Record that you already applied to " +
            record.opportunity_title +
            "? Reply CONFIRM SUBMITTED " +
            code +
            " within 10 minutes."
          : "Link your Edutu account again to update your applications.",
      };
    }
    const submitted = /^confirm submitted ([a-f0-9]{12})$/i.exec(text);
    if (submitted) {
      const target = await this.store.consumeAction(
        bindingId,
        "submitted",
        submitted[1].toLowerCase(),
      );
      if (!target)
        return {
          text: "That confirmation is invalid or expired. Reply APPLICATIONS to start again.",
        };
      const record: Record<string, unknown> = await this.me.getApplication(
        authId,
        target.action_target_id,
      );
      if (record.status !== "draft" && record.status !== "in_progress") {
        return {
          text:
            "This application is already marked " +
            String(record.status ?? "updated") +
            ".",
        };
      }
      const version =
        typeof record.version === "number" ? record.version : undefined;
      await this.me.updateApplication(authId, target.action_target_id, {
        status: "submitted",
        expectedVersion: version,
      });
      return {
        text:
          "Recorded " + record.opportunity_title + " as submitted in Edutu.",
      };
    }

    const confirmed = /^confirm cv ([a-f0-9]{12})$/i.exec(text);
    if (confirmed) {
      const target = await this.store.consumeAction(
        bindingId,
        "cv",
        confirmed[1].toLowerCase(),
      );
      if (!target?.upload_id)
        return {
          text: "That confirmation is invalid or expired. Reply TAILOR 1 after choosing an opportunity.",
        };
      const [opportunity, uploaded] = await Promise.all([
        this.opportunities.findOne(target.action_target_id),
        this.uploads.getExtractedText(userId, target.upload_id),
      ]);
      if (
        !opportunity ||
        !openOpportunity(opportunity) ||
        !uploaded?.text ||
        uploaded.parseStatus !== "done"
      ) {
        return {
          text: "Your CV or the opportunity is unavailable. Send the CV and choose an open opportunity again.",
        };
      }
      await this.guard.assertAccess(userId, "/cv/ai/tailor");
      return this.metered(userId, "cvAi", async () => {
        const original = await this.cv.extractUploadedCv(userId, uploaded.text);
        const tailored = await this.cv.tailor(userId, {
          currentCV: original,
          opportunity: {
            id: target.action_target_id,
            title: String(opportunity.title),
            category:
              typeof opportunity.category === "string"
                ? opportunity.category
                : undefined,
            description: String(
              opportunity.description ?? opportunity.summary ?? "",
            ).slice(0, 5000),
            requirements: Array.isArray(opportunity.requirements)
              ? opportunity.requirements
                  .filter((x) => typeof x === "string")
                  .slice(0, 20)
              : [],
          },
        });
        const document = await this.documents.createCvDocument(
          userId,
          tailored.tailored_cv,
          {
            title: ("CV — " + opportunity.title).slice(0, 120),
            opportunityId: target.action_target_id,
          },
        );
        return {
          text:
            "Your tailored CV is ready. Review the details before submitting." +
            (tailored.improvements[0]
              ? "\n\n" + tailored.improvements[0].slice(0, 450)
              : ""),
          file: { documentId: document.id, fileName: "Edutu-tailored-CV.pdf" },
          outcome: "cv",
        };
      });
    }

    if (/^(?:matches|my matches|personalized matches|find my matches)[.!?]?$/i.test(text)) {
      const picks = await this.opportunities.getDashboardPicks(userId);
      const result = await this.matches(channel, message.sender, picks.opportunities);
      if (!picks.opportunities.length) {
        return { text: "No confirmed matches for your profile yet. Send SEARCH followed by a topic to browse open opportunities." };
      }
      return result;
    }

    const action = /^(save|bookmark|track|tailor) ([1-3])$/i.exec(text);
    if (action) {
      const id = await this.store.recentOpportunity(
        channel.phoneId,
        message.sender,
        Number(action[2]),
      );
      const opportunity = id ? await this.opportunities.findOne(id) : null;
      if (!id || !opportunity || !openOpportunity(opportunity)) {
        return {
          text: "That result is no longer available. Search again for current opportunities.",
        };
      }
      switch (action[1].toLowerCase()) {
        case "bookmark":
        case "save":
          await this.me.saveBookmark(authId, id, {});
          return {
            text: "Saved " + opportunity.title + " to your Edutu account.",
            outcome: "saved",
          };
        case "track":
          await this.me.createApplication(authId, {
            opportunityId: id,
            status: "draft",
          });
          return {
            text:
              "You're tracking " +
              opportunity.title +
              ". Reply APPLICATIONS to see your list.",
            outcome: "tracked",
          };
        default: {
          if (!binding.upload_id)
            return { text: "Reply CV HELP and send your CV first." };
          await this.guard.assertAccess(userId, "/cv/ai/tailor");
          const code = await this.store.requestAction(bindingId, "cv", id);
          return {
            text: code
              ? "Tailor your uploaded CV for " +
                opportunity.title +
                "? This uses your Edutu CV allowance or credits. Reply CONFIRM CV " +
                code +
                " within 10 minutes."
              : "Please send your CV again before tailoring.",
          };
        }
      }
    }

    if (!text) return { text: HELP };
    if (/^search\s+/i.test(text))
      return this.search(channel, message.sender, text);
    return this.coachReply(channel, message.sender, text, binding);
  }

  private async coachReply(
    channel: Channel,
    sender: string,
    text: string,
    binding: Binding,
  ): Promise<WhatsAppReply> {
    const { user_id: userId, auth_id: authId, binding_id: bindingId } = binding;
    await this.guard.assertAccess(userId, "/chat/messages");
    const runChat = (threadId: string | null, freeChat: boolean) =>
      this.chat.sendMessage(
        userId,
        { authId, message: text, threadId },
        { freeChat, allowedTools: COACH_TOOLS, signal: AbortSignal.timeout(75_000) },
      );
    const result = await this.metered(userId, "chatMessage", async (freeChat) => {
      try {
        return await runChat(binding.thread_id, freeChat);
      } catch (error) {
        // A learner can delete the WhatsApp coach thread in Edutu.
        if (!binding.thread_id || !(error instanceof NotFoundException))
          throw error;
        return runChat(null, freeChat);
      }
    });
    await this.store.setContext(bindingId, { threadId: result.threadId });
    const answer = result.assistantMessage?.content?.trim();
    const cards = result.assistantMessage?.metadata?.opportunities;
    if (Array.isArray(cards) && cards.length) {
      const candidates = cards.slice(0, 3);
      const verified = await Promise.all(
        candidates.map(async (card: unknown) => {
          const parsed = z
            .object({ id: UUID, matchReason: z.string().nullish() })
            .safeParse(card);
          if (!parsed.success) return null;
          const opportunity = await this.opportunities.findOne(parsed.data.id);
          return opportunity && openOpportunity(opportunity)
            ? { ...opportunity, matchReason: parsed.data.matchReason }
            : null;
        }),
      );
      const rows = verified.filter((row) => row !== null);
      const matches = await this.matches(channel, sender, rows);
      return {
        text: [
          rows.length === candidates.length ? answer?.slice(0, 950) : null,
          matches.text,
        ]
          .filter(Boolean)
          .join("\n\n"),
        outcome: matches.outcome,
      };
    }
    return {
      text: answer || "I couldn't finish that reply. Try asking again.",
    };
  }

  private async metered<T>(
    userId: string,
    action: AiMeteredAction,
    run: (freeChat: boolean) => Promise<T>,
  ) {
    const charge = await this.monetization.meter(userId, action);
    try {
      return await run(charge.freeChat === true);
    } catch (error) {
      await this.monetization.refund(charge);
      throw error;
    }
  }
}
