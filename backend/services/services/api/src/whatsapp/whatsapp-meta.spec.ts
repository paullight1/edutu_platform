import { createHmac } from "node:crypto";
import {
  decodeDeliveryStatuses,
  decodeMessages,
  MetaWhatsApp,
  validSignature,
} from "./whatsapp-meta";

describe("Meta WhatsApp events", () => {
  const payload = {
    object: "whatsapp_business_account",
    entry: [
      {
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "123" },
              statuses: [
                {
                  id: "wamid.reply",
                  status: "delivered",
                  timestamp: "1794236890",
                  recipient_id: "private-number",
                },
                {
                  id: "unrecognized",
                  status: "unknown",
                  timestamp: "1794236890",
                },
              ],
              messages: [
                {
                  id: "wamid.1",
                  from: "2348012345678",
                  timestamp: "1794236888",
                  type: "text",
                  text: { body: "Find a scholarship" },
                },
                {
                  id: "wamid.audio",
                  from: "2348012345678",
                  timestamp: "1794236888",
                  type: "audio",
                  audio: {
                    id: "789",
                    mime_type: "audio/ogg; codecs=opus",
                    voice: true,
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };

  it("authenticates the exact request bytes", () => {
    const body = Buffer.from(JSON.stringify(payload));
    const signature =
      "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
    expect(validSignature(body, signature, "secret")).toBe(true);
    expect(
      validSignature(
        Buffer.concat([body, Buffer.from(" ")]),
        signature,
        "secret",
      ),
    ).toBe(false);
    expect(validSignature(body, "sha256=bad", "secret")).toBe(false);
  });

  it("accepts username-only senders and uses their opaque ID for replies", async () => {
    const value = payload.entry[0].changes[0].value;
    const usernameOnly = {
      ...payload,
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                ...value,
                messages: [
                  {
                    id: "wamid.username",
                    from_user_id: "NG.User123",
                    timestamp: "1794236888",
                    type: "text",
                    text: { body: "HELP" },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    expect(decodeMessages(usernameOnly, "123")).toEqual([
      expect.objectContaining({ sender: "NG.User123", text: "HELP" }),
    ]);
    const usernameMessage = usernameOnly.entry[0].changes[0].value.messages[0];
    Object.assign(usernameMessage, { from: "2348012345678" });
    expect(decodeMessages(usernameOnly, "123")).toEqual([
      expect.objectContaining({
        sender: "NG.User123",
        legacySender: "2348012345678",
      }),
    ]);
    const request = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ messages: [{ id: "wamid.reply" }] })),
      );
    try {
      await new MetaWhatsApp("v25.0", "123", "test-token").send(
        "NG.User123",
        "Welcome",
      );
      const body = JSON.parse(String(request.mock.calls[0][1]?.body));
      expect(body.recipient).toBe("NG.User123");
      expect(body).not.toHaveProperty("to");
    } finally {
      request.mockRestore();
    }
  });

  it("keeps only delivery phases for the selected business number", () => {
    expect(decodeDeliveryStatuses(payload, "124")).toEqual([]);
    expect(decodeDeliveryStatuses(payload, "123")).toEqual([
      { id: "wamid.reply", status: "delivered", at: 1794236890000 },
    ]);
  });

  it("only accepts inbound messages for the configured business number", () => {
    expect(decodeMessages(payload, "124")).toEqual([]);
    expect(decodeMessages(payload, "123")).toEqual([
      expect.objectContaining({
        id: "wamid.1",
        sender: "2348012345678",
        text: "Find a scholarship",
      }),
      expect.objectContaining({
        id: "wamid.audio",
        audio: { id: "789", mime_type: "audio/ogg; codecs=opus" },
      }),
    ]);
  });

  it("uses a parameter-free template payload for proactive messages", async () => {
    const request = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ messages: [{ id: "wamid.reminder" }] })),
      );
    try {
      const meta = new MetaWhatsApp("v25.0", "123", "test-token");
      await expect(
        meta.sendTemplate("2348012345678", "edutu_deadline", "en_US"),
      ).resolves.toBe("wamid.reminder");
      expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
        messaging_product: "whatsapp",
        to: "2348012345678",
        type: "template",
        template: { name: "edutu_deadline", language: { code: "en_US" } },
      });
    } finally {
      request.mockRestore();
    }
  });
});
