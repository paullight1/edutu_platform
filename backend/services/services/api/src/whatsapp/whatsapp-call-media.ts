import { isIPv4 } from "node:net";
import {
  MediaStreamTrack,
  RTCPeerConnection,
  useOPUS,
  type RTCPeerConnectionConfig,
} from "werift";

export function callMediaConfig(): RTCPeerConnectionConfig | null {
  const ip = process.env.WHATSAPP_CALL_BIND_IP?.trim() ?? "";
  const stun = process.env.WHATSAPP_CALL_STUN_URL?.trim();
  if (
    process.env.WHATSAPP_CALLING_ENABLED !== "true" ||
    !process.env.OPENAI_API_KEY?.trim() ||
    !isIPv4(ip) ||
    (stun && !/^stun:[\w.-]+(?::\d{1,5})?$/.test(stun))
  )
    return null;
  return {
    codecs: { audio: [useOPUS()] },
    bundlePolicy: "max-bundle",
    iceInterfaceAddresses: { udp4: ip },
    iceUseIpv6: false,
    iceUseDefaultStunServer: false,
    icePortRange: [41000, 41100],
    iceServers: stun ? [{ urls: stun }] : [],
  };
}

// Each peer negotiates its own payload type, SSRC and encryption keys.
// The media bridge forwards Opus packets and keeps recordings off disk.
export class WhatsAppCallMedia {
  private readonly meta: RTCPeerConnection;
  private readonly coach: RTCPeerConnection;
  heardCoach = false;

  constructor(config: RTCPeerConnectionConfig) {
    this.meta = new RTCPeerConnection(config);
    this.coach = new RTCPeerConnection(config);
    const toMeta = new MediaStreamTrack({ kind: "audio" });
    const toCoach = new MediaStreamTrack({ kind: "audio" });
    this.meta.addTransceiver(toMeta, { direction: "sendrecv" });
    this.coach.addTransceiver(toCoach, { direction: "sendrecv" });
    this.meta.onTrack.subscribe((track) =>
      track.onReceiveRtp.subscribe((packet) =>
        toCoach.writeRtp(packet.clone()),
      ),
    );
    this.coach.onTrack.subscribe((track) =>
      track.onReceiveRtp.subscribe((packet) => {
        if (this.meta.connectionState === "connected") {
          toMeta.writeRtp(packet.clone());
          this.heardCoach = true;
        }
      }),
    );
    const events = this.coach.createDataChannel("oai-events");
    events.stateChanged.subscribe((state) => {
      if (state === "open")
        events.send(JSON.stringify({ type: "response.create" }));
    });
  }

  async offer(leg: "meta" | "coach") {
    const peer = this[leg];
    await peer.setLocalDescription(await peer.createOffer());
    const sdp = peer.localDescription?.sdp;
    if (!sdp || !sdp.includes("a=candidate:"))
      throw new Error("Voice media is unreachable");
    return sdp;
  }

  answer(leg: "meta" | "coach", sdp: string) {
    return this[leg].setRemoteDescription({ type: "answer", sdp });
  }

  async close() {
    await Promise.allSettled([this.meta.close(), this.coach.close()]);
  }
}
