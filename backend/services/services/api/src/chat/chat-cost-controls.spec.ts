import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { aiFetch } from "../ai/adapters/ai-http";
import { pool } from "../db";
import { ChatService } from "./chat.service";
import { withFreeChatQuota } from "./free-chat-quota";

jest.mock("../db", () => ({ db: {}, pool: { query: jest.fn() } }));

let database: PGlite;
const originalEnv = { ...process.env };
beforeAll(async () => {
  database = new PGlite();
  await database.exec(
    await readFile(
      "supabase/migrations/20261203120000_coach_turn_limits.sql",
      "utf8",
    ),
  );
  (pool.query as unknown as jest.Mock).mockImplementation(
    (query: string, args: unknown[]) => database.query(query, args),
  );
});
afterEach(() => {
  process.env = { ...originalEnv };
  jest.restoreAllMocks();
});
afterAll(async () => {
  await database.close();
});

it("reserves the last daily allowance across simultaneous sends and settles actual usage", async () => {
  process.env.FREE_CHAT_DAILY_TOKENS = "512";
  process.env.FREE_CHAT_TURN_TOKENS = "512";
  let started!: () => void;
  let release!: () => void;
  const inProvider = new Promise<void>((resolve) => {
    started = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
    started();
    await gate;
    return Response.json({ usage: { total_tokens: 57 } });
  });
  const call = () =>
    aiFetch("https://example.invalid", {
      body: JSON.stringify({ max_tokens: 64 }),
      method: "POST",
    });
  const running = withFreeChatQuota("boundary", call);
  await inProvider;
  await expect(withFreeChatQuota("boundary", call)).rejects.toMatchObject({
    status: 429,
  });
  release();
  await running;
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(
    (
      await database.query(
        "select tokens::int from coach_daily_tokens where user_id='boundary'",
      )
    ).rows,
  ).toEqual([{ tokens: 57 }]);
});

it("allows a shorter final turn after part of the daily budget is spent", async () => {
  process.env.FREE_CHAT_DAILY_TOKENS = "450";
  process.env.FREE_CHAT_TURN_TOKENS = "400";
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () =>
      Response.json({ usage: { total_tokens: 180 } }),
    );
  const call = () =>
    withFreeChatQuota("partial", () =>
      aiFetch("https://example.invalid", {
        method: "POST",
        body: JSON.stringify({ max_tokens: 32 }),
      }),
    );
  await call();
  await call();
  await expect(call()).rejects.toMatchObject({ status: 429 });
  expect(fetch).toHaveBeenCalledTimes(2);
});

it("rejects a long prompt before dispatch and retains a dispatched attempt without usage", async () => {
  process.env.FREE_CHAT_DAILY_TOKENS = "2000";
  process.env.FREE_CHAT_TURN_TOKENS = "1000";
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("lost connection"));
  const call = (message: string) =>
    withFreeChatQuota("long", () =>
      aiFetch("https://example.invalid", {
        method: "POST",
        body: JSON.stringify({ message, max_tokens: 64 }),
      }),
    );
  await expect(
    call("Earlier conversation. ".repeat(100)),
  ).rejects.toMatchObject({ status: 429 });
  expect(fetch).not.toHaveBeenCalled();
  await expect(call("Hello")).rejects.toThrow("lost connection");
  expect(fetch).toHaveBeenCalledTimes(1);
  const { rows } = await database.query<{ tokens: number }>(
    "select tokens::int from coach_daily_tokens where user_id='long'",
  );
  expect(rows[0].tokens).toBeGreaterThan(64);
});

it("recovers a saved answer after disconnect with one generation and one charge", async () => {
  const meter = jest.fn().mockResolvedValue({ remaining: 4 });
  const refund = jest.fn();
  const service = new ChatService(
    {} as never,
    {} as never,
    {} as never,
    undefined,
    undefined,
    { meter, refund } as never,
  );
  let saved: Array<{
    id: string;
    thread_id: string;
    role: string;
    content: string;
  }> = [];
  const lookup = {
    select: () => lookup,
    eq: () => lookup,
    in: (_column: string, ids: string[]) =>
      Promise.resolve({ data: saved.filter((row) => ids.includes(row.id)) }),
  };
  const internals = service as unknown as {
    requireSupabase(): unknown;
    generateTurn(
      owner: string,
      body: unknown,
      options: {
        messageIds: { user_message_id: string; assistant_message_id: string };
      },
    ): Promise<unknown>;
  };
  jest
    .spyOn(internals, "requireSupabase")
    .mockReturnValue({ from: () => lookup });
  let entered!: () => void;
  let release!: () => void;
  const generating = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const generate = jest
    .spyOn(internals, "generateTurn")
    .mockImplementation(async (_owner, _body, { messageIds }) => {
      entered();
      await gate;
      saved = [
        {
          id: messageIds.user_message_id,
          thread_id: "t",
          role: "user",
          content: "Hello",
        },
        {
          id: messageIds.assistant_message_id,
          thread_id: "t",
          role: "assistant",
          content: "Hi",
        },
      ];
      return {
        threadId: "t",
        userMessage: saved[0],
        assistantMessage: saved[1],
        usage: {},
      };
    });
  const body = { clientMessageId: randomUUID(), message: "Hello" };
  const controller = new AbortController();
  const original = service.httpTurn(
    "owner",
    body,
    { signal: controller.signal },
    jest.fn(),
  );
  await generating;
  await expect(
    service.httpTurn("owner", body, {}, jest.fn()),
  ).rejects.toMatchObject({ response: { code: "turn_processing" } });
  release();
  const reply = await original;
  controller.abort(); // Server committed both messages. The client lost the response.
  await expect(service.httpTurn("owner", body, {}, jest.fn())).resolves.toEqual(
    reply,
  );
  await expect(
    service.httpTurn("owner", { ...body, message: "Different" }, {}, jest.fn()),
  ).rejects.toMatchObject({ response: { code: "turn_conflict" } });
  expect(meter).toHaveBeenCalledTimes(1);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(refund).not.toHaveBeenCalled();
});
