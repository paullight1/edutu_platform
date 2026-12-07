import { setTimeout as delay } from "node:timers/promises";
import {
  MediaStreamTrack,
  RTCPeerConnection,
  RtpHeader,
  RtpPacket,
  useOPUS,
  type RTCPeerConnectionConfig,
} from "werift";
import { WhatsAppCallMedia } from "./whatsapp-call-media";

it("relays Opus both ways between independently negotiated encrypted peers", async () => {
  const config: RTCPeerConnectionConfig = {
    codecs: { audio: [useOPUS()] },
    iceServers: [],
    iceUseDefaultStunServer: false,
    iceAdditionalHostAddresses: ["127.0.0.1"],
    iceInterfaceAddresses: { udp4: "127.0.0.1" },
    iceUseIpv6: false,
    bundlePolicy: "max-bundle",
  };
  const bridge = new WhatsAppCallMedia(config);
  const setup = async (leg: "meta" | "coach", peer: RTCPeerConnection) => {
    const track = new MediaStreamTrack({ kind: "audio" });
    peer.addTransceiver(track, { direction: "sendrecv" });
    const received: string[] = [];
    peer.onTrack.subscribe((inbound) =>
      inbound.onReceiveRtp.subscribe((p) =>
        received.push(p.payload.toString("hex")),
      ),
    );
    await peer.setRemoteDescription({
      type: "offer",
      sdp: await bridge.offer(leg),
    });
    await peer.setLocalDescription(await peer.createAnswer());
    await bridge.answer(leg, peer.localDescription!.sdp);
    return { track, received };
  };
  const meta = new RTCPeerConnection(config),
    coach = new RTCPeerConnection(config);
  try {
    const [caller, agent] = await Promise.all([
      setup("meta", meta),
      setup("coach", coach),
    ]);
    for (
      let i = 0;
      i < 130 && (!caller.received.length || !agent.received.length);
      i++
    ) {
      if (
        meta.connectionState === "connected" &&
        coach.connectionState === "connected"
      ) {
        for (const [side, tag] of [
          [caller, 1],
          [agent, 2],
        ] as const)
          side.track.writeRtp(
            new RtpPacket(
              new RtpHeader({
                payloadType: 96,
                sequenceNumber: i,
                timestamp: i * 960,
                ssrc: tag,
              }),
              Buffer.from([0xf8, 0xff, tag]),
            ),
          );
      }
      await delay(40);
    }
    expect(caller.received).toContain("f8ff02");
    expect(agent.received).toContain("f8ff01");
    expect(bridge.heardCoach).toBe(true);
  } finally {
    await Promise.allSettled([bridge.close(), meta.close(), coach.close()]);
  }
}, 20000);
