import { ForbiddenException } from "@nestjs/common";
import type { CreatorService } from "../creator/creator.service";
import type { MarketplaceCatalogService } from "../creator/marketplace-catalog.service";
import { WhatsAppMarketplaceService } from "./whatsapp-marketplace.service";
import type { Binding, WhatsAppStore } from "./whatsapp-store";

describe("WhatsApp marketplace", () => {
  const id = "8395883c-2382-4a6d-af33-17f08c55b85a";
  const binding: Binding = {
    binding_id: "binding",
    user_id: "learner",
    auth_id: "user_clerk",
    thread_id: null,
    upload_id: null,
    cv_consent: false,
  };
  const item = {
    id,
    title: "CV clinic",
    price: 120,
    previewUrl: "https://example.org/protected",
  };
  let marketplace: { listPublic: jest.Mock; getPublic: jest.Mock };
  let creators: { enrollInListing: jest.Mock; createListing: jest.Mock };
  let store: { requestAction: jest.Mock; consumeAction: jest.Mock };
  let service: WhatsAppMarketplaceService;

  beforeEach(() => {
    marketplace = {
      listPublic: jest.fn().mockResolvedValue({ items: [item] }),
      getPublic: jest.fn().mockResolvedValue(item),
    };
    creators = {
      enrollInListing: jest
        .fn()
        .mockResolvedValue({ accessUrl: item.previewUrl }),
      createListing: jest.fn(),
    };
    store = {
      requestAction: jest.fn().mockResolvedValue("012345abcdef"),
      consumeAction: jest.fn(),
    };
    service = new WhatsAppMarketplaceService(
      marketplace as unknown as MarketplaceCatalogService,
      creators as unknown as CreatorService,
      store as unknown as WhatsAppStore,
    );
  });

  it("allows free Telegram enrollments and keeps paid sales outside the bot", async () => {
    expect(
      (await service.reply("ENROLL " + id, binding, "telegram"))?.text,
    ).toContain("Paid enrollment is unavailable");
    expect(store.requestAction).not.toHaveBeenCalled();
    marketplace.getPublic.mockResolvedValue({ ...item, price: 0 });
    expect(
      (await service.reply("ENROLL " + id, binding, "telegram"))?.text,
    ).toContain("CONFIRM ENROLL");
    store.consumeAction.mockResolvedValueOnce({
      action_target_id: id,
      action_text: "120",
    });
    await service.reply("CONFIRM ENROLL 012345abcdef", binding, "telegram");
    expect(creators.enrollInListing).not.toHaveBeenCalled();
    store.consumeAction.mockResolvedValueOnce({
      action_target_id: id,
      action_text: "0",
    });
    await service.reply("CONFIRM ENROLL 012345abcdef", binding, "telegram");
    expect(creators.enrollInListing).toHaveBeenCalledWith(
      binding.user_id,
      id,
      0,
    );
  });

  it("browses the public catalog without exposing learner access links", async () => {
    const search = await service.reply("MARKETPLACE CV", null);
    expect(search?.text).toContain("CV clinic");
    expect(marketplace.listPublic).toHaveBeenCalledWith({ q: "CV", limit: 5 });
    expect((await service.reply("LISTING " + id, null))?.text).not.toContain(
      item.previewUrl,
    );
    expect((await service.reply("ENROLL " + id, null))?.text).toContain(
      "Reply LINK",
    );
    expect(store.requestAction).not.toHaveBeenCalled();
  });

  it("passes the confirmed price into the existing enrollment transaction", async () => {
    expect((await service.reply("ENROLL " + id, binding))?.text).toContain(
      "120 credits",
    );
    expect(store.requestAction).toHaveBeenCalledWith(
      "binding",
      "enroll",
      id,
      "120",
    );
    expect(creators.enrollInListing).not.toHaveBeenCalled();
    store.consumeAction
      .mockResolvedValueOnce({ action_target_id: id, action_text: "120" })
      .mockResolvedValueOnce(null);
    const confirmation = "CONFIRM ENROLL 012345abcdef";
    expect((await service.reply(confirmation, binding))?.text).toContain(
      item.previewUrl,
    );
    await service.reply(confirmation, binding);
    expect(creators.enrollInListing).toHaveBeenCalledTimes(1);
    expect(creators.enrollInListing).toHaveBeenCalledWith("learner", id, 120);
  });

  it("validates drafts, requires confirmation and preserves the creator role gate", async () => {
    await service.reply(
      "CREATOR LIST CV Clinic | Career | 120 | | Details",
      binding,
    );
    expect(store.requestAction).not.toHaveBeenCalled();
    expect(
      (
        await service.reply(
          "CREATOR LIST CV Clinic | Career | 0 | | Details | more",
          binding,
        )
      )?.text,
    ).toContain("CONFIRM LISTING");
    expect(creators.createListing).not.toHaveBeenCalled();
    store.consumeAction.mockResolvedValueOnce({
      action_target_id: binding.user_id,
      action_text: store.requestAction.mock.calls[0][3],
    });
    creators.createListing.mockRejectedValueOnce(
      new ForbiddenException("Only approved creators can list items."),
    );
    const reply = await service.reply("CONFIRM LISTING 012345abcdef", binding);
    expect(reply?.text).toContain("Only approved creators");
    expect(creators.createListing).toHaveBeenCalledWith(
      "learner",
      expect.objectContaining({ description: "Details | more" }),
    );
  });
});
