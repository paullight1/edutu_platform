import type { ClerkClient } from "@clerk/backend";
import type { EventsService } from "../events/events.service";
import { WhatsAppEventsService } from "./whatsapp-events.service";
import type { Binding, WhatsAppStore } from "./whatsapp-store";

describe("WhatsApp events", () => {
  const id = "8395883c-2382-4a6d-af33-17f08c55b85a";
  const event = {
    id,
    slug: "career-clinic",
    title: "Career clinic",
    audience: "public",
    startsAt: new Date(Date.now() + 60_000),
  };
  const appUrl = "https://www.edutu.org";
  const binding: Binding = {
    binding_id: "binding",
    auth_id: "user_clerk",
    user_id: "uuid-user",
    thread_id: null,
    upload_id: null,
    cv_consent: false,
  };
  let events: { findAll: jest.Mock; findOnePublic: jest.Mock; join: jest.Mock };
  let store: { requestAction: jest.Mock; consumeAction: jest.Mock };
  let getUser: jest.Mock;
  let service: WhatsAppEventsService;

  beforeEach(() => {
    events = {
      findAll: jest.fn().mockResolvedValue([event]),
      findOnePublic: jest.fn().mockResolvedValue(event),
      join: jest.fn().mockResolvedValue({ event }),
    };
    store = {
      requestAction: jest.fn().mockResolvedValue("012345abcdef"),
      consumeAction: jest.fn(),
    };
    getUser = jest.fn().mockResolvedValue({
      primaryEmailAddressId: "email",
      emailAddresses: [
        {
          id: "email",
          emailAddress: "learner@example.com",
          verification: { status: "verified" },
        },
      ],
    });
    service = new WhatsAppEventsService(
      events as unknown as EventsService,
      store as unknown as WhatsAppStore,
      { users: { getUser } } as unknown as ClerkClient,
    );
  });

  it("lists upcoming public events before linking and requests linking for RSVP", async () => {
    const reply = await service.reply("EVENTS career", appUrl, null);
    expect(events.findAll).toHaveBeenCalledWith({
      limit: 4,
      search: "career",
      publicUpcoming: true,
    });
    expect(reply?.text).toContain(appUrl + "/events/career-clinic");
    expect((await service.reply("RSVP " + id, appUrl, null))?.text).toContain(
      "Reply LINK",
    );
    expect(store.requestAction).not.toHaveBeenCalled();
  });

  it("registers only after confirmation and uses a verified account email to reuse existing seats", async () => {
    const rsvp = await service.reply("RSVP " + id, appUrl, binding);
    expect(rsvp?.text).toContain("CONFIRM RSVP 012345abcdef");
    expect(events.join).not.toHaveBeenCalled();
    expect(store.requestAction).toHaveBeenCalledWith("binding", "event", id);

    store.consumeAction
      .mockResolvedValueOnce({ action_target_id: id })
      .mockResolvedValueOnce(null);
    const confirmation = "CONFIRM RSVP 012345abcdef";
    expect(
      (await service.reply(confirmation, appUrl, binding))?.text,
    ).toContain("You're registered");
    await service.reply(confirmation, appUrl, binding);
    expect(events.join).toHaveBeenCalledTimes(1);
    expect(events.join).toHaveBeenCalledWith(
      id,
      expect.objectContaining({
        userId: "uuid-user",
        email: "learner@example.com",
        source: "whatsapp",
      }),
      { publicUpcoming: true },
    );
  });
});
