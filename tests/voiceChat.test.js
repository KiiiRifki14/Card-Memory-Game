import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VoiceChatManager } from '../public/js/core/voiceChat.js';
import { createAppServer } from '../server.js';

function simulateMicrophone(t, getUserMedia) {
  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia } } });
  globalThis.RTCPeerConnection = class {};
  t.after(() => {
    Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    delete globalThis.RTCPeerConnection;
  });
}

function createStream() {
  const track = new EventTarget();
  track.readyState = 'live';
  track.stop = () => { track.readyState = 'ended'; };
  return { track, getTracks: () => [track], getAudioTracks: () => [track] };
}

test('mic returns to off when room signaling is unavailable', async (t) => {
  const stream = createStream();
  simulateMicrophone(t, async () => stream);
  const notices = [];
  const voice = new VoiceChatManager({ onError: (message) => notices.push(message) });
  t.after(() => voice.reset());
  voice.setRoomContext('catur:ROOM', async () => ({ ok: false }));
  assert.equal(await voice.enableMic(), false);
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(voice.getState().micEnabled, false);
  assert.match(notices[0], /belum tersambung/);
});

test('permission arriving after leaving the room releases the track', async (t) => {
  const stream = createStream();
  let allowMicrophone;
  const permission = new Promise((resolve) => { allowMicrophone = resolve; });
  simulateMicrophone(t, () => permission);
  const voice = new VoiceChatManager();
  t.after(() => voice.reset());
  voice.setRoomContext('uno-klasik:ROOM', async () => ({ ok: true }));
  const enabling = voice.enableMic();
  voice.reset();
  allowMicrophone(stream);
  assert.equal(await enabling, false);
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(voice.getState().micEnabled, false);
});

test('muting the room speakers preserves the local mic and remote stream', () => {
  const voice = new VoiceChatManager();
  const remoteStream = {};
  const audioEl = { muted: false, srcObject: remoteStream };
  voice.micEnabled = true;
  voice.peers.set('friend', { audioEl, activeMic: true });

  voice.setPeerAudioEnabled(false);
  assert.equal(audioEl.muted, true);
  assert.equal(voice.getState().micEnabled, true);
  assert.equal(audioEl.srcObject, remoteStream);
  assert.equal(voice.getState().activePeers.length, 1);

  voice.setPeerAudioEnabled(true);
  assert.equal(audioEl.muted, false);
});

test('mic can be toggled directly while incoming audio stays muted', async (t) => {
  const stream = createStream();
  let permissionRequests = 0;
  simulateMicrophone(t, async () => {
    permissionRequests += 1;
    return stream;
  });
  const voice = new VoiceChatManager();
  t.after(() => voice.reset());
  voice.setRoomContext('sambung-kata:ROOM', async () => ({ ok: true }));
  voice.setPeerAudioEnabled(false);

  await voice.toggleMic();
  assert.equal(permissionRequests, 1);
  assert.equal(voice.getState().micEnabled, true);
  assert.equal(voice.getState().peerAudioEnabled, false);

  await voice.toggleMic();
  assert.equal(voice.getState().micEnabled, false);
  assert.equal(stream.track.readyState, 'ended');
  assert.equal(voice.getState().peerAudioEnabled, false);
});

test('enableMic falls back to plain audio:true when constrained audio fails with OverconstrainedError', async (t) => {
  const stream = createStream();
  let attempts = 0;
  simulateMicrophone(t, async (constraints) => {
    attempts += 1;
    if (typeof constraints?.audio === 'object') {
      const err = new Error('Overconstrained');
      err.name = 'OverconstrainedError';
      throw err;
    }
    return stream;
  });
  const voice = new VoiceChatManager();
  t.after(() => voice.reset());
  voice.setRoomContext('catur:FALLBACK', async () => ({ ok: true }));

  assert.equal(await voice.enableMic(), true);
  assert.equal(attempts, 2);
  assert.equal(voice.getState().micEnabled, true);
});

test('GET /api/voice/ice returns static TURN credentials and hasTurn=true when configured', async (t) => {
  const origUrls = process.env.TURN_URLS;
  const origUser = process.env.TURN_USERNAME;
  const origCred = process.env.TURN_CREDENTIAL;
  const origSecret = process.env.TURN_SHARED_SECRET;
  delete process.env.TURN_SHARED_SECRET;
  process.env.TURN_URLS = 'turn:relay.example.com:443?transport=tcp,turns:relay.example.com:443?transport=tcp';
  process.env.TURN_USERNAME = 'demo-user';
  process.env.TURN_CREDENTIAL = 'demo-pass';

  const server = createAppServer({ disableRateLimit: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (origUrls === undefined) delete process.env.TURN_URLS; else process.env.TURN_URLS = origUrls;
    if (origUser === undefined) delete process.env.TURN_USERNAME; else process.env.TURN_USERNAME = origUser;
    if (origCred === undefined) delete process.env.TURN_CREDENTIAL; else process.env.TURN_CREDENTIAL = origCred;
    if (origSecret === undefined) delete process.env.TURN_SHARED_SECRET; else process.env.TURN_SHARED_SECRET = origSecret;
  });

  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/voice/ice`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.hasTurn, true);
  const turnEntry = body.iceServers.find((s) => s.username === 'demo-user');
  assert.ok(turnEntry);
  assert.equal(turnEntry.credential, 'demo-pass');
  assert.equal(turnEntry.urls.length, 2);
});

test('_attemptIceRestart sends an iceRestart offer to recover dropped cross-network peer', async (t) => {
  const sent = [];
  const voice = new VoiceChatManager();
  t.after(() => voice.reset());
  voice.setRoomContext('uno-klasik:ICE', async (sig) => {
    sent.push(sig);
    return { ok: true };
  });
  voice.iceExpiresAt = Date.now() + 60_000;

  let restartCalled = false;
  const fakePc = {
    connectionState: 'disconnected',
    signalingState: 'stable',
    localDescription: null,
    restartIce() {
      restartCalled = true;
    },
    async createOffer(opts) {
      assert.equal(opts?.iceRestart, true);
      return { type: 'offer', sdp: 'v=0-restart' };
    },
    async setLocalDescription(desc) {
      this.localDescription = desc;
    }
  };
  const entry = { pc: fakePc, iceRestarts: 0, disconnectTimer: null };
  voice.peers.set('peer-2', entry);

  const ok = await voice._attemptIceRestart('peer-2', entry);
  assert.equal(ok, true);
  assert.equal(restartCalled, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, 'offer');
  assert.equal(sent[0].toPeer, 'peer-2');
  assert.equal(sent[0].data.sdp.sdp, 'v=0-restart');
});
