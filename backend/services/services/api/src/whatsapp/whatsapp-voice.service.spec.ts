import type { MonetizationService } from "../monetization/monetization.service";
import type { WhatsAppConfig } from "./whatsapp-config";
import type { Binding, WhatsAppStore } from "./whatsapp-store";
import { opusDuration, WhatsAppVoiceService } from "./whatsapp-voice.service";

function opusPage(
  packet: Buffer,
  sequence: number,
  flags: number,
  granule: number,
) {
  const header = Buffer.alloc(28);
  header.write("OggS");
  header[5] = flags;
  header.writeBigInt64LE(BigInt(granule), 6);
  header.writeUInt32LE(7, 14);
  header.writeUInt32LE(sequence, 18);
  header[26] = 1;
  header[27] = packet.length;
  return Buffer.concat([header, packet]);
}

function voiceNote(seconds: number) {
  const head = Buffer.alloc(19);
  head.write("OpusHead");
  head[8] = 1;
  head[9] = 1;
  head.writeUInt16LE(312, 10);
  return Buffer.concat([
    opusPage(head, 0, 2, 0),
    opusPage(Buffer.from("OpusTags"), 1, 0, 0),
    opusPage(Buffer.from([1]), 2, 4, 48_000 * seconds + 312),
  ]);
}

describe("WhatsApp voice", () => {
  const note = {
    id: "wamid.audio",
    sender: "2348000000000",
    at: 0,
    audio: { id: "123", mime_type: "audio/ogg; codecs=opus" },
  };
  const binding: Binding = {
    binding_id: "binding",
    auth_id: "user_clerk",
    user_id: "user",
    thread_id: null,
    upload_id: null,
    cv_consent: false,
    voice_consent: true,
  };
  const keyBefore = process.env.OPENAI_API_KEY;
  let download: jest.Mock;
  let store: { binding: jest.Mock; setVoiceConsent: jest.Mock };
  let metering: {
    authorizeVoicePremium: jest.Mock;
    meter: jest.Mock;
    refund: jest.Mock;
  };
  let channel: NonNullable<ReturnType<WhatsAppConfig["get"]>>;
  let service: WhatsAppVoiceService;

  beforeEach(() => {
    process.env.OPENAI_API_KEY = "mock-key";
    download = jest.fn().mockResolvedValue(voiceNote(25));
    store = {
      binding: jest.fn().mockResolvedValue(binding),
      setVoiceConsent: jest.fn().mockResolvedValue(true),
    };
    metering = {
      authorizeVoicePremium: jest.fn(),
      meter: jest.fn().mockResolvedValue({ day: "today" }),
      refund: jest.fn(),
    };
    channel = {
      key: "456",
      transport: { downloadVoice: download },
    } as unknown as typeof channel;
    service = new WhatsAppVoiceService(
      store as unknown as WhatsAppStore,
      metering as unknown as MonetizationService,
    );
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (keyBefore === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = keyBefore;
  });

  it("bounds complete Ogg Opus notes by their playback duration", () => {
    expect(opusDuration(voiceNote(60))).toBe(60);
    expect(opusDuration(voiceNote(61))).toBeNull();
    expect(opusDuration(voiceNote(25).subarray(0, -1))).toBeNull();
    expect(
      opusDuration(Buffer.concat([voiceNote(25), voiceNote(25)])),
    ).toBeNull();
  });

  it("does not download before consent and transcribes only for the current binding", async () => {
    const answer = jest.fn();
    expect(
      (
        await service.reply(
          channel,
          note,
          { ...binding, voice_consent: false },
          answer,
        )
      ).text,
    ).toContain("VOICE HELP");
    expect(download).not.toHaveBeenCalled();
    store.binding.mockResolvedValueOnce(null);
    await service.reply(channel, note, binding, answer);
    expect(metering.meter).not.toHaveBeenCalled();
    expect(answer).not.toHaveBeenCalled();
  });

  it("uses the existing voice allowance and passes the transcript only to the coach callback", async () => {
    const fetchMock = jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ text: "Find me scholarships" })),
      );
    const answer = jest
      .fn()
      .mockResolvedValue({ text: "Here are your matches" });
    expect(await service.reply(channel, note, binding, answer)).toEqual({
      text: "Here are your matches",
    });
    expect(metering.meter).toHaveBeenCalledWith("user", "voicePerMinute", 1);
    expect(answer).toHaveBeenCalledWith("Find me scholarships");
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.openai.com/v1/audio/transcriptions",
    );
    expect((fetchMock.mock.calls[0][1]?.body as FormData).get("model")).toBe(
      "gpt-transcribe",
    );
  });

  it("restores voice allowance when transcription fails", async () => {
    jest
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const answer = jest.fn();
    const result = await service.reply(channel, note, binding, answer);
    expect(result.text).toContain("couldn't transcribe");
    expect(metering.refund).toHaveBeenCalledWith({ day: "today" });
    expect(answer).not.toHaveBeenCalled();
  });
});
