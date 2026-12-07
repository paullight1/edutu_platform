import { ChatAutoApplyService } from "./chat-auto-apply.service";
import type { MessagingChannel } from "./messaging-channel";
import type { Binding, WhatsAppStore } from "../whatsapp/whatsapp-store";
import type { AutoApplyLaunchService } from "../me/auto-apply-launch.service";
import type { OpportunitiesService } from "../opportunities/opportunities.service";
import type { MeService } from "../me/me.service";

const listingId = "abdc9245-529f-4cc8-ab9d-ee45c56e0385",
  draftId = "a6a34211-f6ec-4389-b9ec-c29d955cff07",
  code = "0123456789ab";
const binding = { auth_id: "user_clerk", binding_id: "binding" } as Binding;
const channel = { appUrl: "https://www.edutu.org" } as MessagingChannel;
function fixture() {
  const store = {
    selectedOpportunity: jest.fn().mockResolvedValue(listingId),
    focusOpportunity: jest.fn(),
    requestAction: jest.fn().mockResolvedValue(code),
    consumeAction: jest.fn(),
  };
  const launch = {
    listCvs: jest.fn().mockResolvedValue([]),
    opportunity: jest.fn().mockResolvedValue({
      available: true,
      allowance: { used: 0, monthlyLimit: 2 },
    }),
    start: jest.fn().mockResolvedValue({ id: draftId, state: "queued" }),
    attempt: jest.fn(),
    answer: jest.fn(),
  };
  const listings = {
    findOne: jest.fn().mockResolvedValue({
      id: listingId,
      title: "Nursing fellowship",
      status: "active",
      verification_status: "verified",
    }),
  };
  const me = {
    createApplication: jest.fn().mockResolvedValue({ id: draftId }),
  };
  const bot = new ChatAutoApplyService(
    store as unknown as WhatsAppStore,
    launch as unknown as AutoApplyLaunchService,
    listings as unknown as OpportunitiesService,
    me as unknown as MeService,
  );
  return {
    store,
    launch,
    me,
    run: (text: string) => bot.reply(text, binding, channel),
  };
}

it("previews the canonical allowance before creating a draft and starts only the learner's confirmed attempt", async () => {
  const { store, launch, me, run } = fixture();
  expect((await run("AUTO APPLY 2"))?.text).toContain(
    "2 monthly Auto Apply runs",
  );
  expect(me.createApplication).not.toHaveBeenCalled();
  store.consumeAction.mockResolvedValueOnce({ action_target_id: listingId });
  expect((await run("CONFIRM AUTOAPPLY " + code))?.text).toContain("queued");
  expect(me.createApplication).toHaveBeenCalledWith(binding.auth_id, {
    opportunityId: listingId,
    status: "draft",
  });
  expect(launch.start).toHaveBeenCalledWith(binding.auth_id, draftId, {});
  await run("CONFIRM AUTOAPPLY " + code);
  expect(launch.start).toHaveBeenCalledTimes(1);
});

it("rechecks current eligibility and plan allowance after a learner confirms", async () => {
  const { store, launch, me, run } = fixture();
  for (const unavailable of [
    { available: false, applicantOnly: true },
    { available: true, profileRequired: true },
    { available: true, allowance: { used: 2, monthlyLimit: 2 } },
  ]) {
    store.consumeAction.mockResolvedValueOnce({ action_target_id: listingId });
    launch.opportunity.mockResolvedValueOnce(unavailable);
    await run("CONFIRM AUTOAPPLY " + code);
  }
  expect(me.createApplication).not.toHaveBeenCalled();
  expect(launch.start).not.toHaveBeenCalled();
});

it("keeps applicant answers tied to the displayed question version and the linked owner", async () => {
  const { store, launch, run } = fixture();
  launch.attempt.mockResolvedValue({
    id: draftId,
    state: "needs_input",
    question: "Which degree?",
    title: "Nursing",
    version: 7,
  });
  expect((await run("AUTO ANSWER " + draftId + " BSc"))?.text).toContain(
    "Which degree?",
  );
  expect(launch.answer).not.toHaveBeenCalled();
  const stored = store.requestAction.mock.calls[0];
  store.consumeAction.mockResolvedValue({
    action_target_id: draftId,
    action_text: stored[3],
  });
  await run("CONFIRM AUTOAPPLY " + code);
  expect(launch.answer).toHaveBeenCalledWith(binding.auth_id, draftId, {
    version: 7,
    answer: "BSc",
  });
  launch.attempt.mockResolvedValue({
    state: "submitted",
    receiptStatus: "self_reported",
  });
  expect((await run("AUTO STATUS " + draftId))?.text).toContain(
    "recorded by the applicant",
  );
});

it("uses the CV the learner saw in the confirmation and rejects an unknown CV", async () => {
  const { store, launch, run } = fixture();
  const cvId = "ca1a4b67-da23-4eb7-8398-2456e20ee0ca";
  expect((await run("AUTO APPLY 1 WITH CV " + cvId))?.text).toContain(
    "unavailable",
  );
  expect(store.requestAction).not.toHaveBeenCalled();
  launch.listCvs.mockResolvedValue([{ id: cvId, name: "My nursing CV" }]);
  expect((await run("AUTO APPLY 1 WITH CV " + cvId))?.text).toContain(
    "My nursing CV",
  );
  expect(launch.listCvs).toHaveBeenCalledWith(binding.auth_id);
  store.consumeAction.mockResolvedValue({
    action_target_id: listingId,
    action_text: store.requestAction.mock.calls[0][3],
  });
  await run("CONFIRM AUTOAPPLY " + code);
  expect(launch.start).toHaveBeenCalledWith(binding.auth_id, draftId, { cvId });
});
