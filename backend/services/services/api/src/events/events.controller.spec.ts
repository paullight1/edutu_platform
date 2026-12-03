import { ROUTE_ARGS_METADATA } from "@nestjs/common/constants";
import { EventsController } from "./events.controller";
import type { EventsService } from "./events.service";

jest.mock("../db", () => ({ db: {} }));

describe("public Events", () => {
  const event = {
    id: "event",
    status: "published",
    metadata: { private: true },
    createdBy: "admin",
  };
  const service = {
    findAll: jest.fn().mockResolvedValue([event]),
    findOnePublic: jest.fn().mockResolvedValue(event),
    join: jest
      .fn()
      .mockResolvedValue({
        success: true,
        ctaUrl: "https://example.test",
        registration: { email: "private@example.test" },
        event,
      }),
  };
  const controller = new EventsController(service as unknown as EventsService);

  it("does not bind public status filters and strips internal fields", async () => {
    const args: Record<string, { data: string }> = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      EventsController,
      "findAll",
    );
    expect(Object.values(args).map((arg) => arg.data)).not.toContain("status");
    const [row] = await controller.findAll("12", "0", "clinic");
    expect(service.findAll).toHaveBeenCalledWith({
      limit: "12",
      offset: "0",
      search: "clinic",
      status: "published",
    });
    expect(row).toMatchObject({ id: "event", status: "published" });
    expect(row).not.toHaveProperty("metadata");
    expect(row).not.toHaveProperty("createdBy");
    expect(await controller.findOne("clinic")).not.toHaveProperty("metadata");
  });

  it("does not trust a public user ID or return a registration record", async () => {
    await expect(
      controller.join("clinic", {
        email: "learner@example.test",
        userId: "someone-else",
        source: "mobile",
        metadata: {},
      }),
    ).resolves.toEqual({ success: true, ctaUrl: "https://example.test" });
    expect(service.join.mock.calls[0][1].userId).toBeUndefined();
  });

  it("omits detail fields from the compact directory response", async () => {
    service.findAll.mockResolvedValueOnce([
      { ...event, summary: "x".repeat(400), description: "Long details" },
    ]);
    const [row] = await controller.findAll("12", "0", undefined, "summary");
    expect(row.summary).toHaveLength(280);
    expect(row).not.toHaveProperty("description");
    expect(row).not.toHaveProperty("metadata");
  });
});
