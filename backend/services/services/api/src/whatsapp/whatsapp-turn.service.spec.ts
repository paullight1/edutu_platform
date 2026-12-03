import type { ChatService } from "../chat/chat.service";
import type { CvService } from "../cv/cv.service";
import type { DocumentsService } from "../documents/documents.service";
import type { MeService } from "../me/me.service";
import type { MonetizationService } from "../monetization/monetization.service";
import type { WebPaidToolsGuard } from "../monetization/web-paid-tools.guard";
import type { OpportunitiesService } from "../opportunities/opportunities.service";
import type { UploadsService } from "../uploads/uploads.service";
import type { WhatsAppAccountService } from "./whatsapp-account.service";
import type { WhatsAppCommunityService } from "./whatsapp-community.service";
import type { WhatsAppEventsService } from "./whatsapp-events.service";
import type { WhatsAppMarketplaceService } from "./whatsapp-marketplace.service";
import { MetaWhatsApp } from "./whatsapp-meta";
import type { WhatsAppPlanningService } from "./whatsapp-planning.service";
import type { WhatsAppRemindersService } from "./whatsapp-reminders.service";
import type { Binding, WhatsAppStore } from "./whatsapp-store";
import type { WhatsAppStudyService } from "./whatsapp-study.service";
import type { WhatsAppVoiceService } from "./whatsapp-voice.service";
import { WhatsAppTurnService } from "./whatsapp-turn.service";

describe("WhatsApp learner workflow", () => {
  const id = "8395883c-2382-4a6d-af33-17f08c55b85a";
  const opportunity = {
    id,
    title: "Nursing Fellowship",
    status: "active",
    verification_status: "verified",
  };
  const input = { id: "wamid.1", at: Date.now(), sender: "2348012345678" };
  const channel = {
    phoneId: "123",
    secret: "secret",
    verifyToken: "verify",
    appUrl: "https://www.edutu.org",
    meta: new MetaWhatsApp("v1.0", "123", "token"),
  };
  const binding: Binding = {
    user_id: "db-user",
    auth_id: "user_clerk",
    binding_id: "binding",
    thread_id: null,
    upload_id: "upload",
    cv_consent: true,
  };
  let store: {
    rememberOpportunities: jest.Mock;
    recentOpportunity: jest.Mock;
    requestAction: jest.Mock;
    consumeAction: jest.Mock;
    setContext: jest.Mock;
  };
  let opportunities: { getDashboardPicks: jest.Mock; hybridSearch: jest.Mock; findOne: jest.Mock };
  let chat: { sendMessage: jest.Mock };
  let uploads: { getExtractedText: jest.Mock };
  let cv: { extractUploadedCv: jest.Mock; tailor: jest.Mock };
  let me: { createApplication: jest.Mock };
  let monetization: { meter: jest.Mock; refund: jest.Mock };
  let service: WhatsAppTurnService;
  let planning: { recognizes: jest.Mock; reply: jest.Mock };
  let study: { recognizes: jest.Mock; reply: jest.Mock };
  let account: { recognizes: jest.Mock; reply: jest.Mock };
  let voice: { recognizes: jest.Mock; reply: jest.Mock; settings: jest.Mock };

  beforeEach(() => {
    store = {
      rememberOpportunities: jest.fn(),
      recentOpportunity: jest.fn().mockResolvedValue(id),
      requestAction: jest.fn().mockResolvedValue("012345abcdef"),
      consumeAction: jest.fn(),
      setContext: jest.fn(),
    };
    opportunities = {
      getDashboardPicks: jest.fn().mockResolvedValue({ opportunities: [opportunity] }),
      hybridSearch: jest.fn().mockResolvedValue([opportunity]),
      findOne: jest.fn().mockResolvedValue(opportunity),
    };
    chat = {
      sendMessage: jest.fn().mockResolvedValue({
        threadId: "thread",
        assistantMessage: { content: "Here are some matches." },
      }),
    };
    uploads = {
      getExtractedText: jest
        .fn()
        .mockResolvedValue({ text: "CV source", parseStatus: "done" }),
    };
    cv = {
      extractUploadedCv: jest.fn().mockResolvedValue({ summary: "Nurse" }),
      tailor: jest.fn().mockResolvedValue({
        tailored_cv: { summary: "Nurse" },
        improvements: ["Lead with relevant experience."],
      }),
    };
    me = { createApplication: jest.fn() };
    monetization = { meter: jest.fn().mockResolvedValue({ charged: 0 }), refund: jest.fn() };
    planning = { recognizes: jest.fn(), reply: jest.fn() };
    study = { recognizes: jest.fn(), reply: jest.fn() };
    account = { recognizes: jest.fn(), reply: jest.fn() };
    voice = { recognizes: jest.fn(), reply: jest.fn(), settings: jest.fn() };
    service = new WhatsAppTurnService(
      store as unknown as WhatsAppStore,
      opportunities as unknown as OpportunitiesService,
      chat as unknown as ChatService,
      uploads as unknown as UploadsService,
      cv as unknown as CvService,
      {
        createCvDocument: jest.fn().mockResolvedValue({ id: "cv-doc" }),
      } as unknown as DocumentsService,
      me as unknown as MeService,
      monetization as unknown as MonetizationService,
      { assertAccess: jest.fn() } as unknown as WebPaidToolsGuard,
      planning as unknown as WhatsAppPlanningService,
      { reply: jest.fn() } as unknown as WhatsAppEventsService,
      study as unknown as WhatsAppStudyService,
      account as unknown as WhatsAppAccountService,
      {
        recognizes: jest.fn(),
        reply: jest.fn(),
      } as unknown as WhatsAppCommunityService,
      { reply: jest.fn() } as unknown as WhatsAppMarketplaceService,
      voice as unknown as WhatsAppVoiceService,
      { settings: jest.fn() } as unknown as WhatsAppRemindersService,
    );
  });

  it("requires linking for voice and treats transcribed commands as coach input", async () => {
    const message = { ...input, audio: { id: "123", mime_type: "audio/ogg" } };
    expect((await service.reply(channel, message, null)).text).toContain(
      "Reply LINK",
    );
    expect(voice.reply).not.toHaveBeenCalled();
    voice.reply.mockImplementationOnce((_channel, _note, _binding, answer) =>
      answer("TRACK 1"),
    );
    await service.reply(channel, message, { ...binding, voice_consent: true });
    expect(chat.sendMessage).toHaveBeenCalledWith(
      binding.user_id,
      expect.objectContaining({ message: "TRACK 1" }),
      expect.any(Object),
    );
    expect(me.createApplication).not.toHaveBeenCalled();
  });

  it.each(["GOALS", "QUIZZES"])(
    "keeps %s behind the linked account and routes it before the coach",
    async (text) => {
      const feature = text === "GOALS" ? planning : study;
      feature.recognizes.mockReturnValue(true);
      const message = { ...input, text };
      expect((await service.reply(channel, message, null)).text).toContain(
        "Reply LINK",
      );
      expect(feature.reply).not.toHaveBeenCalled();
      feature.reply.mockResolvedValue({ text: "Your items" });
      expect(await service.reply(channel, message, binding)).toEqual({
        text: "Your items",
      });
      expect(feature.reply).toHaveBeenCalledWith(text, binding.user_id);
      expect(monetization.meter).not.toHaveBeenCalled();
    },
  );

  it("never loads wallet details for an unlinked sender", async () => {
    account.recognizes.mockReturnValue(true);
    const message = { ...input, text: "WALLET" };
    expect((await service.reply(channel, message, null)).text).toContain(
      "Reply LINK",
    );
    expect(account.reply).not.toHaveBeenCalled();
    account.reply.mockResolvedValue({ text: "Available credits: 42" });
    expect((await service.reply(channel, message, binding)).text).toContain(
      "42",
    );
    expect(account.reply).toHaveBeenCalledWith(
      "WALLET",
      channel.appUrl,
      binding,
    );
  });

  it("searches the real catalog boundary without a linked identity or AI turn", async () => {
    const result = await service.reply(
      channel,
      { ...input, text: "Find nursing fellowships" },
      null,
    );
    expect(opportunities.hybridSearch).toHaveBeenCalledWith(
      "nursing fellowships",
      {},
      3,
    );
    expect(result.text).toContain("/opportunities/" + id);
    expect(store.rememberOpportunities).toHaveBeenCalledWith(
      "123",
      input.sender,
      [id],
    );
    expect(chat.sendMessage).not.toHaveBeenCalled();
    expect(monetization.meter).not.toHaveBeenCalled();
  });

  it("requires linking for private actions and uses the linked account to track a match", async () => {
    expect(
      (await service.reply(channel, { ...input, text: "TRACK 1" }, null)).text,
    ).toContain("Reply LINK");
    expect(me.createApplication).not.toHaveBeenCalled();
    await service.reply(channel, { ...input, text: "TRACK 1" }, binding);
    expect(me.createApplication).toHaveBeenCalledWith("user_clerk", {
      opportunityId: id,
      status: "draft",
    });
  });

  it("returns profile-checked MATCHES and remembers the result for save and track", async () => {
    const reply = await service.reply(channel, { ...input, text: "MATCHES" }, binding);
    expect(opportunities.getDashboardPicks).toHaveBeenCalledWith(binding.user_id);
    expect(reply.text).toContain(opportunity.title);
    expect(store.rememberOpportunities).toHaveBeenCalledWith(channel.phoneId, input.sender, [id]);
    expect(chat.sendMessage).not.toHaveBeenCalled();
    expect(monetization.meter).not.toHaveBeenCalled();
  });

  it("meters personalized chat with only supported coach tools", async () => {
    await service.reply(
      channel,
      { ...input, text: "Find personalized matches" },
      binding,
    );
    expect(monetization.meter).toHaveBeenCalledWith("db-user", "chatMessage");
    expect(chat.sendMessage).toHaveBeenCalledWith(
      "db-user",
      expect.objectContaining({ authId: "user_clerk" }),
      expect.objectContaining({
        allowedTools: expect.any(Set),
      }),
    );
    const tools = chat.sendMessage.mock.calls[0][2].allowedTools;
    expect(tools.has("recommend_opportunities")).toBe(true);
    expect(tools.has("mark_submitted")).toBe(false);
    expect(tools.has("draft_cv")).toBe(false);
  });

  it("removes a closed personalized match and does not repeat the stale coach recommendation", async () => {
    chat.sendMessage.mockResolvedValueOnce({
      threadId: "thread",
      assistantMessage: {
        content: "Apply to Nursing Fellowship.",
        metadata: { opportunities: [opportunity] },
      },
    });
    opportunities.findOne.mockResolvedValueOnce({
      ...opportunity,
      status: "closed",
    });
    const reply = await service.reply(
      channel,
      { ...input, text: "Find personalized matches" },
      binding,
    );
    expect(reply.text).not.toContain("Nursing Fellowship");
    expect(reply.text).toContain("couldn't find an open match");
    expect(store.rememberOpportunities).toHaveBeenCalledWith(
      "123",
      input.sender,
      [],
    );
  });

  it("only charges after the exact CV action is confirmed and returns an owned document reference", async () => {
    await service.reply(channel, { ...input, text: "TAILOR 1" }, binding);
    expect(store.requestAction).toHaveBeenCalledWith("binding", "cv", id);
    expect(monetization.meter).not.toHaveBeenCalled();
    store.consumeAction
      .mockResolvedValueOnce({ action_target_id: id, upload_id: "upload" })
      .mockResolvedValueOnce(null);
    const confirm = { ...input, text: "CONFIRM CV 012345abcdef" };
    expect((await service.reply(channel, confirm, binding)).file).toEqual({
      documentId: "cv-doc",
      fileName: "Edutu-tailored-CV.pdf",
    });
    await service.reply(channel, confirm, binding);
    expect(monetization.meter).toHaveBeenCalledTimes(1);
    expect(uploads.getExtractedText).toHaveBeenCalledWith("db-user", "upload");
  });
});
