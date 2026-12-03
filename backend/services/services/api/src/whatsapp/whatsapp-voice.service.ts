import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { MonetizationService } from "../monetization/monetization.service";
import type { WhatsAppConfig } from "./whatsapp-config";
import type { InboundMessage, WhatsAppReply } from "./whatsapp-meta";
import { WhatsAppStore, type Binding } from "./whatsapp-store";

type Channel = NonNullable<ReturnType<WhatsAppConfig["get"]>>;
const MAX_SECONDS = 60;
const TRANSCRIPTION_ENDPOINT = "https://api.openai.com/v1/audio/transcriptions";
const voiceCommand = /^(?:voice(?: (?:help|on|off))?)$/i;

/** Ogg Opus positions count 48 kHz samples. Accept one complete Opus stream. */
export function opusDuration(audio: Buffer): number | null {
  let offset = 0;
  let serial = 0;
  let sequence = 0;
  let preSkip = 0;
  let previousGranule = 0n;
  while (offset + 27 <= audio.length) {
    if (
      audio.toString("ascii", offset, offset + 4) !== "OggS" ||
      audio[offset + 4] !== 0
    )
      return null;
    const flags = audio[offset + 5];
    const segmentCount = audio[offset + 26];
    const body = offset + 27 + segmentCount;
    if (body > audio.length) return null;
    let end = body;
    for (let cursor = offset + 27; cursor < body; cursor++)
      end += audio[cursor];
    if (end > audio.length) return null;
    const pageSerial = audio.readUInt32LE(offset + 14);
    const pageSequence = audio.readUInt32LE(offset + 18);
    const granule = audio.readBigInt64LE(offset + 6);

    if (offset === 0) {
      if (
        flags !== 2 ||
        body + 19 > end ||
        audio.toString("ascii", body, body + 8) !== "OpusHead"
      )
        return null;
      serial = pageSerial;
      sequence = pageSequence;
      preSkip = audio.readUInt16LE(body + 10);
    } else if (
      pageSerial !== serial ||
      pageSequence !== ++sequence ||
      flags & 2
    ) {
      return null;
    }

    if (granule !== -1n) {
      if (
        granule < previousGranule ||
        granule > BigInt(48_000 * MAX_SECONDS + preSkip)
      )
        return null;
      previousGranule = granule;
    }
    if (flags & 4) {
      if (end !== audio.length || granule <= BigInt(preSkip)) return null;
      return (Number(granule) - preSkip) / 48_000;
    }
    offset = end;
  }
  return null;
}

@Injectable()
export class WhatsAppVoiceService {
  constructor(
    private readonly store: WhatsAppStore,
    private readonly monetization: MonetizationService,
  ) {}

  recognizes(text: string) {
    return voiceCommand.test(text);
  }

  async settings(text: string, binding: Binding): Promise<WhatsAppReply> {
    if (/^voice (on|off)$/i.test(text)) {
      const enabled = /on$/i.test(text);
      const saved = await this.store.setVoiceConsent(
        binding.binding_id,
        enabled,
      );
      return {
        text: !saved
          ? "Reply LINK to reconnect your Edutu account."
          : enabled
            ? "Voice notes are on. Edutu uses OpenAI to transcribe notes up to 60 seconds and saves the transcript in your coach chat. Reply VOICE OFF to disable."
            : "Voice notes are off. You can still ask by typing.",
      };
    }
    return {
      text: "Edutu uses OpenAI to transcribe voice notes and saves the transcript in your Edutu coach chat. Voice requires a supported Edutu plan and uses your voice allowance. Reply VOICE ON to agree, or VOICE OFF to disable it.",
    };
  }

  async reply(
    channel: Channel,
    message: InboundMessage & { audio: NonNullable<InboundMessage["audio"]> },
    binding: Binding,
    answer: (transcript: string) => Promise<WhatsAppReply>,
  ): Promise<WhatsAppReply> {
    if (!binding.voice_consent)
      return { text: "Reply VOICE HELP to review and enable voice notes." };
    const key = process.env.OPENAI_API_KEY?.trim();
    if (!key)
      return {
        text: "Voice notes are temporarily unavailable. Type your question to continue.",
      };
    await this.monetization.authorizeVoicePremium(binding.user_id);
    let audio: Buffer;
    try {
      audio = await channel.meta.downloadVoice(message.audio);
    } catch {
      return {
        text: "I couldn't open that recording. Use WhatsApp's voice note button and record up to 60 seconds.",
      };
    }
    if (opusDuration(audio) === null) {
      return {
        text: "Use WhatsApp's voice note button and record up to 60 seconds.",
      };
    }
    const current = await this.store.binding(channel.phoneId, message.sender);
    if (current?.binding_id !== binding.binding_id || !current.voice_consent) {
      return {
        text: "Reply VOICE HELP to enable voice notes on your linked account.",
      };
    }

    const charge = await this.monetization.meter(
      binding.user_id,
      "voicePerMinute",
      1,
    );
    let transcript: string;
    try {
      const form = new FormData();
      form.set("model", "gpt-transcribe");
      form.set(
        "file",
        new Blob([new Uint8Array(audio)], { type: "audio/ogg" }),
        "voice-note.ogg",
      );
      const response = await fetch(TRANSCRIPTION_ENDPOINT, {
        method: "POST",
        headers: { Authorization: "Bearer " + key },
        body: form,
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error("Transcription unavailable");
      transcript = z
        .object({ text: z.string().trim().min(1) })
        .parse(await response.json()).text;
    } catch {
      await this.monetization.refund(charge);
      return {
        text: "I couldn't transcribe that note. Record it again or type your question.",
      };
    }
    return answer(transcript.slice(0, 4096));
  }
}
