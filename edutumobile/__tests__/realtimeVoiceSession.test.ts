import {
  RealtimeVoiceSession,
  type RealtimeVoiceSessionHandlers,
} from '../lib/realtimeVoiceSession';

const OFFER_SDP = 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111';

class FakeTrack {
  enabled = true;
  stop = jest.fn();
}

class FakeStream {
  readonly track = new FakeTrack();
  getTracks = () => [this.track];
  getAudioTracks = () => [this.track];
}

class FakeDataChannel {
  readyState = 'open';
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  send = jest.fn((data: string) => this.sent.push(data));
  close = jest.fn(() => {
    this.readyState = 'closed';
  });
}

class FakePeerConnection {
  static instances: FakePeerConnection[] = [];
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  connectionState = 'new';
  onconnectionstatechange: (() => void) | null = null;
  ontrack: ((event: unknown) => void) | null = null;
  readonly channel = new FakeDataChannel();
  readonly addTrack = jest.fn();
  readonly close = jest.fn(() => {
    this.connectionState = 'closed';
  });
  readonly createOffer = jest.fn(async () => ({ type: 'offer', sdp: OFFER_SDP }));
  readonly setLocalDescription = jest.fn(async (description) => {
    this.localDescription = description;
  });
  readonly setRemoteDescription = jest.fn(async (description) => {
    this.remoteDescription = description;
  });
  readonly createDataChannel = jest.fn(() => this.channel);

  constructor(readonly configuration: unknown) {
    FakePeerConnection.instances.push(this);
  }
}

const rtc = {
  RTCPeerConnection: FakePeerConnection,
  RTCSessionDescription: class {
    type: string;
    sdp: string;
    constructor(value: { type: string; sdp: string }) {
      this.type = value.type;
      this.sdp = value.sdp;
    }
  },
  mediaDevices: {
    getUserMedia: jest.fn(async () => new FakeStream()),
  },
};

const finalTurn = {
  threadId: 'thread-live-1',
  userMessage: { id: 'user-1', role: 'user', content: 'Find scholarships' },
  assistantMessage: {
    id: 'assistant-1',
    role: 'assistant',
    content: 'I found three strong matches.',
  },
};

const sessions: RealtimeVoiceSession[] = [];

function emit(channel: FakeDataChannel, payload: Record<string, unknown>) {
  channel.onmessage?.({ data: JSON.stringify(payload) });
}

function configure(channel: FakeDataChannel) {
  channel.onopen?.();
  emit(channel, { type: 'session.updated' });
  channel.sent.length = 0;
}

function finishSpeech(channel: FakeDataChannel, itemId: string, transcript: string) {
  emit(channel, {
    type: 'conversation.item.input_audio_transcription.completed',
    item_id: itemId,
    transcript,
  });
}

function setup(overrides: Record<string, unknown> = {}) {
  const handlers: RealtimeVoiceSessionHandlers = {
    onReady: jest.fn(),
    onStatus: jest.fn(),
    onUserTranscript: jest.fn(),
    onAssistantTranscript: jest.fn(),
    onThread: jest.fn(),
    onError: jest.fn(),
  };
  const sendMessage = jest.fn(async (options: any) => {
    options.handlers?.onContent?.('I found three');
    return finalTurn;
  });
  const fetchImpl = jest.fn(async () =>
    new Response(
      JSON.stringify({
        sdp: 'v=0\r\na=answer',
        callId: 'rtc_live_1',
        expiresAt: '2026-08-30T17:00:55.000Z',
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } },
    ),
  );
  const session = new RealtimeVoiceSession(
    {
      userId: 'user_1',
      getAuthToken: async () => 'clerk-token',
      threadId: null,
      voice: 'marin',
      locale: 'en',
      handlers,
      ...overrides,
    },
    {
      rtc: rtc as never,
      fetchImpl,
      sendMessage: sendMessage as never,
      apiBaseUrl: 'https://api.edutu.test',
    },
  );
  sessions.push(session);
  return { session, handlers, sendMessage, fetchImpl };
}

describe('RealtimeVoiceSession', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    FakePeerConnection.instances = [];
  });

  afterEach(() => {
    sessions.splice(0).forEach((session) => session.close());
  });

  it('opens a low-latency native WebRTC session through the authenticated Edutu API', async () => {
    const { session, handlers, fetchImpl } = setup({ voice: 'cedar', locale: 'fr' });

    await session.start();

    expect(rtc.mediaDevices.getUserMedia).toHaveBeenCalledWith({
      audio: expect.objectContaining({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      }),
      video: false,
    });
    const peer = FakePeerConnection.instances[0];
    expect(peer.configuration).toMatchObject({ bundlePolicy: 'max-bundle' });
    expect(peer.addTrack).toHaveBeenCalledWith(
      expect.any(FakeTrack),
      expect.any(FakeStream),
    );
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://api.edutu.test/voice/realtime/session',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer clerk-token' }),
        body: JSON.stringify({ sdp: OFFER_SDP, voice: 'cedar', locale: 'fr' }),
      }),
    );
    expect(peer.remoteDescription).toMatchObject({ type: 'answer', sdp: 'v=0\r\na=answer' });

    peer.channel.onopen?.();
    expect(handlers.onReady).not.toHaveBeenCalled();
    expect(JSON.parse(peer.channel.sent[0])).toMatchObject({
      type: 'session.update',
      session: { audio: { input: { turn_detection: { create_response: false, interrupt_response: false } } } },
    });
    emit(peer.channel, { type: 'session.updated' });
    expect(handlers.onReady).toHaveBeenCalledWith({
      callId: 'rtc_live_1',
      expiresAt: '2026-08-30T17:00:55.000Z',
    });
  });

  it('delivers incremental and final user and assistant transcripts', async () => {
    const { session, handlers } = setup();
    await session.start();
    const channel = FakePeerConnection.instances[0].channel;
    configure(channel);

    emit(channel, {
      type: 'conversation.item.input_audio_transcription.delta',
      item_id: 'item-user',
      delta: 'Find scholar',
    });
    emit(channel, {
      type: 'conversation.item.input_audio_transcription.completed',
      item_id: 'item-user',
      transcript: 'Find scholarships',
    });
    emit(channel, {
      type: 'response.output_audio_transcript.delta',
      item_id: 'item-assistant',
      delta: 'I found ',
    });
    emit(channel, {
      type: 'response.output_audio_transcript.done',
      item_id: 'item-assistant',
      transcript: 'I found three strong matches.',
    });

    expect(handlers.onUserTranscript).toHaveBeenNthCalledWith(1, 'Find scholar', false);
    expect(handlers.onUserTranscript).toHaveBeenLastCalledWith('Find scholarships', true);
    expect(handlers.onAssistantTranscript).toHaveBeenNthCalledWith(1, 'I found ', false);
    expect(handlers.onAssistantTranscript).toHaveBeenLastCalledWith(
      'I found three strong matches.',
      true,
    );
  });

  it('answers a finalized transcript once and keeps the saved thread for a spoken follow-up', async () => {
    const { session, handlers, sendMessage } = setup();
    await session.start();
    const channel = FakePeerConnection.instances[0].channel;
    const track = (await rtc.mediaDevices.getUserMedia.mock.results[0].value).track;
    configure(channel);

    finishSpeech(channel, 'user-1', 'Find scholarships');
    finishSpeech(channel, 'user-1', 'Find scholarships');
    finishSpeech(channel, 'background-1', 'A fragment picked up while Coach is thinking');
    expect(track.enabled).toBe(false);
    await Promise.resolve();
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user_1',
      threadId: null,
      message: 'Find scholarships',
      channel: 'voice',
      authToken: 'clerk-token',
    }));
    expect(handlers.onThread).toHaveBeenCalledWith('thread-live-1');
    expect(JSON.parse(channel.sent[0])).toMatchObject({
      type: 'response.create',
      response: {
        output_modalities: ['audio'],
        tool_choice: 'none',
        input: [{
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'I found three strong matches.' }],
        }],
      },
    });
    expect(track.enabled).toBe(false);
    emit(channel, { type: 'output_audio_buffer.started' });
    finishSpeech(channel, 'echo-1', 'I found three strong matches');
    emit(channel, { type: 'response.done' });
    expect(track.enabled).toBe(false);
    emit(channel, { type: 'output_audio_buffer.stopped' });
    expect(track.enabled).toBe(true);

    finishSpeech(channel, 'user-2', 'Tell me about the first one');
    await Promise.resolve();
    await Promise.resolve();
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({
      threadId: 'thread-live-1',
      message: 'Tell me about the first one',
    }));
  });

  it('keeps newly acquired tracks muted when mute was restored before startup', async () => {
    const { session } = setup();
    session.setMuted(true);
    await session.start();
    const track = (await rtc.mediaDevices.getUserMedia.mock.results[0].value).track;
    expect(track.enabled).toBe(false);
    configure(FakePeerConnection.instances[0].channel);
    session.setMuted(false);
    expect(track.enabled).toBe(true);
  });

  it('honors a mute tap while microphone permission is still pending', async () => {
    let resolveStream!: (stream: FakeStream) => void;
    rtc.mediaDevices.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => { resolveStream = resolve; }));
    const { session } = setup();
    const starting = session.start();
    await Promise.resolve();
    session.setMuted(true);
    const stream = new FakeStream();
    resolveStream(stream);
    await starting;
    expect(stream.track.enabled).toBe(false);
  });

  it('mutes the native microphone and interrupts model audio without reconnecting', async () => {
    const { session } = setup();
    await session.start();
    const peer = FakePeerConnection.instances[0];
    const track = (await rtc.mediaDevices.getUserMedia.mock.results[0].value).track;

    configure(peer.channel);
    session.setMuted(true);
    expect(track.enabled).toBe(false);
    session.setMuted(false);
    expect(track.enabled).toBe(true);
    emit(peer.channel, { type: 'response.created' });
    emit(peer.channel, { type: 'output_audio_buffer.started' });
    session.interrupt();

    expect(peer.channel.sent.map((value) => JSON.parse(value))).toEqual([
      { type: 'response.cancel' },
      { type: 'output_audio_buffer.clear' },
    ]);
    expect(peer.close).not.toHaveBeenCalled();
  });

  it('keeps the speaking controls active until buffered audio stops', async () => {
    const { session, handlers } = setup();
    await session.start();
    const channel = FakePeerConnection.instances[0].channel;
    configure(channel);

    emit(channel, { type: 'response.created' });
    emit(channel, { type: 'output_audio_buffer.started' });
    emit(channel, { type: 'response.done' });
    expect(handlers.onStatus).toHaveBeenLastCalledWith('speaking');

    session.interrupt();
    expect(channel.sent.map((value) => JSON.parse(value))).toEqual([
      { type: 'output_audio_buffer.clear' },
    ]);
    emit(channel, { type: 'output_audio_buffer.cleared' });
    expect(handlers.onStatus).toHaveBeenLastCalledWith('listening');
  });

  it('barge-in aborts the current Edutu tool turn while keeping the WebRTC session reusable', async () => {
    const signals: AbortSignal[] = [];
    const sendMessage = jest.fn((options: any) => {
      signals.push(options.signal);
      return new Promise(() => undefined);
    });
    const { session } = setup();
    (session as any).dependencies.sendMessage = sendMessage;
    await session.start();
    const channel = FakePeerConnection.instances[0].channel;
    configure(channel);
    finishSpeech(channel, 'call_first', 'First question');
    await Promise.resolve();

    session.interrupt();
    expect(signals[0].aborted).toBe(true);

    finishSpeech(channel, 'call_second', 'Second question');
    await Promise.resolve();

    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(signals[1].aborted).toBe(false);
    expect(FakePeerConnection.instances[0].close).not.toHaveBeenCalled();
  });

  it('closes idempotently, aborts Edutu work, and releases every native resource', async () => {
    let capturedSignal: AbortSignal | null = null;
    const work = new Promise(() => undefined);
    const sendMessage = jest.fn((options: any) => {
      capturedSignal = options.signal;
      return work;
    });
    const { session } = setup({});
    (session as any).dependencies.sendMessage = sendMessage;
    await session.start();
    const peer = FakePeerConnection.instances[0];
    const stream = await rtc.mediaDevices.getUserMedia.mock.results[0].value;
    configure(peer.channel);
    finishSpeech(peer.channel, 'call_pending', 'Pending work');
    await Promise.resolve();

    session.close();
    session.close();

    expect(capturedSignal?.aborted).toBe(true);
    expect(stream.track.stop).toHaveBeenCalledTimes(1);
    expect(peer.channel.close).toHaveBeenCalledTimes(1);
    expect(peer.close).toHaveBeenCalledTimes(1);
  });

  it('cleans up the microphone and peer when session setup fails', async () => {
    const { session, handlers } = setup();
    (session as any).dependencies.fetchImpl = jest.fn(async () =>
      new Response('unavailable', { status: 503 }),
    );

    await expect(session.start()).rejects.toThrow('Live voice session failed');

    const peer = FakePeerConnection.instances[0];
    const stream = await rtc.mediaDevices.getUserMedia.mock.results[0].value;
    expect(stream.track.stop).toHaveBeenCalled();
    expect(peer.close).toHaveBeenCalled();
    expect(handlers.onError).toHaveBeenCalled();
  });

  it('preserves a daily voice limit response when closing failed session setup', async () => {
    const { session, handlers } = setup();
    (session as any).dependencies.fetchImpl = jest.fn(async () => new Response(
      JSON.stringify({ code: 'limit', error: 'voice_fair_use_exceeded' }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    ));

    await expect(session.start()).rejects.toThrow('voice_fair_use_exceeded');
    expect(handlers.onError).toHaveBeenCalledWith(expect.objectContaining({
      message: 'voice_fair_use_exceeded',
    }));
    expect(FakePeerConnection.instances[0].close).toHaveBeenCalled();
  });
});
