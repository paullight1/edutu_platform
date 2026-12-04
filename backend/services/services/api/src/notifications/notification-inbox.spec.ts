import { BadRequestException } from "@nestjs/common";

import { NotificationsService } from "./notifications.service";

jest.mock("../db", () => ({ db: { select: jest.fn() } }));

const service: NotificationsService = Object.create(
  NotificationsService.prototype,
);
const owner = "10000000-0000-4000-8000-000000000000";
const timestamp = "2026-01-01T12:00:00.123456";
const rows = Array.from({ length: 21 }, (_, index) => ({
  id: `20000000-0000-4000-8000-${String(30 - index).padStart(12, "0")}`,
  title: "Inbox item",
  cursorTime: timestamp,
}));

function providePage(result: typeof rows) {
  const limit = jest.fn().mockResolvedValue(result);
  const {
    db: { select },
  } = jest.requireMock<{ db: { select: jest.Mock } }>("../db");
  select.mockReturnValueOnce({
    from: () => ({ where: () => ({ orderBy: () => ({ limit }) }) }),
  });
  select.mockReturnValueOnce({
    from: () => ({ where: () => Promise.resolve([{ count: 37 }]) }),
  });
  return limit;
}

it("uses the last visible item for the next cursor and returns the full unread count", async () => {
  const limit = providePage(rows);
  const first = await service.inboxPage(owner, "unread");
  expect(limit).toHaveBeenCalledWith(21);
  expect(first.items).toHaveLength(20);
  expect(first.unreadCount).toBe(37);
  expect(first.nextCursor).toBe(`${timestamp}~${rows[19].id}`);
  expect(first.items[0]).not.toHaveProperty("cursorTime");
  providePage(rows.slice(20));
  const last = await service.inboxPage(owner, "unread", first.nextCursor!);
  expect(last.items.map((item) => item.id)).toEqual([rows[20].id]);
  expect(last.nextCursor).toBeNull();
});

it("rejects unsupported filters and malformed timestamps before querying", async () => {
  await expect(service.inboxPage(owner, "archived")).rejects.toThrow(
    BadRequestException,
  );
  for (const cursor of ["bad", `2026-02-31T12:00:00.123456~${owner}`]) {
    await expect(service.inboxPage(owner, "all", cursor)).rejects.toThrow(
      BadRequestException,
    );
  }
});
