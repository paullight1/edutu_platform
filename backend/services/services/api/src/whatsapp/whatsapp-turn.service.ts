import { learnerName } from "../profile/learner-name";
import { ScheduledRemindersService } from "../messaging/scheduled-reminders.service";
import { ChatAutoApplyService } from "../messaging/chat-auto-apply.service";
import { WhatsAppCallingService } from "./whatsapp-calling.service";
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
import { openOpportunity } from "../messaging/open-opportunity";
import { UploadsService } from "../uploads/uploads.service";
import { WhatsAppAccountService } from "./whatsapp-account.service";
import { WhatsAppCommunityService } from "./whatsapp-community.service";
import {
  conversationalCommand,
  parseChatAction,
  spokenChatAction,
} from "../messaging/chat-actions";
import type { MessagingChannel } from "../messaging/messaging-channel";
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

const UUID = z.string().uuid();
const COACH_TOOLS = new Set([
  "recommend_opportunities",
  "search_opportunities",
  "get_upcoming_deadlines",
  "get_user_profile",
  "list_applications",
  "get_application_status",
]);
const HELP =
  "Ask me to find scholarships in your field, browse events, or explore Edutu’s marketplace. " +
  "Send LINK to connect your Edutu account for personal matches, reminders and applications. Send SUPPORT for help.";
const LINKED_HELP =
  "Try “show my matches”, “auto apply for the second one”, or “remind me to apply for this opportunity next month”. " +
  "You can also ask about your goals, CV, study decks, events or account. Send VOICE HELP for voice notes, WALLET for your balance, or UNLINK to disconnect.";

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
    private readonly scheduled: ScheduledRemindersService,
    private readonly autoApply: ChatAutoApplyService,
    private readonly calling: WhatsAppCallingService,
  ) {}

  async reply(
    channel: MessagingChannel,
    message: InboundMessage,
    binding: Binding | null,
  ): Promise<WhatsAppReply> {
    const text = message.text && (await this.interpret(message.text, binding));
    return this.dispatch(channel, { ...message, text }, binding, true);
  }

  private async interpret(input: string, binding: Binding | null) {
    const ordinal = /^(?:the )?(first|second|third|[1-3])(?: one)?[.!]?$/i.exec(
      input.trim(),
    );
    if (binding && ordinal) {
      const n =
        ({ first: 1, second: 2, third: 3 } as Record<string, number>)[
          ordinal[1].toLowerCase()
        ] ?? Number(ordinal[1]);
      const choice = await this.store.choose(binding.binding_id, n);
      if (choice) return choice;
    }
    return conversationalCommand(input);
  }

  private async dispatch(
    channel: MessagingChannel,
    message: InboundMessage,
    binding: Binding | null,
    allowCoach: boolean,
  ): Promise<WhatsAppReply> {
    const { key, appUrl } = channel;
    const text = message.text ?? "";
    if (/^help$/i.test(text)) {
      if (!binding) return { text: HELP };
      return {
        text: channel.sendApplicationUpdate
          ? LINKED_HELP +
            "\nType UPDATES to manage WhatsApp application status updates."
          : LINKED_HELP,
      };
    }
    if (
      binding &&
      /^(?:hi|hello|hey|start|good (?:morning|afternoon|evening))[.!?]?$/i.test(
        text,
      )
    ) {
      const name = learnerName(binding.full_name);
      const field = binding.major
        ?.replace(/[\p{Cc}\p{Cf}]/gu, " ")
        .slice(0, 80);
      return {
        text:
          (name ? "Hi, " + name + "!" : "Hi!") +
          " I can find opportunities" +
          (field ? " in " + field : " that fit your Edutu profile") +
          ", prepare an application or remind you before a deadline. What would you like to do?",
      };
    }
    const reminderReply = await this.reminders.settings(
      channel,
      message,
      binding,
    );
    if (reminderReply) return reminderReply;
    if (/^settings$/i.test(text))
      return {
        text:
          (binding
            ? "This chat is connected. Manage the connection at "
            : "Connect your account at ") +
          appUrl +
          "/" +
          channel.provider,
      };
    if (/^(support|human)$/i.test(text))
      return {
        text: "Contact Edutu support at " + appUrl + "/help",
        outcome: "support",
      };
    if (/^unlink$/i.test(text)) {
      await this.store.unlink(key, { sender: message.sender });
      return {
        text: "This chat is disconnected from Edutu. Your Edutu records are still available in your account.",
      };
    }
    const linkProof = /^link ([a-f0-9]{24})$/i.exec(text);
    if (linkProof) {
      const linked = await this.store.confirm(
        key,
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
      const token = await this.store.startLink(key, message.sender);
      return {
        text: token
          ? "Sign in to Edutu using this link, then send the code back here within 10 minutes. " +
            appUrl +
            "/" +
            channel.provider +
            "#link=" +
            token
          : "This chat is already linked. Reply UNLINK to disconnect.",
      };
    }

    const eventReply = text
      ? await this.events.reply(text, appUrl, binding, channel.provider)
      : null;
    if (eventReply) return eventReply;
    const marketplaceReply = text
      ? await this.marketplace.reply(text, binding, channel.provider)
      : null;
    if (marketplaceReply) return marketplaceReply;

    if (!binding) {
      if (
        message.document ||
        message.audio ||
        /^(?:remind|auto |confirm |call me|move reminder|cancel reminder)/i.test(
          text,
        ) ||
        this.planning.recognizes(text) ||
        this.study.recognizes(text) ||
        this.account.recognizes(text) ||
        this.community.recognizes(text) ||
        this.voice.recognizes(text) ||
        /\b(?:my applications?|my profile|my deadlines|personalized|matches|bookmarks?|tailor|cv|resume|track|saved?|documents?|deadlines|applications|apply)\b/i.test(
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
          async (transcript) => {
            const current = await this.store.binding(
              channel.key,
              message.sender,
            );
            if (
              current?.binding_id !== binding.binding_id ||
              !current.voice_consent
            )
              return {
                text: "Reconnect your account and enable voice notes to continue.",
              };
            const command = await this.interpret(
              transcript.replace(/[.!?]+$/u, ""),
              current,
            );
            if (
              /^(?:confirm\b|link\b|unlink\b|stop$|accept cv$|voice (?:on|off)$|(?:updates|reminders) (?:on|off)$)/i.test(
                command,
              )
            )
              return {
                text: "Please type that confirmation or privacy setting in your private chat.",
              };
            const action = spokenChatAction(command);
            if (action?.preview)
              return {
                text:
                  "I heard a request to change your Edutu account. To confirm, send this message:\n" +
                  action.command,
              };
            if (action || /^(?:hi|hello|hey)$/i.test(command))
              return this.dispatch(
                channel,
                {
                  ...message,
                  audio: undefined,
                  text: action?.command ?? command,
                },
                current,
                false,
              );
            return this.coachReply(
              channel,
              message.sender,
              transcript,
              current,
            );
          },
        );
      }
      if (this.voice.recognizes(text))
        return await this.voice.settings(text, binding);
      return await this.linkedReply(channel, message, binding, allowCoach);
    } catch (error) {
      if (error instanceof HttpException) {
        const status = error.getStatus();
        if (status === 402 || status === 429) {
          const response = error.getResponse();
          const reason =
            typeof response === "object" && "message" in response
              ? response.message
              : response;
          return {
            text:
              typeof reason === "string"
                ? reason
                : status === 402
                  ? "Your Edutu allowance or credits are insufficient. Reply WALLET to check your balance."
                  : "You reached the limit for this action. Try again after it resets.",
          };
        }
        if (status === 403)
          return {
            text: "This feature is currently unavailable for your account. Reply SUPPORT for help.",
          };
      }
      throw error;
    }
  }

  private async search(
    channel: MessagingChannel,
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
    channel: MessagingChannel,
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
      channel.key,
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
        String(row.id)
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
    channel: MessagingChannel,
    message: InboundMessage,
    binding: Binding,
    allowCoach: boolean,
  ): Promise<WhatsAppReply> {
    const text = message.text ?? "";
    const { user_id: userId, auth_id: authId, binding_id: bindingId } = binding;
    if (text) {
      const scheduled = await this.scheduled.reply(channel, message, binding);
      if (scheduled) return scheduled;
      const autoApply = await this.autoApply.reply(text, binding, channel);
      if (autoApply) return autoApply;
      const call = await this.calling.reply(channel, message, binding);
      if (call) return call;
      const planningReply = await this.planning.reply(text, userId);
      if (planningReply) return planningReply;
      const studyReply = await this.study.reply(text, userId);
      if (studyReply) return studyReply;
      const accountReply = await this.account.reply(
        text,
        channel.appUrl,
        binding,
        channel.provider,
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
        buffer = await channel.transport.download(message.document);
      } catch {
        return {
          text: "I couldn't download that CV. Check the format and size, then send it again.",
        };
      }
      if (
        (await this.store.binding(channel.key, message.sender))?.binding_id !==
        bindingId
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
    if (/^saved$/i.test(text)) {
      const bookmarks = (await this.me.listBookmarks(authId)).slice(0, 3);
      await this.store.rememberOpportunities(
        channel.key,
        message.sender,
        bookmarks.map((item) => item.opportunity_id),
      );
      return {
        text: bookmarks.length
          ? bookmarks
              .map(
                (item, i) =>
                  i +
                  1 +
                  ". " +
                  item.opportunity_title +
                  "\n" +
                  channel.appUrl +
                  "/opportunities/" +
                  item.opportunity_id,
              )
              .join("\n\n") +
            "\n\nAll saved opportunities: " +
            channel.appUrl +
            "/app/saved"
          : "You have no saved opportunities yet. Ask me to find a scholarship.",
      };
    }
    if (/^documents$/i.test(text)) {
      await this.guard.assertAccess(userId, "/documents");
      const docs = (await this.documents.list(userId)).slice(0, 6);
      return {
        text: docs.length
          ? docs
              .map(
                (doc) =>
                  doc.title + "\nSend DOCUMENT " + doc.id + " for the PDF.",
              )
              .join("\n\n")
          : "There are no documents in your Edutu account yet. Send CV HELP to get started.",
      };
    }
    const download = /^document (\S+)$/i.exec(text);
    if (download) {
      await this.guard.assertAccess(userId, "/documents");
      if (!UUID.safeParse(download[1]).success)
        return { text: "Send DOCUMENTS to choose a file." };
      try {
        const doc = await this.documents.get(userId, download[1]);
        return {
          text: doc.title,
          file: { documentId: doc.id, fileName: "Edutu-document.pdf" },
        };
      } catch (error) {
        if (error instanceof NotFoundException)
          return {
            text: "That document is unavailable. Send DOCUMENTS to see your files.",
          };
        throw error;
      }
    }
    if (
      /^(?:please )?(?:save|bookmark|track|tailor)(?: (?:it|that|this)(?: one)?)?[.!?]?$/i.test(
        text,
      )
    )
      return {
        text: "Which result do you mean? Tell me its number, for example “save the second one”.",
      };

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
            .map((record, index) => {
              const attempt = z
                .object({ id: UUID })
                .safeParse("auto_apply" in record ? record.auto_apply : null);
              return (
                `${index + 1}. ${record.opportunity_title} · ${"status" in record ? record.status : "draft"}` +
                (attempt.success ? "\nAUTO STATUS " + attempt.data.id : "")
              );
            })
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
            String(record.opportunity_title ?? "this application") +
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
          "Recorded " +
          String(record.opportunity_title ?? "this application") +
          " as submitted in Edutu.",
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

    if (
      /^(?:matches|my matches|personalized matches|find my matches)[.!?]?$/i.test(
        text,
      )
    ) {
      const picks = await this.opportunities.getDashboardPicks(userId);
      const result = await this.matches(
        channel,
        message.sender,
        picks.opportunities,
      );
      if (!picks.opportunities.length) {
        return {
          text: "No confirmed matches for your profile yet. Send SEARCH followed by a topic to browse open opportunities.",
        };
      }
      return result;
    }

    const fit = /^fit ([1-3])$/i.exec(text);
    const confirmedFit = /^confirm fit ([a-f0-9]{12})$/i.exec(text);
    if (fit || confirmedFit) {
      const target = confirmedFit
        ? (
            await this.store.consumeAction(
              bindingId,
              "fit",
              confirmedFit[1].toLowerCase(),
            )
          )?.action_target_id
        : await this.store.selectedOpportunity(bindingId, Number(fit![1]));
      if (!target)
        return { text: "Select a current match with FIT 1, 2 or 3." };
      const listing = await this.opportunities.findOne(target);
      if (!openOpportunity(listing))
        return {
          text: "That match is no longer available. Send MATCHES to refresh.",
        };
      await this.guard.assertAccess(userId, "/chat/messages");
      if (!confirmedFit) {
        const code = await this.store.requestAction(bindingId, "fit", target);
        return {
          text: code
            ? "Assess your fit for " +
              listing.title +
              " using your Edutu profile? This uses your AI action allowance or credits. Reply CONFIRM FIT " +
              code +
              " within 10 minutes."
            : "Reconnect your account to continue.",
        };
      }
      const result = await this.chat.assessConfirmedFit(userId, authId, target);
      return {
        text: result.verdict
          ? [result.verdict, result.gaps?.[0], result.next_actions?.[0]]
              .filter(Boolean)
              .join("\n")
          : "The fit assessment is unavailable. Check your Edutu account before trying again.",
      };
    }

    const action = /^(save|bookmark|track|apply|tailor) ([1-3])$/i.exec(text);
    if (action) {
      const id = await this.store.recentOpportunity(
        channel.key,
        message.sender,
        Number(action[2]),
      );
      const opportunity = id ? await this.opportunities.findOne(id) : null;
      if (!id || !opportunity || !openOpportunity(opportunity)) {
        return {
          text: "That result is no longer available. Search again for current opportunities.",
        };
      }
      await this.store.focusOpportunity(bindingId, id);
      switch (action[1].toLowerCase()) {
        case "apply":
          return {
            text:
              "Open the application instructions for " +
              opportunity.title +
              ": " +
              channel.appUrl +
              "/opportunities/" +
              id +
              "\n\nTo prepare or track it in Edutu, reply TRACK " +
              action[2] +
              ". To use Auto Apply, reply AUTO APPLY " +
              action[2] +
              ".",
          };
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

    if (!text) return { text: LINKED_HELP };
    if (/^search\s+/i.test(text))
      return this.search(channel, message.sender, text);
    return allowCoach
      ? this.coachReply(channel, message.sender, text, binding)
      : { text: "I need a little more detail. Which Edutu item do you mean?" };
  }

  private async coachReply(
    channel: MessagingChannel,
    sender: string,
    text: string,
    binding: Binding,
  ): Promise<WhatsAppReply> {
    const { user_id: userId, auth_id: authId, binding_id: bindingId } = binding;
    if (/\b(?:link [a-f0-9]{24,64}|confirm [a-z]+ [a-f0-9]{12})\b/i.test(text))
      return {
        text: "Send the confirmation from Edutu as a separate typed message in this chat.",
      };
    await this.guard.assertAccess(userId, "/chat/messages");
    let actionReply: WhatsAppReply | undefined;
    const prepareAction = async (raw: string) => {
      const action = parseChatAction(raw);
      if (!action) {
        actionReply = {
          text: "I need a little more detail. Which item do you mean, and what would you like to do with it?",
        };
      } else {
        const current = await this.store.binding(channel.key, sender);
        if (!current || current.binding_id !== bindingId) {
          actionReply = {
            text: "Reconnect your Edutu account before continuing.",
          };
          return actionReply.text;
        }
        actionReply = action.preview
          ? {
              text:
                "To make this change on your Edutu account, send this message:\n" +
                action.command,
            }
          : await this.dispatch(
              channel,
              { sender, id: "", at: Date.now(), text: action.command },
              current,
              false,
            );
      }
      // Proofs belong to the originating chat and must not enter coach history.
      return actionReply.text.replace(
        /CONFIRM ([A-Z]+) [a-f0-9]{12}/g,
        "the confirmation in your private chat",
      );
    };
    const runChat = (threadId: string | null, freeChat: boolean) =>
      this.chat.sendMessage(
        userId,
        { authId, message: text, threadId },
        {
          freeChat,
          allowedTools: COACH_TOOLS,
          messaging: { provider: channel.provider, prepareAction },
          signal: AbortSignal.timeout(75_000),
        },
      );
    const result = await this.metered(
      userId,
      "chatMessage",
      async (freeChat) => {
        try {
          return await runChat(binding.thread_id, freeChat);
        } catch (error) {
          // A learner can delete the WhatsApp coach thread in Edutu.
          if (
            actionReply ||
            !binding.thread_id ||
            !(error instanceof NotFoundException)
          )
            throw error;
          return runChat(null, freeChat);
        }
      },
    );
    await this.store.setContext(bindingId, { threadId: result.threadId });
    if (actionReply) return actionReply;
    // A degraded model-only turn has no receipt for a requested operation.
    if (
      /^(?:please )?(?:(?:can|could|would) you )?(?:remind me|(?:set|schedule) (?:me )?a reminder)\b/i.test(
        text,
      )
    )
      return {
        text: "Which opportunity and date should I use? For example, send REMIND 1 tomorrow at 14:30.",
      };
    if (
      /^(?:please )?(?:(?:can|could|would) you )?(?:auto[ -]?apply|start auto[ -]?apply)\b/i.test(
        text,
      )
    )
      return {
        text: "Send MATCHES and select the opportunity with AUTO APPLY followed by its number.",
      };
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
