import { ForbiddenException } from "@nestjs/common";
import type { FormsService } from "../communities/forms.service";
import type { GroupsService } from "../communities/groups.service";
import type { MessagesService } from "../communities/messages.service";
import { WhatsAppCommunityService } from "./whatsapp-community.service";
import type { Binding, WhatsAppStore } from "./whatsapp-store";

describe("WhatsApp community commands", () => {
  const id = "8395883c-2382-4a6d-af33-17f08c55b85a";
  const app = "https://www.edutu.org";
  const group = { id, name: "Scholarship club" };
  const binding: Binding = {
    binding_id: "binding",
    auth_id: "user_clerk",
    user_id: "db-user",
    thread_id: null,
    upload_id: null,
    cv_consent: false,
  };
  let groups: { get: jest.Mock; join: jest.Mock };
  let forms: { getForm: jest.Mock; validateAnswers: jest.Mock };
  let messages: { send: jest.Mock; list: jest.Mock };
  let store: { requestAction: jest.Mock; consumeAction: jest.Mock };
  let service: WhatsAppCommunityService;
  beforeEach(() => {
    groups = {
      get: jest
        .fn()
        .mockResolvedValue({ group, membership: { status: "active" } }),
      join: jest.fn().mockResolvedValue({ status: "pending" }),
    };
    forms = {
      getForm: jest.fn().mockResolvedValue({ questions: [] }),
      validateAnswers: jest.fn(),
    };
    messages = { send: jest.fn(), list: jest.fn() };
    store = {
      requestAction: jest.fn().mockResolvedValue("012345abcdef"),
      consumeAction: jest.fn(),
    };
    service = new WhatsAppCommunityService(
      groups as unknown as GroupsService,
      forms as unknown as FormsService,
      messages as unknown as MessagesService,
      store as unknown as WhatsAppStore,
    );
  });

  it("confirms the exact stored post and never publishes on a replay", async () => {
    const draft = await service.reply(
      "POST " + id + " Hello everyone",
      app,
      binding,
    );
    expect(draft?.text).toContain("CONFIRM POST 012345abcdef");
    expect(store.requestAction).toHaveBeenCalledWith(
      "binding",
      "post",
      id,
      "Hello everyone",
    );
    expect(messages.send).not.toHaveBeenCalled();
    store.consumeAction
      .mockResolvedValueOnce({
        action_target_id: id,
        action_text: "Hello everyone",
      })
      .mockResolvedValueOnce(null);
    await service.reply("CONFIRM POST 012345abcdef", app, binding);
    await service.reply("CONFIRM POST 012345abcdef", app, binding);
    expect(messages.send).toHaveBeenCalledTimes(1);
    expect(messages.send).toHaveBeenCalledWith("user_clerk", id, {
      kind: "text",
      body: "Hello everyone",
    });
  });

  it("checks for join questions before confirmation and again before sending a request", async () => {
    groups.get.mockResolvedValue({ group, membership: null });
    const start = await service.reply("JOIN GROUP " + id, app, binding);
    expect(start?.text).toContain("CONFIRM JOIN 012345abcdef");
    expect(groups.join).not.toHaveBeenCalled();
    store.consumeAction.mockResolvedValueOnce({ action_target_id: id });
    forms.getForm.mockResolvedValueOnce({ questions: [{ id: "why" }] });
    expect(
      (await service.reply("CONFIRM JOIN 012345abcdef", app, binding))?.text,
    ).toContain("answer this group's questions");
    expect(groups.join).not.toHaveBeenCalled();
    store.consumeAction.mockResolvedValueOnce({ action_target_id: id });
    expect(
      (await service.reply("CONFIRM JOIN 012345abcdef", app, binding))?.text,
    ).toContain("sent for review");
    expect(forms.validateAnswers).toHaveBeenCalledWith("user_clerk", id, []);
    expect(groups.join).toHaveBeenCalledWith("user_clerk", id, []);
  });

  it("uses the community reader's ownership and visibility checks", async () => {
    messages.list.mockRejectedValueOnce(new ForbiddenException("Join to read"));
    const result = await service.reply("POSTS " + id, app, binding);
    expect(messages.list).toHaveBeenCalledWith("user_clerk", id, { limit: 5 });
    expect(result?.text).toContain("Join to read");
  });
});
