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
