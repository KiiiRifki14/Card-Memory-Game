import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VoiceChatManager } from '../public/js/core/voiceChat.js';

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
