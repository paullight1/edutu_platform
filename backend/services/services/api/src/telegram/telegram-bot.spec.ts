import { ChatSendRejected } from "../messaging/messaging-channel";
import { decodeTelegramUpdate, TelegramBot } from "./telegram-bot";

const now = 1_800_000_000_000;
const user = 5_123_456_789;
const message = {
  date: now / 1000,
  from: { id: user, is_bot: false },
  chat: { id: user, type: "private" },
  text: "/start",
};
const update = (fields: object) => ({
  update_id: 42,
  message: { ...message, ...fields },
});
const response = (result: unknown) => Response.json({ ok: true, result });

describe("Telegram private chat transport", () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ["/start", "HELP"],
    ["/start link", "LINK"],
    ["/start matches", "MATCHES"],
    ["/start link_" + "a".repeat(24), "LINK " + "a".repeat(24)],
    ["/stop", "STOP"],
    ["/settings", "SETTINGS"],
    ["save the second one", "save the second one"],
  ])("normalizes %s for the shared inbox", (text, expected) => {
    expect(decodeTelegramUpdate(update({ text }), now)).toEqual({
      id: "42",
      sender: String(user),
      at: now,
      text: expected,
    });
  });

  it.each([
    { chat: { id: -123, type: "group" } },
    { chat: { id: user, type: "channel" } },
    { from: { id: user + 1, is_bot: false } },
    { from: { id: user, is_bot: true } },
    { business_connection_id: "other" },
    { forward_origin: { type: "user" } },
    { date: now / 1000 - 86401 },
    { date: now / 1000 + 301 },
  ])("ignores updates outside a current human's private chat", (fields) => {
    expect(decodeTelegramUpdate(update(fields), now)).toBeNull();
  });

  it("uses document and voice file IDs supplied by the provider", () => {
    expect(
      decodeTelegramUpdate(
        update({
          text: undefined,
          document: {
            file_id: "file_1",
            file_name: "CV.pdf",
            mime_type: "application/pdf",
          },
        }),
        now,
      )?.document,
    ).toEqual({
      id: "file_1",
      filename: "CV.pdf",
      mime_type: "application/pdf",
    });
    expect(
      decodeTelegramUpdate(
        update({ text: undefined, voice: { file_id: "note_1" } }),
        now,
      )?.audio,
    ).toEqual({ id: "note_1", mime_type: "audio/ogg" });
  });

  it("sends plain text and renders a PDF as one document message with a caption", async () => {
    const bot = new TelegramBot("123:test");
    const fetch = jest
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        response({ message_id: 7, chat: { id: user } }),
      );
    expect(await bot.send(String(user), "Hello")).toBe(user + "/7");
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toMatchObject({
      chat_id: String(user),
      text: "Hello",
    });
    const sendPdf = await bot.preparePdf(Buffer.from("%PDF-1.4"), "my-cv.pdf");
    await sendPdf(String(user), "Review your CV");
    const form = fetch.mock.calls[1][1]?.body as FormData;
    expect(form.get("chat_id")).toBe(String(user));
    expect((form.get("document") as File).name).toBe("my-cv.pdf");
    expect(form.get("caption")).toBe("Review your CV");
  });

  it("honors the provider retry interval on a rejected send", async () => {
    jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        Response.json(
          { ok: false, error_code: 429, parameters: { retry_after: 45 } },
          { status: 429 },
        ),
      );
    await expect(
      new TelegramBot("123:test").send("55", "Hello"),
    ).rejects.toMatchObject<Partial<ChatSendRejected>>({
      status: 429,
      retryAfter: 45,
    });
  });

  it("only downloads bounded files from Telegram", async () => {
    const bot = new TelegramBot("123:test");
    const fetch = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        response({ file_path: "documents/file_1.pdf", file_size: 3 }),
      )
      .mockResolvedValueOnce(new Response("PDF"))
      .mockResolvedValueOnce(
        response({ file_path: "../outside/file.pdf", file_size: 3 }),
      )
      .mockResolvedValueOnce(
        response({
          file_path: "documents/file_1.pdf",
          file_size: 11 * 1024 * 1024,
        }),
      );
    const doc = {
      id: "file_1",
      filename: "CV.pdf",
      mime_type: "application/pdf",
    };
    expect((await bot.download(doc)).toString()).toBe("PDF");
    expect(fetch.mock.calls[1][0]).toBe(
      "https://api.telegram.org/file/bot123:test/documents/file_1.pdf",
    );
    await expect(bot.download(doc)).rejects.toThrow();
    await expect(bot.download(doc)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
