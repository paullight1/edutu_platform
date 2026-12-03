import { streamChatMessage } from '@edutu/core/src/services/chatStream';
import type { SendChatMessageResult } from '@edutu/core/src/types/chat';
import { getConfig } from './config';
import { VOICE_DAILY_LIMIT, VoiceDailyLimitError } from './voiceErrors';

export type RealtimeVoiceStatus =
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'muted'
  | 'error';

export interface RealtimeVoiceSessionHandlers {
  onReady?: (session: { callId: string | null; expiresAt: string }) => void;
  onStatus?: (status: RealtimeVoiceStatus) => void;
  onUserTranscript?: (transcript: string, final: boolean) => void;
  onAssistantTranscript?: (transcript: string, final: boolean) => void;
  onThread?: (threadId: string) => void;
  onExpiring?: () => void;
  onReconnectNeeded?: () => void;
  onError?: (error: Error) => void;
}

export interface RealtimeVoiceSessionOptions {
  userId: string;
  getAuthToken: () => Promise<string | null>;
  threadId?: string | null;
  voice: string;
  locale: string;
  handlers?: RealtimeVoiceSessionHandlers;
}

type MediaTrackLike = {
  enabled: boolean;
  stop(): void;
};

type MediaStreamLike = {
  getTracks(): MediaTrackLike[];
  getAudioTracks(): MediaTrackLike[];
};

type DataChannelLike = {
  readyState: string;
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onclose: (() => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
};

type PeerConnectionLike = {
  localDescription: { type?: string; sdp?: string } | null;
  connectionState: string;
  onconnectionstatechange: (() => void) | null;
  ontrack: ((event: unknown) => void) | null;
  createOffer(options?: unknown): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(description: unknown): Promise<void>;
  setRemoteDescription(description: unknown): Promise<void>;
  addTrack(track: MediaTrackLike, stream: MediaStreamLike): unknown;
  createDataChannel(label: string, options?: unknown): DataChannelLike;
  close(): void;
};

type RtcAdapter = {
  RTCPeerConnection: new (configuration?: unknown) => PeerConnectionLike;
  RTCSessionDescription: new (description: {
    type: 'offer' | 'answer';
    sdp: string;
  }) => unknown;
  mediaDevices: {
    getUserMedia(constraints: unknown): Promise<MediaStreamLike>;
  };
};

type ChatSender = (options: {
  threadId: string | null;
  message: string;
  userId: string;
  authToken: string;
  channel: 'voice';
  locale: string;
  signal: AbortSignal;
  handlers: { onContent: (content: string) => void };
}) => Promise<SendChatMessageResult>;

interface RealtimeVoiceDependencies {
  rtc?: RtcAdapter;
  fetchImpl?: typeof fetch;
  sendMessage?: ChatSender;
  apiBaseUrl?: string;
  now?: () => number;
  setTimer?: typeof setTimeout;
  clearTimer?: typeof clearTimeout;
}

type RealtimeEvent = Record<string, unknown> & { type?: string };

function resolveRtc(): RtcAdapter {
  try {
    // Static string keeps the native dependency visible to Metro while the
    // lazy require lets Expo Go/non-native test environments fall back cleanly.
    return require('react-native-webrtc') as RtcAdapter;
  } catch {
    throw new Error('Native WebRTC is unavailable in this build');
  }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

export class RealtimeVoiceSession {
  readonly dependencies: Required<
    Pick<RealtimeVoiceDependencies, 'fetchImpl' | 'sendMessage' | 'apiBaseUrl' | 'now' | 'setTimer' | 'clearTimer'>
  > & { rtc?: RtcAdapter };

  private peer: PeerConnectionLike | null = null;
  private channel: DataChannelLike | null = null;
  private localStream: MediaStreamLike | null = null;
  private abortController = new AbortController();
  private turnController: AbortController | null = null;
  private processedInputIds = new Set<string>();
  private transcriptDeltas = new Map<string, string>();
  private assistantDeltas = new Map<string, string>();
  private expirationTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private started = false;
  private muted = false;
  private configured = false;
  private awaitingAudio = false;
  private outputPlaying = false;
  private responseGenerating = false;
  private reconnectRequested = false;
  private threadId: string | null;
  private sessionInfo: { callId: string | null; expiresAt: string } | null = null;

  constructor(
    private readonly options: RealtimeVoiceSessionOptions,
    dependencies: RealtimeVoiceDependencies = {},
  ) {
    this.threadId = options.threadId ?? null;
    this.dependencies = {
      rtc: dependencies.rtc,
      fetchImpl: dependencies.fetchImpl ?? globalThis.fetch.bind(globalThis),
      sendMessage: dependencies.sendMessage ?? streamChatMessage,
      apiBaseUrl: (dependencies.apiBaseUrl ?? getConfig().apiBaseUrl).replace(/\/$/, ''),
      now: dependencies.now ?? Date.now,
      setTimer: dependencies.setTimer ?? setTimeout,
      clearTimer: dependencies.clearTimer ?? clearTimeout,
    };
  }

  async start(): Promise<void> {
    if (this.started) return;
    if (this.closed) throw new Error('Live voice session is closed');
    this.started = true;
    this.options.handlers?.onStatus?.('connecting');

    try {
      const token = await this.options.getAuthToken();
      if (!token) throw new Error('Sign in to use Live voice');
      if (this.closed) return;

      const rtc = this.dependencies.rtc ?? resolveRtc();
      const stream = await rtc.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
      if (this.closed) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.localStream = stream;

      const peer = new rtc.RTCPeerConnection({
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
        iceCandidatePoolSize: 1,
      });
      this.peer = peer;
      stream.getAudioTracks().forEach((track) => {
        track.enabled = false;
        peer.addTrack(track, stream);
      });

      const channel = peer.createDataChannel('oai-events', { ordered: true });
      this.channel = channel;
      this.bindChannel(channel);
      peer.onconnectionstatechange = () => {
        if (this.closed) return;
        if (peer.connectionState === 'failed' || peer.connectionState === 'disconnected') {
          this.requestReconnect(new Error('Live voice connection was interrupted'));
        }
      };

      const offer = await peer.createOffer({ offerToReceiveAudio: true });
      await peer.setLocalDescription(offer);
      const offerSdp = peer.localDescription?.sdp ?? offer.sdp;
      if (!offerSdp) throw new Error('Could not create a WebRTC audio offer');

      const response = await this.dependencies.fetchImpl(
        `${this.dependencies.apiBaseUrl}/voice/realtime/session`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            sdp: offerSdp,
            voice: this.options.voice,
            locale: this.options.locale,
          }),
          signal: this.abortController.signal,
        },
      );
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        if (response.status === 429 && body?.error === VOICE_DAILY_LIMIT) {
          throw new VoiceDailyLimitError();
        }
        throw new Error(body?.message || body?.error || `Live voice session responded ${response.status}`);
      }
      const answer = await response.json() as {
        sdp?: unknown;
        callId?: unknown;
        expiresAt?: unknown;
      };
      if (typeof answer.sdp !== 'string' || typeof answer.expiresAt !== 'string') {
        throw new Error('Live voice returned an invalid connection response');
      }
      this.sessionInfo = {
        callId: typeof answer.callId === 'string' ? answer.callId : null,
        expiresAt: answer.expiresAt,
      };
      await peer.setRemoteDescription(
        new rtc.RTCSessionDescription({ type: 'answer', sdp: answer.sdp }),
      );
      this.scheduleExpiration(answer.expiresAt);
    } catch (error) {
      const sessionError = error instanceof VoiceDailyLimitError ? error : new Error(
        `Live voice session failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
      this.reportError(sessionError);
      this.releaseResources();
      throw sessionError;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.updateMicrophone();
    if (this.configured && !this.outputPlaying && !this.awaitingAudio && !this.turnController) {
      this.options.handlers?.onStatus?.(muted ? 'muted' : 'listening');
    }
  }

  private updateMicrophone(): void {
    const enabled = this.canListen();
    this.localStream?.getAudioTracks().forEach((track) => { track.enabled = enabled; });
  }

  private canListen(): boolean {
    return this.configured && !this.muted && !this.turnController && !this.awaitingAudio && !this.outputPlaying;
  }

  interrupt(): void {
    if (this.closed) return;
    this.turnController?.abort();
    this.turnController = null;
    if (this.responseGenerating || this.awaitingAudio) this.send({ type: 'response.cancel' });
    if (this.outputPlaying) this.send({ type: 'output_audio_buffer.clear' });
    this.awaitingAudio = false;
    this.updateMicrophone();
    this.options.handlers?.onStatus?.(this.muted ? 'muted' : 'listening');
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.turnController?.abort();
    this.turnController = null;
    this.abortController.abort();
    this.releaseResources();
  }

  private bindChannel(channel: DataChannelLike): void {
    channel.onopen = () => {
      if (this.closed) return;
      // Use the finalized transcript to invoke Coach. Automatic model
      // responses can speak a preamble and feed it back into the microphone.
      this.send({
        type: 'session.update',
        session: {
          type: 'realtime',
          audio: {
            input: {
              turn_detection: {
                type: 'semantic_vad',
                create_response: false,
                interrupt_response: false,
              },
            },
          },
        },
      });
    };
    channel.onmessage = (event) => {
      if (this.closed) return;
      const parsed = parseJsonObject(event.data);
      if (parsed) void this.handleEvent(parsed);
    };
    channel.onerror = () => {
      if (!this.closed) this.requestReconnect(new Error('Live voice data channel failed'));
    };
    channel.onclose = () => {
      if (!this.closed) this.requestReconnect(new Error('Live voice data channel closed'));
    };
  }

  private async handleEvent(event: RealtimeEvent): Promise<void> {
    const type = event.type;
    if (type === 'session.updated' && !this.configured) {
      this.configured = true;
      this.updateMicrophone();
      this.options.handlers?.onReady?.(
        this.sessionInfo ?? { callId: null, expiresAt: '' },
      );
      this.options.handlers?.onStatus?.(this.muted ? 'muted' : 'listening');
      return;
    }
    if (type === 'response.created') {
      this.responseGenerating = true;
      return;
    }
    if (type === 'output_audio_buffer.started') {
      this.outputPlaying = true;
      this.awaitingAudio = false;
      this.updateMicrophone();
      this.options.handlers?.onStatus?.('speaking');
      return;
    }
    if (type === 'output_audio_buffer.stopped' || type === 'output_audio_buffer.cleared') {
      this.outputPlaying = false;
      this.updateMicrophone();
      this.options.handlers?.onStatus?.(this.muted ? 'muted' : 'listening');
      return;
    }
    if (type === 'conversation.item.input_audio_transcription.delta') {
      if (!this.canListen()) return;
      const itemId = asString(event.item_id) || 'current-user';
      const transcript = `${this.transcriptDeltas.get(itemId) ?? ''}${asString(event.delta)}`;
      this.transcriptDeltas.set(itemId, transcript);
      this.options.handlers?.onUserTranscript?.(transcript, false);
      return;
    }
    if (type === 'conversation.item.input_audio_transcription.completed') {
      const itemId = asString(event.item_id) || 'current-user';
      const transcript = (asString(event.transcript) || this.transcriptDeltas.get(itemId) || '').trim();
      this.transcriptDeltas.delete(itemId);
      if (!this.canListen() || !transcript || this.processedInputIds.has(itemId)) return;
      this.processedInputIds.add(itemId);
      this.options.handlers?.onUserTranscript?.(transcript, true);
      await this.answerTranscript(transcript);
      return;
    }
    if (type === 'response.output_audio_transcript.delta') {
      const itemId = asString(event.item_id) || 'current-assistant';
      const transcript = `${this.assistantDeltas.get(itemId) ?? ''}${asString(event.delta)}`;
      this.assistantDeltas.set(itemId, transcript);
      this.options.handlers?.onAssistantTranscript?.(transcript, false);
      return;
    }
    if (type === 'response.output_audio_transcript.done') {
      const itemId = asString(event.item_id) || 'current-assistant';
      const transcript = asString(event.transcript) || this.assistantDeltas.get(itemId) || '';
      this.assistantDeltas.delete(itemId);
      if (transcript) this.options.handlers?.onAssistantTranscript?.(transcript, true);
      return;
    }
    if (type === 'response.done') {
      this.responseGenerating = false;
      if (!this.outputPlaying && !this.turnController) {
        const wasWaitingForAudio = this.awaitingAudio;
        this.awaitingAudio = false;
        this.updateMicrophone();
        if (wasWaitingForAudio) {
          this.reportError(new Error('Live voice did not return audio'));
        } else {
          this.options.handlers?.onStatus?.(this.muted ? 'muted' : 'listening');
        }
      }
      return;
    }
    if (type === 'error') {
      const details = event.error && typeof event.error === 'object'
        ? event.error as Record<string, unknown>
        : null;
      if (details?.code !== 'response_cancel_not_active') {
        this.awaitingAudio = false;
        this.updateMicrophone();
        this.reportError(new Error(asString(details?.message) || 'OpenAI Realtime reported an error'));
      }
    }
  }

  private async answerTranscript(message: string): Promise<void> {
    this.turnController?.abort();
    const turnController = new AbortController();
    this.turnController = turnController;
    this.updateMicrophone();
    const abortTurn = () => turnController.abort();
    this.abortController.signal.addEventListener('abort', abortTurn, { once: true });
    this.options.handlers?.onStatus?.('thinking');
    try {
      const token = await this.options.getAuthToken();
      if (turnController.signal.aborted) return;
      if (!token) throw new Error('Sign in to continue');
      const result = await this.dependencies.sendMessage({
        threadId: this.threadId,
        message,
        userId: this.options.userId,
        authToken: token,
        channel: 'voice',
        locale: this.options.locale,
        signal: turnController.signal,
        handlers: {
          onContent: (content) => {
            if (!this.closed && !turnController.signal.aborted) {
              this.options.handlers?.onAssistantTranscript?.(content, false);
            }
          },
        },
      });
      if (this.closed || turnController.signal.aborted) return;

      this.threadId = result.threadId;
      this.options.handlers?.onThread?.(result.threadId);
      const reply = result.assistantMessage?.content?.trim();
      if (!reply) throw new Error('Edutu returned an empty reply');
      this.options.handlers?.onAssistantTranscript?.(reply, true);
      this.awaitingAudio = true;
      this.updateMicrophone();
      this.send({
        type: 'response.create',
        response: {
          output_modalities: ['audio'],
          tool_choice: 'none',
          instructions: 'Read the supplied Edutu Coach answer aloud in its original language. Keep the full answer, omit Markdown formatting, and add no introductions or commentary.',
          input: [{
            type: 'message',
            role: 'user',
            content: [{ type: 'input_text', text: reply }],
          }],
        },
      });
    } catch (error) {
      if (this.closed || this.abortController.signal.aborted || turnController.signal.aborted) return;
      const message = error instanceof Error ? error.message : 'Edutu could not answer';
      this.reportError(new Error(message));
    } finally {
      this.abortController.signal.removeEventListener('abort', abortTurn);
      if (this.turnController === turnController) {
        this.turnController = null;
        this.updateMicrophone();
      }
    }
  }

  private send(event: Record<string, unknown>): void {
    if (this.closed || !this.channel || this.channel.readyState !== 'open') return;
    this.channel.send(JSON.stringify(event));
  }

  private scheduleExpiration(expiresAt: string): void {
    const delay = Date.parse(expiresAt) - this.dependencies.now();
    if (!Number.isFinite(delay) || delay <= 0) return;
    this.expirationTimer = this.dependencies.setTimer(() => {
      if (!this.closed) this.options.handlers?.onExpiring?.();
    }, Math.max(0, delay - 1_000));
  }

  private reportError(error: Error): void {
    this.options.handlers?.onStatus?.('error');
    this.options.handlers?.onError?.(error);
  }

  private requestReconnect(error: Error): void {
    if (this.reconnectRequested || this.closed) return;
    this.reconnectRequested = true;
    this.reportError(error);
    this.options.handlers?.onReconnectNeeded?.();
  }

  private releaseResources(): void {
    if (this.expirationTimer) {
      this.dependencies.clearTimer(this.expirationTimer);
      this.expirationTimer = null;
    }
    const stream = this.localStream;
    this.localStream = null;
    stream?.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {}
    });
    const channel = this.channel;
    this.channel = null;
    if (channel) {
      channel.onopen = null;
      channel.onmessage = null;
      channel.onclose = null;
      channel.onerror = null;
      try {
        channel.close();
      } catch {}
    }
    const peer = this.peer;
    this.peer = null;
    if (peer) {
      peer.onconnectionstatechange = null;
      peer.ontrack = null;
      try {
        peer.close();
      } catch {}
    }
  }
}
