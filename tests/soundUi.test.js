import test from 'node:test';
import assert from 'node:assert/strict';
import { sound } from '../public/js/core/sound.js';

test('UI sound starts enabled with no saved volume and preserves an explicit zero', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let savedVolume = null;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => key === 'meja-main-sfx-vol' ? savedVolume : null }
  });
  try {
    const fresh = await import('../public/js/core/sound.js?test-volume-fresh');
    assert.equal(fresh.sound.sfxVolume, 1);
    savedVolume = '0';
    const muted = await import('../public/js/core/sound.js?test-volume-zero');
    assert.equal(muted.sound.sfxVolume, 0);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});

test('SoundEffects exposes all UI, modal, notification, hover, and lobby SFX methods safely in Node', () => {
  const methods = [
    'playButtonClick',
    'playPrimaryAction',
    'playCancelClick',
    'playTabSwitch',
    'playGameSwitch',
    'playToggle',
    'playDropdownOpen',
    'playDropdownClose',
    'playSelectChange',
    'playSliderTick',
    'playInputFocus',
    'playCopy',
    'playModalOpen',
    'playModalClose',
    'playDrawerOpen',
    'playDrawerClose',
    'playToastInfo',
    'playSuccess',
    'playError',
    'playPlayerJoin',
    'playPlayerLeave',
    'playReadyToggle',
    'playMatchStart',
    'playTurnNotify',
    'playCountdownTick',
    'playVoiceToggle',
    'playConnect',
    'playDisconnect',
    'playCardHover',
    'playHoverTick',
    'playInvalidClick',
    'syncLobbyPresence',
    'clearLobbyPresence',
    'syncTurnState',
    'clearTurnState',
    'syncConnectionState',
    'initUiSounds',
    'markUiSfxHandled'
  ];

  for (const name of methods) {
    assert.equal(typeof sound[name], 'function', `Expected sound.${name} to be a function`);
    assert.doesNotThrow(() => sound[name](), `Calling sound.${name}() should not throw in Node`);
  }
});

test('markUiSfxHandled suppresses immediate duplicate global UI SFX', () => {
  sound.markUiSfxHandled();
  assert.equal(sound._wasRecentlyHandled(80), true);
});

test('syncLobbyPresence detects join, leave, join request, and ready toggle after initial snapshot', () => {
  const calls = [];
  const origJoin = sound.playPlayerJoin;
  const origLeave = sound.playPlayerLeave;
  const origReady = sound.playReadyToggle;
  const origInfo = sound.playToastInfo;
  sound.playPlayerJoin = () => calls.push('join');
  sound.playPlayerLeave = () => calls.push('leave');
  sound.playReadyToggle = (r) => calls.push(`ready:${r}`);
  sound.playToastInfo = () => calls.push('req');

  try {
    sound.clearLobbyPresence('test-room');
    sound.syncLobbyPresence('test-room', [{ id: 'p1', ready: false }], [], 'p1');
    assert.deepEqual(calls, []);

    sound.syncLobbyPresence(
      'test-room',
      [
        { id: 'p1', ready: false },
        { id: 'p2', ready: false }
      ],
      [],
      'p1'
    );
    assert.deepEqual(calls, ['join']);

    sound.syncLobbyPresence(
      'test-room',
      [
        { id: 'p1', ready: false },
        { id: 'p2', ready: true }
      ],
      [],
      'p1'
    );
    assert.deepEqual(calls, ['join', 'ready:true']);

    sound.syncLobbyPresence(
      'test-room',
      [
        { id: 'p1', ready: false },
        { id: 'p2', ready: true }
      ],
      [{ id: 'req1' }],
      'p1'
    );
    assert.deepEqual(calls, ['join', 'ready:true', 'req']);

    sound.syncLobbyPresence('test-room', [{ id: 'p1', ready: false }], [{ id: 'req1' }], 'p1');
    assert.deepEqual(calls, ['join', 'ready:true', 'req', 'leave']);
  } finally {
    sound.playPlayerJoin = origJoin;
    sound.playPlayerLeave = origLeave;
    sound.playReadyToggle = origReady;
    sound.playToastInfo = origInfo;
    sound.clearLobbyPresence('test-room');
  }
});

test('syncTurnState fires playTurnNotify on turn transition and countdown ticks at 3..1', () => {
  const calls = [];
  const origTurn = sound.playTurnNotify;
  const origTick = sound.playCountdownTick;
  sound.playTurnNotify = () => calls.push('turn');
  sound.playCountdownTick = (isFinal) => calls.push(`tick:${isFinal}`);
  sound._lastGameEndSfxAt = 0;

  try {
    sound.clearTurnState('test-match');
    sound.syncTurnState('test-match', false, 10);
    assert.deepEqual(calls, []);

    sound.syncTurnState('test-match', true, 10);
    sound.syncTurnState('test-match', true, 3);
    sound.syncTurnState('test-match', true, 3);
    sound.syncTurnState('test-match', true, 2);
    sound.syncTurnState('test-match', true, 1);
    assert.deepEqual(calls, ['turn', 'tick:false', 'tick:false', 'tick:true']);
  } finally {
    sound.playTurnNotify = origTurn;
    sound.playCountdownTick = origTick;
    sound.clearTurnState('test-match');
  }
});

test('syncConnectionState fires playDisconnect and playConnect on transitions', () => {
  const calls = [];
  const origConn = sound.playConnect;
  const origDisc = sound.playDisconnect;
  sound.playConnect = () => calls.push('connect');
  sound.playDisconnect = () => calls.push('disconnect');

  try {
    sound.syncConnectionState('test-conn', 'connected');
    sound.syncConnectionState('test-conn', 'reconnecting');
    sound.syncConnectionState('test-conn', 'connected');
    assert.deepEqual(calls, ['disconnect', 'connect']);
  } finally {
    sound.playConnect = origConn;
    sound.playDisconnect = origDisc;
  }
});

test('_withReadyContext resumes suspended AudioContext and runs synchronously when running', async () => {
  const origCtx = sound.ctx;
  const origMuted = sound.muted;
  const origVol = sound.sfxVolume;
  const origBgmMaster = sound.bgmMaster;
  const origBgmFilter = sound.bgmFilter;
  const hadWindow = 'window' in globalThis;
  const origWindow = globalThis.window;
  if (!hadWindow) {
    globalThis.window = {};
  }
  sound.muted = false;
  sound.sfxVolume = 1;
  const makeMockCtx = (state, resumeFn) => ({
    state,
    destination: {},
    createBiquadFilter: () => ({ type: '', frequency: { value: 0 }, Q: { value: 0 }, connect() {} }),
    createGain: () => ({ gain: { value: 0 }, connect() {} }),
    resume: resumeFn
  });

  try {
    let syncRan = false;
    sound.ctx = makeMockCtx('running', async () => {});
    sound._withReadyContext(() => {
      syncRan = true;
    });
    assert.equal(syncRan, true);

    let asyncRan = false;
    let resumeCalls = 0;
    const suspendedCtx = makeMockCtx('suspended', async () => {
      resumeCalls += 1;
      await Promise.resolve();
      suspendedCtx.state = 'running';
    });
    sound.ctx = suspendedCtx;
    sound._withReadyContext(() => {
      asyncRan = true;
    });
    assert.ok(resumeCalls >= 1);
    assert.equal(asyncRan, false);
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(asyncRan, true);
  } finally {
    sound.ctx = origCtx;
    sound.muted = origMuted;
    sound.sfxVolume = origVol;
    sound.bgmMaster = origBgmMaster;
    sound.bgmFilter = origBgmFilter;
    if (!hadWindow) {
      delete globalThis.window;
    } else {
      globalThis.window = origWindow;
    }
  }
});

test('_isDialogElement and _isDialogCurrentlyOpen support native <dialog> elements', () => {
  const closedDialog = { nodeType: 1, tagName: 'DIALOG', open: false };
  const openDialog = { nodeType: 1, tagName: 'DIALOG', open: true };
  assert.equal(sound._isDialogElement(closedDialog), true);
  assert.equal(sound._isDialogCurrentlyOpen(closedDialog), false);
  assert.equal(sound._isDialogCurrentlyOpen(openDialog), true);
});

test('isGameplayMotionDisabled stays false under OS prefers-reduced-motion unless explicitly toggled', () => {
  const prevOverride = sound.reducedMotionOverride;
  const hadWindow = 'window' in globalThis;
  const origWindow = globalThis.window;
  try {
    globalThis.window = {
      matchMedia: () => ({ matches: true })
    };
    sound.reducedMotionOverride = null;
    assert.equal(sound.isReducedMotionPreferred(), true);
    assert.equal(sound.isGameplayMotionDisabled(), false);

    sound.reducedMotionOverride = true;
    assert.equal(sound.isGameplayMotionDisabled(), true);

    sound.reducedMotionOverride = false;
    assert.equal(sound.isGameplayMotionDisabled(), false);
  } finally {
    sound.reducedMotionOverride = prevOverride;
    if (!hadWindow) {
      delete globalThis.window;
    } else {
      globalThis.window = origWindow;
    }
  }
});

test('BGM unlock stays armed when play() rejects and disarms only after playback succeeds', async () => {
  const listeners = new Map();
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const prevAudio = Object.getOwnPropertyDescriptor(globalThis, 'Audio');
  const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  let shouldReject = true;
  let playCalls = 0;
  class FakeAudio {
    constructor(src) {
      this.src = src;
      this.paused = true;
      this.volume = 1;
      this.error = null;
      this.handlers = {};
    }
    addEventListener(type, fn) {
      this.handlers[type] = fn;
    }
    play() {
      playCalls += 1;
      if (shouldReject) {
        this.paused = true;
        return Promise.reject(new Error('NotAllowedError'));
      }
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => null, setItem: () => {} }
  });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: FakeAudio });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      }
    }
  });

  try {
    const mod = await import('../public/js/core/sound.js?test-bgm-unlock-retry');
    const s = mod.sound;
    s.initAutoBgm();
    assert.equal(s.bgmUnlockListenersBound, true);

    // First gesture: play() rejects -> unlock listeners MUST remain armed
    for (const fn of [...(listeners.get('pointerdown') || [])]) fn({ isTrusted: true });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(playCalls, 1);
    assert.equal(s.bgmUnlockListenersBound, true);

    // Second gesture: play() resolves -> unlock listeners disarm
    shouldReject = false;
    for (const fn of [...(listeners.get('click') || [])]) fn({ isTrusted: true });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(playCalls, 2);
    assert.equal(s.bgmUnlockListenersBound, false);
  } finally {
    if (prevDocument) Object.defineProperty(globalThis, 'document', prevDocument);
    else delete globalThis.document;
    if (prevAudio) Object.defineProperty(globalThis, 'Audio', prevAudio);
    else delete globalThis.Audio;
    if (prevLocalStorage) Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
    else delete globalThis.localStorage;
  }
});

test('server serves MP3 audio with Accept-Ranges and HTTP 206 Partial Content', async () => {
  const { createAppServer } = await import('../server.js');
  const { RoomManager } = await import('../server/games/meja-memori/roomManager.js');
  const manager = new RoomManager();
  const server = createAppServer(manager, { disableRateLimit: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const res = await fetch(`${base}/assets/Audio/Afternoon_at_the_Oak_Desk.mp3?v=2`, {
      headers: { Range: 'bytes=0-1023' }
    });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('accept-ranges'), 'bytes');
    assert.match(res.headers.get('content-range') || '', /^bytes 0-1023\/\d+$/);
    const buf = await res.arrayBuffer();
    assert.equal(buf.byteLength, 1024);

    const invalid = await fetch(`${base}/assets/Audio/Afternoon_at_the_Oak_Desk.mp3?v=2`, {
      headers: { Range: 'bytes=999999999-' }
    });
    assert.equal(invalid.status, 416);
  } finally {
    manager.dispose();
    await new Promise((resolve) => server.close(resolve));
  }
});
