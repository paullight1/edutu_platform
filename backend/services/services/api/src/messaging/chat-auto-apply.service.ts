import { HttpException, Injectable } from "@nestjs/common";
import { z } from "zod";
import { AutoApplyLaunchService } from "../me/auto-apply-launch.service";
import { MeService } from "../me/me.service";
import { OpportunitiesService } from "../opportunities/opportunities.service";
import { WhatsAppStore, type Binding } from "../whatsapp/whatsapp-store";
import { openOpportunity } from "./open-opportunity";
import type { MessagingChannel } from "./messaging-channel";

const uuid = z.string().uuid();
const questionAnswer = z.object({
  version: z.number().int().positive(),
  answer: z.string().min(1).max(1200),
});
const stateNames: Record<string, string> = {
  queued: "queued for preparation",
  running: "preparing your draft",
  paused: "paused",
  needs_input: "waiting for your input",
  needs_review: "ready for your review",
  cancelled: "cancelled",
  failed: "stopped",
  submitting: "awaiting the provider",
  unconfirmed: "awaiting a receipt",
  submitted: "recorded as submitted",
};

@Injectable()
export class ChatAutoApplyService {
  constructor(
    private readonly store: WhatsAppStore,
    private readonly launch: AutoApplyLaunchService,
    private readonly opportunities: OpportunitiesService,
    private readonly me: MeService,
  ) {}

  async reply(text: string, b: Binding, channel: MessagingChannel) {
    if (/^auto cvs$/i.test(text)) {
      const cvs = await this.launch.listCvs(b.auth_id);
      return {
        text: cvs.length
          ? cvs
              .slice(0, 15)
              .map((cv) => String(cv.name).slice(0, 80) + " · " + cv.id)
              .join("\n") +
            "\nUse AUTO APPLY 1 WITH CV followed by its ID to use that CV."
          : "You have no saved application CVs in Edutu.",
      };
    }
    const start =
      /^auto apply(?: (this|[1-3]))?(?: with cv ([a-f0-9-]{36}))?$/i.exec(text);
    const status = /^auto status (\S+)$/i.exec(text);
    const answer = /^auto answer (\S+) (.{1,1200})$/iu.exec(text);
    const confirm = /^confirm autoapply ([a-f0-9]{12})$/i.exec(text);
    if (!start && !status && !answer && !confirm) return null;
    const owner = b.auth_id;
    try {
      if (status || answer) {
        const id = uuid.safeParse((status ?? answer)![1]);
        if (!id.success)
          return { text: "Use the attempt ID from your Auto Apply reply." };
        const attempt = await this.launch.attempt(owner, id.data);
        if (!answer) return { text: this.describe(attempt, channel) };
        if (!this.acceptsAnswer(attempt))
          return { text: this.describe(attempt, channel) };
        const code = await this.store.requestAction(
          b.binding_id,
          "autoapply",
          id.data,
          JSON.stringify({ version: attempt.version, answer: answer[2] }),
        );
        return {
          text: code
            ? "For “" +
              String(attempt.question).slice(0, 350) +
              "”, save this answer?\n" +
              answer[2] +
              "\nReply CONFIRM AUTOAPPLY " +
              code +
              " within 10 minutes."
            : "Reconnect your account to continue.",
        };
      }
      if (confirm) {
        const action = await this.store.consumeAction(
          b.binding_id,
          "autoapply",
          confirm[1].toLowerCase(),
        );
        if (!action)
          return {
            text: "That Auto Apply confirmation expired. Ask for the opportunity or question again.",
          };
        const options = action.action_text
          ? JSON.parse(action.action_text)
          : {};
        if ("answer" in options) {
          const data = questionAnswer.parse(options);
          await this.launch.answer(owner, action.action_target_id, data);
          return {
            text:
              "Answer saved to your Edutu application. Send AUTO STATUS " +
              action.action_target_id +
              " for the next step.",
          };
        }
        const id = action.action_target_id;
        const listing = await this.opportunities.findOne(id);
        if (!openOpportunity(listing))
          return { text: "This opportunity is no longer open." };
        const ready = await this.launch.opportunity(owner, id);
        const unavailable = await this.check(ready, owner, id, channel);
        if (unavailable) return { text: unavailable };
        const draft = await this.me.createApplication(owner, {
          opportunityId: id,
          status: "draft",
        });
        const attempt = await this.launch.start(
          owner,
          uuid.parse(draft.id),
          z.object({ cvId: uuid.optional() }).strict().parse(options),
        );
        return {
          text:
            listing.title +
            " is " +
            (stateNames[attempt.state] ?? "in your application tracker") +
            ". Check its progress with AUTO STATUS " +
            attempt.id +
            ". You review and submit the final application on the provider’s website." +
            (channel.sendApplicationUpdate
              ? " Reply UPDATES ON for automatic WhatsApp status updates."
              : ""),
        };
      }
      const n = start![1];
      const id = await this.store.selectedOpportunity(
        b.binding_id,
        n && /^[1-3]$/.test(n) ? Number(n) : undefined,
      );
      if (
        !id &&
        !start![2] &&
        (await this.store.askWhich(b.binding_id, "autoapply"))
      )
        return {
          text: "Which of your recent results should I prepare? Reply with its number.",
        };
      if (!id)
        return {
          text: "Which opportunity should I prepare? Send MATCHES, then AUTO APPLY 1, 2 or 3.",
        };
      const listing = await this.opportunities.findOne(id);
      if (!openOpportunity(listing))
        return {
          text: "That opportunity is no longer open. Send MATCHES for current options.",
        };
      await this.store.focusOpportunity(b.binding_id, id);
      const ready = await this.launch.opportunity(owner, id);
      const unavailable = await this.check(ready, owner, id, channel);
      if (unavailable) return { text: unavailable };
      const cvId = start![2]?.toLowerCase();
      const cv =
        cvId && uuid.safeParse(cvId).success
          ? (await this.launch.listCvs(owner)).find((row) => row.id === cvId)
          : null;
      if (cvId && !cv)
        return {
          text: "That CV is unavailable. Send AUTO CVS to see your saved CVs.",
        };
      const code = await this.store.requestAction(
        b.binding_id,
        "autoapply",
        id,
        cv ? JSON.stringify({ cvId }) : undefined,
      );
      return {
        text: code
          ? "Prepare an application for " +
            listing.title +
            " using your Edutu application profile" +
            (cv ? " and CV “" + String(cv.name).slice(0, 80) + "”" : "") +
            "? This uses one of your " +
            ready.allowance.monthlyLimit +
            " monthly Auto Apply runs (" +
            ready.allowance.used +
            " used). You review the draft and submit it on the provider’s website. Reply CONFIRM AUTOAPPLY " +
            code +
            " within 10 minutes."
          : "Reconnect your account to continue.",
      };
    } catch (error) {
      if (
        error instanceof HttpException &&
        [404, 409, 412, 422, 429, 503].includes(error.getStatus())
      ) {
        const reason = error.getResponse();
        return { text: typeof reason === "string" ? reason : error.message };
      }
      throw error;
    }
  }

  private acceptsAnswer(attempt: Record<string, unknown>) {
    return (
      attempt.state === "needs_input" &&
      !!attempt.question &&
      !attempt.handoffRequired &&
      !attempt.attachmentRequired &&
      !attempt.cvRequested &&
      !attempt.applicantOnly &&
      !attempt.listingClosed
    );
  }

  private describe(a: Record<string, unknown>, channel: MessagingChannel) {
    const title = String(a.title ?? "Your application").slice(0, 150);
    const status =
      title +
      " is " +
      (stateNames[String(a.state)] ?? "in your Edutu tracker") +
      ".";
    if (this.acceptsAnswer(a)) {
      const options = Array.isArray(a.choices)
        ? a.choices.slice(0, 15).join(", ").slice(0, 600)
        : "";
      return [
        status,
        String(a.question).slice(0, 400),
        options,
        "Send AUTO ANSWER " + String(a.id) + " followed by your answer.",
      ]
        .filter(Boolean)
        .join("\n");
    }
    if (a.state === "submitted")
      return (
        status +
        (a.receiptStatus === "confirmed"
          ? " The provider confirmed receipt."
          : " This was recorded by the applicant.")
      );
    if (a.state === "needs_review" || a.state === "needs_input")
      return (
        status +
        " Open Auto Apply in the Edutu app to review the fields or attach documents." +
        (typeof a.handoffUrl === "string"
          ? "\nProvider’s website: " + a.handoffUrl
          : "")
      );
    return (
      status + "\nYour applications: " + channel.appUrl + "/app/applications"
    );
  }

  private async check(
    ready: Awaited<ReturnType<AutoApplyLaunchService["opportunity"]>>,
    owner: string,
    id: string,
    channel: MessagingChannel,
  ) {
    if (ready.attempt)
      return (
        this.describe(
          await this.launch.attempt(owner, ready.attempt.id),
          channel,
        ) +
        "\nCheck again with AUTO STATUS " +
        ready.attempt.id
      );
    if (!ready.available)
      return (
        ("applicantOnly" in ready && ready.applicantOnly
          ? "This provider requires you to complete your own application."
          : "Auto Apply is unavailable for this opportunity.") +
        "\nApplication instructions: " +
        channel.appUrl +
        "/opportunities/" +
        id
      );
    if (ready.profileRequired)
      return "Complete your application profile in Edutu’s Auto Apply screen, then ask me again.";
    if (
      !ready.allowance ||
      ready.allowance.used >= ready.allowance.monthlyLimit
    )
      return "You have no Auto Apply runs left on your current Edutu allowance.";
    return null;
  }
}
