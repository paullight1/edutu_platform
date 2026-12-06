import type { BillingService } from "../billing/billing.service";
import type { NotificationsService } from "../notifications/notifications.service";
import type { OpportunitiesService } from "../opportunities/opportunities.service";
import type { ProfileService } from "../profile/profile.service";
import { WhatsAppAccountService } from "./whatsapp-account.service";
import type { Binding } from "./whatsapp-store";

describe("WhatsApp account commands", () => {
  const app = "https://www.edutu.org";
  const binding: Binding = {
    user_id: "db-user",
    auth_id: "user_clerk",
    binding_id: "binding",
    thread_id: null,
    upload_id: null,
    cv_consent: false,
  };
  let profile: { updateProfile: jest.Mock; getProfile: jest.Mock };
  let opportunities: {
    getUserOpportunityPreferences: jest.Mock;
    updateUserOpportunityPreferences: jest.Mock;
  };
  let notifications: { getPreferences: jest.Mock; savePreferences: jest.Mock };
  let billing: { getStatus: jest.Mock };
  let service: WhatsAppAccountService;

  beforeEach(() => {
    profile = { updateProfile: jest.fn(), getProfile: jest.fn() };
    opportunities = {
      getUserOpportunityPreferences: jest.fn(),
      updateUserOpportunityPreferences: jest.fn(),
    };
    notifications = { getPreferences: jest.fn(), savePreferences: jest.fn() };
    billing = {
      getStatus: jest
        .fn()
        .mockResolvedValue({
          planTier: "pro",
          credits: 42,
          transactions: [{ providerReference: "private-reference" }],
        }),
    };
    service = new WhatsAppAccountService(
      profile as unknown as ProfileService,
      opportunities as unknown as OpportunitiesService,
      notifications as unknown as NotificationsService,
      billing as unknown as BillingService,
    );
  });

  it("patches only supported profile fields for the authenticated owner", async () => {
    await service.reply("PROFILE SET EMAIL someone@example.com", app, binding);
    expect(profile.updateProfile).not.toHaveBeenCalled();
    await service.reply("PROFILE SET MAJOR Nursing", app, binding);
    expect(profile.updateProfile).toHaveBeenCalledWith(
      { id: "db-user", authId: "user_clerk" },
      { major: "Nursing" },
    );
    await service.reply(
      "PROFILE SET INTERESTS Nursing, public health",
      app,
      binding,
    );
    expect(profile.updateProfile).toHaveBeenCalledWith(
      { id: "db-user", authId: "user_clerk" },
      { interests: ["Nursing", "public health"] },
    );
  });

  it("patches only the requested feed or notification setting", async () => {
    await service.reply("PREFER REGIONS West Africa | Canada", app, binding);
    expect(opportunities.updateUserOpportunityPreferences).toHaveBeenCalledWith(
      "db-user",
      { preferredRegions: ["West Africa", "Canada"] },
    );
    await service.reply("PREFER REGIONS CLEAR", app, binding);
    expect(
      opportunities.updateUserOpportunityPreferences,
    ).toHaveBeenLastCalledWith("db-user", { preferredRegions: [] });
    await service.reply("PREFER REGIONS West Africa || Canada", app, binding);
    expect(
      opportunities.updateUserOpportunityPreferences,
    ).toHaveBeenCalledTimes(2);
    await service.reply("NOTIFICATIONS DEADLINES OFF", app, binding);
    expect(notifications.savePreferences).toHaveBeenCalledWith("db-user", {
      deadlineReminders: false,
    });
  });

  it("shows canonical credits without transaction details and uses Edutu's checkout routes", async () => {
    const reply = await service.reply("WALLET", app, binding);
    expect(billing.getStatus).toHaveBeenCalledWith("user_clerk");
    expect(reply?.text).toContain("Available credits: 42");
    expect(reply?.text).toContain(app + "/app/wallet");
    expect(reply?.text).not.toContain("private-reference");
    expect((await service.reply("UPGRADE", app, binding))?.text).toContain(
      app + "/upgrade",
    );
  });

  it("shows existing Telegram entitlements without a digital checkout link", async () => {
    const wallet = await service.reply("WALLET", app, binding, "telegram");
    expect(wallet?.text).toContain("credits");
    expect(wallet?.text).not.toContain("/app/wallet");
    expect(
      (await service.reply("UPGRADE", app, binding, "telegram"))?.text,
    ).toContain("unavailable");
  });
});
