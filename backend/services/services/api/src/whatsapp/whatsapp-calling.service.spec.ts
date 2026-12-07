import type { MeService } from "../me/me.service";
import { HttpException } from "@nestjs/common";
import type { MonetizationService } from "../monetization/monetization.service";
import type { WebPaidToolsGuard } from "../monetization/web-paid-tools.guard";
import type { RealtimeVoiceService } from "../voice/realtime-voice.service";
import { WhatsAppCallingService } from "./whatsapp-calling.service";
import type { WhatsAppConfig } from "./whatsapp-config";
import { decodeCallSignals, MetaWhatsApp } from "./whatsapp-meta";
import type { Binding, WhatsAppStore } from "./whatsapp-store";

const proof = "0123456789ab";
const transport = new MetaWhatsApp("v99.0", "123", "test-token");
const channel = {
  key: "123",
  provider: "whatsapp" as const,
  appUrl: "https://www.edutu.org",
  transport,
};
const binding = {
  binding_id: "a1d16c8c-4083-4e1c-a3cd-74e5184062f1",
  user_id: "owner",
} as Binding;
const environment = process.env;
beforeEach(() => {
  process.env = {
    ...environment,
    WHATSAPP_CALLING_ENABLED: "true",
    OPENAI_API_KEY: "test",
    WHATSAPP_CALL_BIND_IP: "127.0.0.1",
  };
});
afterEach(() => {
  process.env = environment;
  jest.restoreAllMocks();
});

it("requires a supported channel, an entitled account and a typed, bound call proof before contacting Meta", async () => {
  const store = {
    requestAction: jest.fn().mockResolvedValue(proof),
    consumeAction: jest.fn(),
  };
  const billing = {
    authorizeVoicePremium: jest.fn(),
    getActionPolicy: jest.fn(),
  };
  const permissions = jest.spyOn(transport, "callPermission");
  const service = new WhatsAppCallingService(
    store as unknown as WhatsAppStore,
    {} as WhatsAppConfig,
    { assertAccess: jest.fn() } as unknown as WebPaidToolsGuard,
    billing as unknown as MonetizationService,
    {} as RealtimeVoiceService,
    {} as MeService,
  );
  const run = (text: string, platform = channel) =>
    service.reply(
      platform,
      { id: "1", at: Date.now(), sender: "234555555555", text },
      binding,
    );
  expect(
    (
      await run("CALL ME", {
        ...channel,
        provider: "telegram",
      } as unknown as typeof channel)
    )?.text,
  ).toContain("unavailable");
  billing.authorizeVoicePremium.mockRejectedValueOnce(
    new HttpException("Voice requires a paid plan", 403),
  );
  await expect(run("CALL ME")).rejects.toMatchObject({ status: 403 });
  expect(store.requestAction).not.toHaveBeenCalled();
  expect((await run("CALL ME"))?.text).toContain("one voice minute");
  store.consumeAction.mockResolvedValueOnce({
    action_target_id: "other binding",
  });
  expect((await run("CONFIRM CALL " + proof))?.text).toContain("expired");
  store.consumeAction.mockResolvedValueOnce({
    action_target_id: binding.binding_id,
  });
  billing.getActionPolicy.mockResolvedValueOnce({ voiceMinutesRemaining: 0 });
  expect((await run("CONFIRM CALL " + proof))?.text).toContain(
    "no voice minutes",
  );
  expect(permissions).not.toHaveBeenCalled();
});

it("checks Meta's current action restrictions and sends calls to the confirmed recipient", async () => {
  const fetch = jest.spyOn(globalThis, "fetch");
  const response = (data: object) =>
    Promise.resolve(new Response(JSON.stringify(data)));
  fetch.mockImplementationOnce(() =>
    response({
      permission: { status: "temporary" },
      actions: [{ action_name: "start_call", can_perform_action: false }],
    }),
  );
  expect(await transport.callPermission("NG.Learner")).toEqual({
    call: false,
    request: false,
  });
  expect(fetch.mock.calls[0][0]).toBe(
    "https://graph.facebook.com/v99.0/123/call_permissions?recipient=NG.Learner",
  );
  fetch.mockImplementationOnce(() =>
    response({ messages: [{ id: "permission-id" }] }),
  );
  await transport.requestCallPermission("NG.Learner");
  expect(JSON.parse(String(fetch.mock.calls[1][1]?.body))).toMatchObject({
    recipient: "NG.Learner",
    interactive: { type: "call_permission_request" },
  });
  fetch.mockImplementationOnce(() =>
    response({ calls: [{ id: "wacid.out" }] }),
  );
  expect(
    await transport.dial("234555555555", "offer", binding.binding_id),
  ).toBe("wacid.out");
  expect(JSON.parse(String(fetch.mock.calls[2][1]?.body))).toMatchObject({
    action: "connect",
    to: "234555555555",
    session: { sdp_type: "offer", sdp: "offer" },
    biz_opaque_callback_data: binding.binding_id,
  });
  fetch.mockImplementationOnce(() => response({ success: true }));
  await transport.hangup("wacid.out");
  expect(JSON.parse(String(fetch.mock.calls[3][1]?.body))).toMatchObject({
    action: "terminate",
    call_id: "wacid.out",
  });
});

it("extracts only signed-account outbound signaling for the configured phone number", () => {
  const value = {
    metadata: { phone_number_id: "123" },
    calls: [
      {
        id: "one",
        event: "connect",
        direction: "BUSINESS_INITIATED",
        session: { sdp_type: "answer", sdp: "answer" },
      },
      {
        id: "two",
        event: "connect",
        direction: "USER_INITIATED",
        session: { sdp_type: "offer", sdp: "other" },
      },
    ],
    statuses: [{ id: "one", status: "ACCEPTED" }],
  };
  const body = {
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "calls", value }] }],
  };
  expect(decodeCallSignals(body, "456")).toEqual([]);
  expect(decodeCallSignals(body, "123")).toEqual([
    { id: "one", answer: "answer", ended: false, localId: undefined },
    { id: "one", accepted: true, ended: false },
  ]);
});
