const STORAGE_KEY = 'meja-memori-muted';
const MUSIC_MUTED_KEY = 'meja-main-music-muted';
const SFX_VOLUME_KEY = 'meja-main-sfx-vol';
const REDUCED_MOTION_KEY = 'meja-main-reduced-motion';
const BGM_PLAYLIST = [
  '/assets/Audio/Afternoon_at_the_Oak_Desk.mp3?v=2',
  '/assets/Audio/Coffee_and_Hardcover.mp3?v=2',
  '/assets/Audio/Lazy_Porch_Swing.mp3?v=2',
  '/assets/Audio/Midnight_Desk_Lamp.mp3?v=2',
  '/assets/Audio/Where_the_Water_Rests.mp3?v=2'
];

// Warm lo-fi / cozy tabletop chord progression (fallback if MP3 fails)
const CHORD_PROGRESSION = [
  { bass: 87.31, pad: [174.61, 220.0, 261.63, 329.63], melody: [523.25, 440.0, 392.0, 440.0] },
  { bass: 82.41, pad: [164.81, 196.0, 246.94, 293.66], melody: [493.88, 392.0, 440.0, 329.63] },
  { bass: 73.42, pad: [146.83, 174.61, 220.0, 261.63, 329.63], melody: [440.0, 523.25, 587.33, 523.25] },
  { bass: 65.41, pad: [130.81, 164.81, 196.0, 246.94, 293.66], melody: [392.0, 440.0, 329.63, 293.66] }
];

const BGM_BASE_VOLUME = 0.24;
const BGM_DUCKED_VOLUME = 0.075;
const BGM_VOICE_DIP_VOLUME = 0.022;
const BEAT_MS = 820; // ~73 BPM chill tempo

const UNO_VOICE_FILES = Object.freeze({
  uno: 'assets/Audio/uno/uno.mp3',
  skip: 'assets/Audio/uno/skip.mp3',
  reverse: 'assets/Audio/uno/reverse.mp3',
  wild: 'assets/Audio/uno/wild.mp3',
  caught: 'assets/Audio/uno/caught.mp3',
  plus2: 'assets/Audio/uno/plus2.mp3',
  plus4: 'assets/Audio/uno/plus4.mp3',
  plus6: 'assets/Audio/uno/plus6.mp3',
  plus8: 'assets/Audio/uno/plus8.mp3',
  plus10: 'assets/Audio/uno/plus10.mp3',
  plus12: 'assets/Audio/uno/plus12.mp3',
  plus14: 'assets/Audio/uno/plus14.mp3',
  plus16: 'assets/Audio/uno/plus16.mp3',
  plus18: 'assets/Audio/uno/plus18.mp3',
  plus20: 'assets/Audio/uno/plus20.mp3',
  plus22: 'assets/Audio/uno/plus22.mp3',
  plus24: 'assets/Audio/uno/plus24.mp3',
  plus25: 'assets/Audio/uno/plus25.mp3'
});

const UNO_PLUS_VOICE_AMOUNTS = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 25];

function resolveUnoPlusVoiceKey(amount) {
  const num = Math.max(2, Math.min(25, Math.round(Number(amount) || 2)));
  if (UNO_VOICE_FILES[`plus${num}`]) return `plus${num}`;
  let best = 2;
  let bestDiff = Infinity;
  for (const candidate of UNO_PLUS_VOICE_AMOUNTS) {
    const diff = Math.abs(candidate - num);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = candidate;
    }
  }
  return `plus${best}`;
}

class SoundEffects {
  constructor() {
    this.ctx = null;
    this.bgmMaster = null;
    this.bgmFilter = null;
    this.bgmAudio = null;
    this.bgmTrackIndex = 0;
    this.bgmFailedTracks = new Set();
    this.bgmAudioFailed = false;
    this.bgmRunning = false;
    this.bgmDucked = false;
    this.bgmVoiceDipActive = false;
    this.bgmVoiceDipTimer = null;
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.autoStartBound = false;
    this.bgmUnlockListenersBound = false;
    this._bgmUnlockHandler = null;
    this.voiceBuffers = new Map();
    this.voiceLoading = new Map();
    this.activeVoiceSource = null;
    this.activeVoiceAudio = null;
    this.pausedByVisibility = false;
    this._lastExplicitSfxAt = 0;
    this._lastModalSfxAt = 0;
    this._lastGameEndSfxAt = 0;
    this._lastSliderTickAt = 0;
    this._lastHoverAt = 0;
    this._lastUiHoverAt = 0;
    this._uiSoundsBound = false;
    this._uiModalObserver = null;
    this._dialogOpenStates = new WeakMap();
    this._lobbySnapshots = new Map();
    this._turnSnapshots = new Map();
    this._connSnapshots = new Map();

    try {
      this.muted = localStorage.getItem(STORAGE_KEY) === 'true';
      this.musicMuted = (localStorage.getItem(MUSIC_MUTED_KEY) ?? String(this.muted)) === 'true';
    } catch {
      this.muted = false;
      this.musicMuted = false;
    }

    try {
      const savedVol = localStorage.getItem(SFX_VOLUME_KEY);
      const rawVol = savedVol === null || savedVol === '' ? 1 : Number(savedVol);
      this.sfxVolume = Number.isFinite(rawVol) ? Math.max(0, Math.min(1, rawVol)) : 1.0;
    } catch {
      this.sfxVolume = 1.0;
    }

    try {
      const rm = localStorage.getItem(REDUCED_MOTION_KEY);
      this.reducedMotionOverride = rm === 'true' ? true : rm === 'false' ? false : null;
    } catch {
      this.reducedMotionOverride = null;
    }
  }

  getSfxVolume() {
    return this.sfxVolume;
  }

  setSfxVolume(vol) {
    const num = Number(vol);
    this.sfxVolume = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 1.0;
    try {
      localStorage.setItem(SFX_VOLUME_KEY, String(this.sfxVolume));
    } catch {
      // Ignore storage errors
    }
    this._applyBgmVolume(0.18);
    return this.sfxVolume;
  }

  isReducedMotionPreferred() {
    if (this.reducedMotionOverride !== null) {
      return this.reducedMotionOverride;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  }

  // Gameplay readability animations (dice tumble, pawn hops, piece slides, card flips)
  // stay active even if the OS has desktop visual-effects off, unless the player
  // explicitly toggles "Kurangi Animasi" inside Meja Main.
  isGameplayMotionDisabled() {
    return this.reducedMotionOverride === true;
  }

  setReducedMotion(flag) {
    this.reducedMotionOverride = flag === null || flag === undefined ? null : Boolean(flag);
    try {
      if (this.reducedMotionOverride === null) {
        localStorage.removeItem(REDUCED_MOTION_KEY);
      } else {
        localStorage.setItem(REDUCED_MOTION_KEY, String(this.reducedMotionOverride));
      }
    } catch {
      // Ignore storage errors
    }
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.classList.toggle('is-reduced-motion', this.isReducedMotionPreferred());
    }
    return this.isReducedMotionPreferred();
  }

  _currentBgmVolume() {
    if (this.musicMuted) return 0;
    const scale = 0.25 + 0.75 * this.sfxVolume;
    if (this.bgmVoiceDipActive) return BGM_VOICE_DIP_VOLUME * scale;
    return (this.bgmDucked ? BGM_DUCKED_VOLUME : BGM_BASE_VOLUME) * scale;
  }

  _applyBgmVolume(timeConstant = 0.22) {
    const target = this._currentBgmVolume();
    if (this.bgmAudio && !this.bgmAudioFailed) {
      this.bgmAudio.volume = target;
    }
    if (!this.ctx || !this.bgmMaster || !this.bgmRunning || this.muted) return;
    const now = this.ctx.currentTime;
    this.bgmMaster.gain.cancelScheduledValues(now);
    this.bgmMaster.gain.setTargetAtTime(Math.max(0.0001, target), now, timeConstant);
  }

  _dipBgmForVoice(durationMs = 1050) {
    if (this.muted) return;
    this.bgmVoiceDipActive = true;
    this._applyBgmVolume(0.06);
    if (this.bgmVoiceDipTimer) {
      clearTimeout(this.bgmVoiceDipTimer);
    }
    this.bgmVoiceDipTimer = setTimeout(() => {
      this.bgmVoiceDipTimer = null;
      this.bgmVoiceDipActive = false;
      this._applyBgmVolume(0.28);
    }, Math.max(450, durationMs));
  }

  _armBgmUnlockListeners() {
    if (this.bgmUnlockListenersBound || typeof document === 'undefined') return;
    this.bgmUnlockListenersBound = true;
    const events = ['pointerdown', 'pointerup', 'click', 'touchend', 'keydown'];
    const handler = () => {
      if (!this.muted) {
        this._ensureContext();
      }
      if (this.musicMuted) {
        this._disarmBgmUnlockListeners();
        return;
      }
      if (this.pausedByVisibility) return;
      this.startBgm();
    };
    this._bgmUnlockHandler = handler;
    for (const evt of events) {
      document.addEventListener(evt, handler, true);
    }
  }

  _disarmBgmUnlockListeners() {
    if (!this.bgmUnlockListenersBound || !this._bgmUnlockHandler || typeof document === 'undefined') return;
    const events = ['pointerdown', 'pointerup', 'click', 'touchend', 'keydown'];
    for (const evt of events) {
      document.removeEventListener(evt, this._bgmUnlockHandler, true);
    }
    this.bgmUnlockListenersBound = false;
    this._bgmUnlockHandler = null;
  }

  _playCurrentBgmTrack() {
    if (!this.bgmAudio || this.bgmAudioFailed || !this.bgmRunning || this.musicMuted || this.pausedByVisibility) return;
    if (this.bgmAudio.error) {
      this.bgmAudio.src = BGM_PLAYLIST[this.bgmTrackIndex];
      try {
        this.bgmAudio.load();
      } catch {
        // Ignore load errors
      }
    }
    this.bgmAudio.volume = this._currentBgmVolume();
    const playPromise = this.bgmAudio.play();
    if (playPromise && typeof playPromise.then === 'function') {
      playPromise
        .then(() => {
          if (this.bgmAudio && !this.bgmAudio.paused) {
            this._disarmBgmUnlockListeners();
          }
        })
        .catch(() => {
          // Autoplay or transient media load rejected — keep gesture unlock armed for next tap/click.
          this._armBgmUnlockListeners();
        });
    } else if (!this.bgmAudio.paused) {
      this._disarmBgmUnlockListeners();
    }
  }

  _advanceBgmTrack() {
    if (!this.bgmAudio || this.bgmAudioFailed) return;
    this.bgmTrackIndex = (this.bgmTrackIndex + 1) % BGM_PLAYLIST.length;
    this.bgmAudio.src = BGM_PLAYLIST[this.bgmTrackIndex];
    this.bgmAudio.currentTime = 0;
    this._playCurrentBgmTrack();
  }

  _ensureBgmAudio() {
    if (this.bgmAudioFailed || typeof Audio === 'undefined') return null;
    if (!this.bgmAudio) {
      const audio = new Audio(BGM_PLAYLIST[this.bgmTrackIndex]);
      audio.loop = false;
      audio.preload = 'metadata';
      audio.volume = this.bgmDucked ? BGM_DUCKED_VOLUME : BGM_BASE_VOLUME;

      audio.addEventListener('ended', () => {
        this._advanceBgmTrack();
      });

      audio.addEventListener('error', () => {
        this.bgmFailedTracks.add(this.bgmTrackIndex);
        if (this.bgmFailedTracks.size >= BGM_PLAYLIST.length) {
          this.bgmAudioFailed = true;
          if (this.bgmRunning && !this.musicMuted && !this.pausedByVisibility) {
            this._startSynthBgm();
          }
          return;
        }
        this._advanceBgmTrack();
      });

      this.bgmAudio = audio;
    }
    return this.bgmAudio;
  }

  _ensureContext() {
    if (this.muted || typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.bgmMaster && this.ctx) {
      this.bgmFilter = this.ctx.createBiquadFilter();
      this.bgmFilter.type = 'lowpass';
      this.bgmFilter.frequency.value = 1650;
      this.bgmFilter.Q.value = 0.6;

      this.bgmMaster = this.ctx.createGain();
      this.bgmMaster.gain.value = 0.0001;

      this.bgmFilter.connect(this.bgmMaster);
      this.bgmMaster.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  _withReadyContext(callback) {
    const ctx = this._ensureContext();
    if (!ctx || this.sfxVolume <= 0.001) return;
    if (!ctx.state || ctx.state === 'running') {
      callback(ctx);
      return;
    }
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      const scheduledAt = this._nowMs();
      ctx
        .resume()
        .then(() => {
          if (!this.muted && ctx.state === 'running' && this._nowMs() - scheduledAt < 700) {
            callback(ctx);
          }
        })
        .catch(() => {});
    }
  }

  initAutoBgm() {
    this.initUiSounds();
    if (this.autoStartBound || typeof document === 'undefined') return;
    this.autoStartBound = true;
    this._armBgmUnlockListeners();
  }

  setBgmDucked(ducked) {
    this.bgmDucked = Boolean(ducked);
    this._applyBgmVolume(0.24);
  }

  async _loadVoiceBuffer(key) {
    const url = UNO_VOICE_FILES[key];
    if (!url || typeof fetch === 'undefined') return null;
    if (this.voiceBuffers.has(key)) return this.voiceBuffers.get(key);
    if (this.voiceLoading.has(key)) return this.voiceLoading.get(key);

    const ctx = this._ensureContext();
    if (!ctx) return null;

    const task = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => ctx.decodeAudioData(buf))
      .then((decoded) => {
        this.voiceBuffers.set(key, decoded);
        this.voiceLoading.delete(key);
        return decoded;
      })
      .catch(() => {
        this.voiceLoading.delete(key);
        return null;
      });

    this.voiceLoading.set(key, task);
    return task;
  }

  preloadUnoVoices() {
    if (this.muted) return;
    const priority = ['uno', 'skip', 'reverse', 'wild', 'caught', 'plus2', 'plus4', 'plus6', 'plus8', 'plus10', 'plus25'];
    for (const key of priority) {
      this._loadVoiceBuffer(key);
    }
  }

  _stopActiveVoice() {
    if (this.activeVoiceSource) {
      try {
        this.activeVoiceSource.stop();
      } catch {
        // Already ended
      }
      this.activeVoiceSource = null;
    }
    if (this.activeVoiceAudio) {
      try {
        this.activeVoiceAudio.pause();
        this.activeVoiceAudio.currentTime = 0;
      } catch {
        // Ignore
      }
      this.activeVoiceAudio = null;
    }
  }

  _playVoiceFallback(url, volume = 0.98) {
    if (this.muted || typeof Audio === 'undefined') return;
    this._stopActiveVoice();
    const audio = new Audio(url);
    audio.volume = Math.min(1, Math.max(0.1, volume));
    this.activeVoiceAudio = audio;
    this._dipBgmForVoice(1050);
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  }

  playUnoVoice(key, { gain = 1.18 } = {}) {
    if (this.muted) return;
    this.markUiSfxHandled();
    const url = UNO_VOICE_FILES[key];
    if (!url) return;

    const ctx = this._ensureContext();
    const cached = this.voiceBuffers.get(key);
    if (ctx && cached) {
      this._stopActiveVoice();
      const src = ctx.createBufferSource();
      src.buffer = cached;
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(gain, ctx.currentTime);
      src.connect(amp);
      amp.connect(ctx.destination);
      this.activeVoiceSource = src;
      src.onended = () => {
        if (this.activeVoiceSource === src) {
          this.activeVoiceSource = null;
        }
      };
      this._dipBgmForVoice(Math.max(700, Math.round(cached.duration * 1000) + 180));
      src.start(ctx.currentTime);
      return;
    }

    // Play immediately via HTMLAudio while also warming the Web Audio buffer for next time
    this._playVoiceFallback(url, 1.0);
    if (ctx) {
      this._loadVoiceBuffer(key);
    }
  }

  startBgm() {
    if (this.musicMuted || this.pausedByVisibility) return;
    this.bgmRunning = true;

    const audio = this._ensureBgmAudio();
    if (audio && !this.bgmAudioFailed) {
      this._playCurrentBgmTrack();
      return;
    }
    this._startSynthBgm();
  }

  _startSynthBgm() {
    if (this.musicMuted || this.muted || !this.bgmRunning) return;
    const ctx = this._ensureContext();
    if (!ctx || !this.bgmMaster) return;

    const now = ctx.currentTime;
    const target = this.bgmDucked ? BGM_DUCKED_VOLUME : BGM_BASE_VOLUME;
    this.bgmMaster.gain.cancelScheduledValues(now);
    this.bgmMaster.gain.setTargetAtTime(target, now, 0.6);

    if (this.bgmTimer) return;

    const tick = () => {
      if (!this.bgmRunning || this.muted || !this.ctx || !this.bgmFilter) return;
      if (this.ctx.state !== 'running') {
        this.ctx.resume().catch(() => {});
        return;
      }
      this._scheduleChillStep(this.bgmStep);
      this.bgmStep = (this.bgmStep + 1) % (CHORD_PROGRESSION.length * 4);
    };

    tick();
    this.bgmTimer = setInterval(tick, BEAT_MS);
  }

  stopBgm() {
    this.bgmRunning = false;
    if (this.bgmAudio) {
      try {
        this.bgmAudio.pause();
      } catch {
        // Ignore media pause error
      }
    }
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    if (this.ctx && this.bgmMaster) {
      const now = this.ctx.currentTime;
      this.bgmMaster.gain.cancelScheduledValues(now);
      this.bgmMaster.gain.setTargetAtTime(0.0001, now, 0.12);
    }
  }

  pauseForBackground() {
    this.pausedByVisibility = true;
    this._stopActiveVoice();
    if (this.bgmVoiceDipTimer) {
      clearTimeout(this.bgmVoiceDipTimer);
      this.bgmVoiceDipTimer = null;
    }
    this.bgmVoiceDipActive = false;
    if (this.bgmAudio) {
      try {
        this.bgmAudio.pause();
      } catch {
        // Ignore media pause error
      }
    }
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    if (this.ctx && this.ctx.state === 'running' && typeof this.ctx.suspend === 'function') {
      this.ctx.suspend().catch(() => {});
    }
  }

  resumeFromBackground() {
    if (!this.pausedByVisibility) return;
    this.pausedByVisibility = false;

    if (!this.muted && this.ctx && this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.bgmRunning) return;

    if (this.bgmAudio && !this.bgmAudioFailed) {
      this._playCurrentBgmTrack();
    } else if (this.bgmAudioFailed) {
      this._startSynthBgm();
    }
  }

  _scheduleChillStep(step) {
    const ctx = this.ctx;
    if (!ctx || !this.bgmFilter) return;

    const barIndex = Math.floor(step / 4) % CHORD_PROGRESSION.length;
    const beatInBar = step % 4;
    const chord = CHORD_PROGRESSION[barIndex];
    const now = ctx.currentTime + 0.03;
    const barDuration = (BEAT_MS * 4) / 1000;

    // Beat 0 of each bar: warm Rhodes pad chord + deep soft bass
    if (beatInBar === 0) {
      this._bgmVoice(chord.bass, now, barDuration * 0.96, {
        type: 'sine',
        gain: 0.22,
        attack: 0.14,
        release: 0.65
      });

      chord.pad.forEach((freq, idx) => {
        this._bgmVoice(freq, now + idx * 0.035, barDuration * 0.95, {
          type: 'triangle',
          gain: 0.055,
          attack: 0.22,
          release: 0.85,
          detune: (idx % 2 === 0 ? -3 : 3)
        });
      });
    }

    // Gentle wooden kalimba / Rhodes melody note on beats 0, 1, 2, or 3
    const noteFreq = chord.melody[beatInBar];
    if (noteFreq && (beatInBar === 0 || beatInBar === 2 || (beatInBar === 3 && barIndex % 2 === 1))) {
      const offset = beatInBar === 2 ? 0.14 : 0.04;
      this._bgmVoice(noteFreq, now + offset, 0.95, {
        type: 'sine',
        gain: 0.062,
        attack: 0.03,
        release: 0.72
      });
    }

    // Subtle soft bass pickup on beat 2
    if (beatInBar === 2) {
      this._bgmVoice(chord.bass * 1.5, now + 0.06, 0.7, {
        type: 'sine',
        gain: 0.075,
        attack: 0.08,
        release: 0.45
      });
    }
  }

  _bgmVoice(freq, start, duration, { type = 'sine', gain = 0.06, attack = 0.06, release = 0.5, detune = 0 } = {}) {
    const ctx = this.ctx;
    if (!ctx || !this.bgmFilter) return;

    const osc = ctx.createOscillator();
    const amp = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (detune) osc.detune.setValueAtTime(detune, start);

    const peakTime = start + Math.min(attack, duration * 0.45);
    const endTime = start + duration;
    const releaseStart = Math.max(peakTime + 0.02, endTime - release);

    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.linearRampToValueAtTime(gain, peakTime);
    amp.gain.setValueAtTime(gain * 0.82, releaseStart);
    amp.gain.exponentialRampToValueAtTime(0.0001, endTime);

    osc.connect(amp);
    amp.connect(this.bgmFilter);

    osc.start(start);
    osc.stop(endTime + 0.05);
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    try {
      localStorage.setItem(STORAGE_KEY, String(this.muted));
      localStorage.setItem(MUSIC_MUTED_KEY, String(this.musicMuted));
    } catch {
      // Ignore storage errors
    }
    if (this.muted) {
      this._stopActiveVoice();
      if (this.bgmVoiceDipTimer) {
        clearTimeout(this.bgmVoiceDipTimer);
        this.bgmVoiceDipTimer = null;
      }
      this.bgmVoiceDipActive = false;
      this._applyBgmVolume();
    }
  }

  setMusicMuted(muted) {
    this.musicMuted = Boolean(muted);
    try {
      localStorage.setItem(MUSIC_MUTED_KEY, String(this.musicMuted));
    } catch {
      // Storage may be unavailable in private browsing.
    }
    if (this.musicMuted) this.stopBgm();
    else this.startBgm();
  }

  toggleMute() {
    if (this.muted) {
      this.setMuted(false);
      this.playToggle(true);
    } else {
      this.playToggle(false);
      this.setMuted(true);
    }
    return this.muted;
  }

  _nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  }

  markUiSfxHandled() {
    this._lastExplicitSfxAt = this._nowMs();
  }

  _wasRecentlyHandled(windowMs = 80) {
    return this._nowMs() - this._lastExplicitSfxAt < windowMs;
  }

  _markGameEndSfx() {
    this._lastGameEndSfxAt = this._nowMs();
    this.markUiSfxHandled();
  }

  _tone(freq, duration, { type = 'sine', gain = 0.08, delay = 0, markHandled = true } = {}) {
    if (markHandled) this.markUiSfxHandled();
    this._withReadyContext((ctx) => {
      const scaledGain = Math.max(0.0005, gain * this.sfxVolume);
      const start = ctx.currentTime + delay;
      const attackEnd = start + Math.min(0.004, duration * 0.22);
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, start);

      amp.gain.setValueAtTime(0.0001, start);
      amp.gain.linearRampToValueAtTime(scaledGain, attackEnd);
      amp.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(duration, 0.014));

      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.025);
    });
  }

  _glide(startFreq, endFreq, duration, { type = 'triangle', gain = 0.09, delay = 0, filterFreq = 0, markHandled = true } = {}) {
    if (markHandled) this.markUiSfxHandled();
    this._withReadyContext((ctx) => {
      const scaledGain = Math.max(0.0005, gain * this.sfxVolume);
      const start = ctx.currentTime + delay;
      const attackEnd = start + Math.min(0.004, duration * 0.22);
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, startFreq), start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + Math.max(duration, 0.014));

      amp.gain.setValueAtTime(0.0001, start);
      amp.gain.linearRampToValueAtTime(scaledGain, attackEnd);
      amp.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(duration, 0.014));

      if (filterFreq > 0) {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(filterFreq, start);
        osc.connect(filter);
        filter.connect(amp);
      } else {
        osc.connect(amp);
      }
      amp.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.03);
    });
  }

  _noiseBurst(duration, { gain = 0.045, delay = 0, freq = 1400, q = 1.2, markHandled = true } = {}) {
    if (markHandled) this.markUiSfxHandled();
    this._withReadyContext((ctx) => {
      const scaledGain = Math.max(0.0005, gain * this.sfxVolume);
      const start = ctx.currentTime + delay;
      const sampleCount = Math.max(128, Math.floor(ctx.sampleRate * duration));
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i += 1) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.45));
      }

      const src = ctx.createBufferSource();
      src.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(freq, start);
      filter.Q.setValueAtTime(q, start);

      const amp = ctx.createGain();
      amp.gain.setValueAtTime(scaledGain, start);
      amp.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(duration, 0.014));

      src.connect(filter);
      filter.connect(amp);
      amp.connect(ctx.destination);
      src.start(start);
      src.stop(start + duration + 0.02);
    });
  }

  playFlip() {
    this._tone(340, 0.08, { type: 'triangle', gain: 0.05 });
  }

  playMatch(streak = 1) {
    const base = 440 + Math.min(streak - 1, 5) * 45;
    this._tone(base, 0.14, { type: 'sine', gain: 0.075, delay: 0 });
    this._tone(base * 1.25, 0.2, { type: 'sine', gain: 0.075, delay: 0.08 });
  }

  playMismatch() {
    this._tone(240, 0.13, { type: 'triangle', gain: 0.06, delay: 0 });
    this._tone(195, 0.16, { type: 'triangle', gain: 0.055, delay: 0.09 });
  }

  playTimeout() {
    this._tone(210, 0.14, { type: 'triangle', gain: 0.065, delay: 0 });
    this._tone(165, 0.22, { type: 'triangle', gain: 0.065, delay: 0.11 });
  }

  playSurrender() {
    this._markGameEndSfx();
    this._tone(330, 0.14, { type: 'triangle', gain: 0.065, delay: 0 });
    this._tone(262, 0.16, { type: 'triangle', gain: 0.065, delay: 0.1 });
    this._tone(196, 0.24, { type: 'triangle', gain: 0.065, delay: 0.21 });
  }

  playSkill() {
    this._tone(523.25, 0.11, { type: 'sine', gain: 0.07, delay: 0 });
    this._tone(659.25, 0.16, { type: 'sine', gain: 0.07, delay: 0.06 });
  }

  playWin() {
    this._markGameEndSfx();
    const notes = [392, 493.88, 587.33, 783.99];
    notes.forEach((freq, idx) => {
      this._tone(freq, 0.24, { type: 'sine', gain: 0.075, delay: idx * 0.09 });
    });
  }

  playCardSlide() {
    this._noiseBurst(0.055, { gain: 0.055, freq: 1850, q: 1.4 });
    this._glide(320, 210, 0.06, { type: 'triangle', gain: 0.055 });
  }

  playUnoSkip() {
    // Spoken "SKIP!" callout + subtle punchy block stinger underneath
    this.playUnoVoice('skip', { gain: 1.2 });
    this._glide(480, 260, 0.1, { type: 'triangle', gain: 0.055, delay: 0 });
    this._noiseBurst(0.06, { gain: 0.035, delay: 0.02, freq: 950, q: 1.5 });
  }

  playUnoReverse() {
    // Spoken "REVERSE!" callout + energetic spin-swoosh stinger underneath
    this.playUnoVoice('reverse', { gain: 1.2 });
    this._noiseBurst(0.14, { gain: 0.045, delay: 0, freq: 1650, q: 1.0 });
    this._glide(280, 700, 0.13, { type: 'triangle', gain: 0.06, delay: 0 });
    this._glide(680, 390, 0.13, { type: 'triangle', gain: 0.05, delay: 0.1 });
  }

  playUnoWild() {
    // Spoken "WILD!" callout + crisp ascending shimmer underneath
    this.playUnoVoice('wild', { gain: 1.15 });
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((freq, idx) => {
      this._tone(freq, 0.11, { type: 'sine', gain: 0.045, delay: idx * 0.045 });
    });
  }

  playUnoPlus(amount = 2, { speak = true } = {}) {
    // Spoken "PLUS TWO!" .. "PLUS TWENTY FIVE!" + escalating bass impact underneath
    const amt = Math.max(2, Number(amount) || 2);
    const tier = amt >= 16 ? 4 : amt >= 10 ? 3 : amt >= 6 ? 2 : amt >= 4 ? 1 : 0;

    if (speak) {
      this.playUnoVoice(resolveUnoPlusVoiceKey(amt), { gain: 1.22 + tier * 0.03 });
    }

    // Deep impact thump underneath the announcer callout
    const bassStart = 155 + tier * 12;
    const bassEnd = Math.max(46, 62 - tier * 4);
    this._glide(bassStart, bassEnd, 0.22 + tier * 0.03, {
      type: 'triangle',
      gain: (speak ? 0.095 : 0.12) + tier * 0.012,
      delay: 0
    });

    if (!speak) {
      // Slower tactile card-draw riffle matching the slower draw flight cadence
      const burstCount = Math.min(8, Math.max(2, Math.ceil(amt / 2)));
      for (let i = 0; i < burstCount; i += 1) {
        this._noiseBurst(0.06, { gain: 0.048, delay: 0.06 + i * 0.135, freq: 1650 + i * 95, q: 1.3 });
      }
    } else if (tier >= 2) {
      // Extra power accent for Mega Plus (+6/+8/+10/+15/+25)
      this._noiseBurst(0.14, { gain: 0.045 + tier * 0.008, delay: 0.04, freq: 2050, q: 0.9 });
    }
  }

  playUnoCardDraw(count = 1) {
    const n = Math.min(6, Math.max(1, Number(count) || 1));
    for (let i = 0; i < n; i += 1) {
      const d = i * 0.14;
      this._noiseBurst(0.065, { gain: 0.055, delay: d, freq: 1750 + i * 90, q: 1.35 });
      this._glide(310 + i * 18, 220, 0.075, { type: 'triangle', gain: 0.045, delay: d });
    }
  }

  playUnoSkipEveryone() {
    // Spoken "SKIP!" + rapid triple descending shield blocks for full-table skip
    this.playUnoVoice('skip', { gain: 1.24 });
    [0, 0.095, 0.19].forEach((d, idx) => {
      this._glide(560 - idx * 65, 250 - idx * 25, 0.11, { type: 'triangle', gain: 0.065, delay: d });
      this._noiseBurst(0.055, { gain: 0.04, delay: d + 0.015, freq: 1100 + idx * 220, q: 1.4 });
    });
    this._tone(740, 0.16, { type: 'sine', gain: 0.05, delay: 0.25 });
  }

  playUnoDiscardAll(count = 2) {
    // Satisfying multi-card fan cascade + bright sweep chord
    const burstCount = Math.min(7, Math.max(2, Number(count) || 2));
    for (let i = 0; i < burstCount; i += 1) {
      const d = i * 0.055;
      this._noiseBurst(0.055, { gain: 0.055, delay: d, freq: 1500 + i * 165, q: 1.25 });
      this._glide(300 + i * 48, 420 + i * 55, 0.065, { type: 'triangle', gain: 0.04, delay: d });
    }
    const chordDelay = burstCount * 0.05;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      this._tone(freq, 0.18, { type: 'sine', gain: 0.052, delay: chordDelay + idx * 0.035 });
    });
  }

  playUnoReverseDraw4(total = 4) {
    // Energetic reverse spin-swoosh layered with +4 / stack total voiceover & thump
    this._noiseBurst(0.15, { gain: 0.05, delay: 0, freq: 1750, q: 1.0 });
    this._glide(260, 720, 0.12, { type: 'triangle', gain: 0.065, delay: 0 });
    this._glide(700, 340, 0.13, { type: 'triangle', gain: 0.055, delay: 0.09 });
    this.playUnoPlus(total, { speak: true });
  }

  playUnoRouletteStart() {
    // Crisp roulette spin clicks + shimmer when Roulette activates
    [0, 0.07, 0.15, 0.24].forEach((d, idx) => {
      this._tone(580 + idx * 85, 0.045, { type: 'triangle', gain: 0.055, delay: d });
      this._noiseBurst(0.03, { gain: 0.032, delay: d, freq: 2200 + idx * 140, q: 1.8 });
    });
    this._glide(380, 660, 0.18, { type: 'sine', gain: 0.045, delay: 0.12 });
  }

  playUnoRouletteTick(stepIndex = 0) {
    // Rising mechanical tick + card snap for each revealed card in the slow dig
    const pitch = Math.min(920, 480 + stepIndex * 42);
    this._noiseBurst(0.045, { gain: 0.052, delay: 0, freq: 1950 + Math.min(stepIndex, 8) * 110, q: 1.5 });
    this._tone(pitch, 0.055, { type: 'triangle', gain: 0.062, delay: 0 });
  }

  playUnoRouletteHit(count = 1) {
    // Dramatic match bell + low bass punch when target color finally appears
    this._tone(783.99, 0.16, { type: 'sine', gain: 0.075, delay: 0 });
    this._tone(1174.66, 0.26, { type: 'sine', gain: 0.07, delay: 0.06 });
    this._glide(175, 68, 0.22, { type: 'triangle', gain: 0.095, delay: 0.02 });
    if (count >= 4) {
      this._noiseBurst(0.11, { gain: 0.045, delay: 0.05, freq: 1650, q: 1.0 });
    }
  }

  playUnoSwap7() {
    // Unmistakable dual crossing whoosh + bright crystalline swap chime
    this._noiseBurst(0.16, { gain: 0.052, delay: 0, freq: 1550, q: 1.1 });
    this._glide(250, 760, 0.22, { type: 'triangle', gain: 0.072, delay: 0 });
    this._glide(780, 270, 0.22, { type: 'triangle', gain: 0.068, delay: 0.07 });
    this._tone(587.33, 0.14, { type: 'sine', gain: 0.065, delay: 0.2 });
    this._tone(880, 0.22, { type: 'sine', gain: 0.07, delay: 0.29 });
  }

  playUnoPass0() {
    // Full-table sweeping circular whirl + 5-note rotation arpeggio
    this._noiseBurst(0.24, { gain: 0.05, delay: 0, freq: 1350, q: 0.9 });
    this._glide(220, 620, 0.22, { type: 'sine', gain: 0.06, delay: 0 });
    this._glide(620, 310, 0.24, { type: 'sine', gain: 0.055, delay: 0.2 });
    [392, 493.88, 587.33, 783.99, 587.33].forEach((freq, idx) => {
      this._tone(freq, 0.13, { type: 'triangle', gain: 0.058, delay: 0.05 + idx * 0.075 });
    });
  }

  playUnoMercyEliminated() {
    // Dramatic No Mercy KO gong/buzzer + deep impact drop
    this._glide(235, 86, 0.34, { type: 'sawtooth', gain: 0.08, delay: 0, filterFreq: 760 });
    this._glide(125, 42, 0.42, { type: 'triangle', gain: 0.125, delay: 0.02 });
    this._noiseBurst(0.18, { gain: 0.065, delay: 0.02, freq: 880, q: 0.8 });
    this._tone(164.81, 0.32, { type: 'triangle', gain: 0.07, delay: 0.16 });
  }

  playActionCard(kind = 'skip') {
    if (kind === 'reverse') {
      this.playUnoReverse();
    } else if (kind === 'wild') {
      this.playUnoWild();
    } else {
      this.playUnoSkip();
    }
  }

  playPenaltyDraw(amount = 2) {
    this.playUnoPlus(amount, { speak: false });
  }

  playUnoCall() {
    // Spoken "UNO!" shout + bright celebratory brass fanfare underneath
    this.playUnoVoice('uno', { gain: 1.28 });
    const melody = [523.25, 659.25, 783.99, 1046.5];
    melody.forEach((freq, idx) => {
      const d = idx * 0.06;
      const dur = idx === melody.length - 1 ? 0.26 : 0.1;
      this._tone(freq, dur, { type: 'triangle', gain: 0.065, delay: d });
    });
  }

  playUnoCatch() {
    // Spoken "Caught! Plus two!" + sharp referee alert whistle
    this.playUnoVoice('caught', { gain: 1.2 });
    this._glide(920, 620, 0.1, { type: 'triangle', gain: 0.06, delay: 0 });
  }

  playUnoEmote(emoteId = 'mock') {
    if (emoteId === 'laugh') {
      this._glide(440, 620, 0.07, { type: 'sine', gain: 0.06, delay: 0 });
      this._glide(480, 680, 0.07, { type: 'sine', gain: 0.06, delay: 0.075 });
      this._glide(520, 740, 0.09, { type: 'sine', gain: 0.06, delay: 0.15 });
    } else if (emoteId === 'angry') {
      this._glide(210, 120, 0.16, { type: 'sawtooth', gain: 0.07, delay: 0, filterFreq: 800 });
    } else if (emoteId === 'sweat') {
      this._glide(640, 320, 0.16, { type: 'sine', gain: 0.065, delay: 0 });
    } else if (emoteId === 'clap') {
      this._noiseBurst(0.06, { gain: 0.065, delay: 0, freq: 1500, q: 0.9 });
      this._noiseBurst(0.07, { gain: 0.065, delay: 0.09, freq: 1600, q: 0.9 });
    } else if (emoteId === 'smug') {
      this._glide(380, 540, 0.13, { type: 'triangle', gain: 0.065, delay: 0 });
    } else if (emoteId === 'cry' || emoteId === 'gloom') {
      this._glide(440, 260, 0.18, { type: 'sine', gain: 0.06, delay: 0 });
    } else if (emoteId === 'star') {
      this._tone(587.33, 0.08, { type: 'sine', gain: 0.055, delay: 0 });
      this._tone(880, 0.14, { type: 'sine', gain: 0.06, delay: 0.06 });
    } else {
      // mock / cheeky boing
      this._glide(390, 660, 0.09, { type: 'triangle', gain: 0.07, delay: 0 });
      this._glide(660, 440, 0.1, { type: 'triangle', gain: 0.065, delay: 0.08 });
    }
  }

  playChatPop({ isSelf = false } = {}) {
    if (isSelf) {
      this._tone(587.33, 0.065, { type: 'sine', gain: 0.032, delay: 0 });
      return;
    }
    this._tone(659.25, 0.075, { type: 'sine', gain: 0.042, delay: 0 });
    this._tone(880, 0.095, { type: 'sine', gain: 0.04, delay: 0.055 });
  }

  // --- Shared Tabletop & Dice SFX ---
  playWoodClick() {
    this._noiseBurst(0.03, { gain: 0.038, freq: 1450, q: 1.8 });
    this._tone(420, 0.045, { type: 'triangle', gain: 0.04 });
  }

  playDiceRoll() {
    [0, 0.075, 0.16, 0.255, 0.365].forEach((d, idx) => {
      this._noiseBurst(0.042, { gain: 0.052, delay: d, freq: 1100 + idx * 190, q: 1.5 });
      this._tone(240 + idx * 35, 0.045, { type: 'triangle', gain: 0.042, delay: d });
    });
  }

  playDiceLand(value = 1) {
    const v = Math.max(1, Math.min(6, Number(value) || 1));
    this._noiseBurst(0.065, { gain: 0.065, delay: 0, freq: 900, q: 1.1 });
    this._glide(210, 120, 0.08, { type: 'triangle', gain: 0.075, delay: 0 });
    if (v === 6) {
      this._tone(587.33, 0.12, { type: 'sine', gain: 0.065, delay: 0.04 });
      this._tone(880, 0.18, { type: 'sine', gain: 0.07, delay: 0.1 });
    } else {
      this._tone(330 + v * 35, 0.09, { type: 'sine', gain: 0.048, delay: 0.03 });
    }
  }

  // --- Catur (Chess) SFX ---
  playChessMove() {
    this._noiseBurst(0.035, { gain: 0.055, delay: 0, freq: 980, q: 1.7 });
    this._glide(230, 115, 0.065, { type: 'triangle', gain: 0.078, delay: 0 });
  }

  playChessCapture() {
    this._noiseBurst(0.065, { gain: 0.085, delay: 0, freq: 1280, q: 1.2 });
    this._glide(300, 82, 0.11, { type: 'triangle', gain: 0.11, delay: 0 });
    this._tone(160, 0.09, { type: 'sine', gain: 0.065, delay: 0.025 });
  }

  playChessCastle() {
    this.playChessMove();
    setTimeout(() => {
      if (!this.muted) {
        this._noiseBurst(0.035, { gain: 0.05, delay: 0, freq: 1120, q: 1.7 });
        this._glide(260, 130, 0.065, { type: 'triangle', gain: 0.075, delay: 0 });
      }
    }, 95);
  }

  playChessCheck() {
    this._tone(659.25, 0.14, { type: 'triangle', gain: 0.075, delay: 0 });
    this._tone(880, 0.24, { type: 'sine', gain: 0.08, delay: 0.06 });
    this._noiseBurst(0.04, { gain: 0.04, delay: 0, freq: 2100, q: 2.0 });
  }

  playChessPromote() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      this._tone(freq, 0.16, { type: 'sine', gain: 0.068, delay: idx * 0.055 });
    });
  }

  playChessGameOver(isWin = true) {
    if (isWin) {
      this.playWin();
    } else {
      this.playSurrender();
    }
  }

  // --- Ludo Kayu SFX ---
  playTokenHop(stepIdx = 0) {
    const pitch = Math.min(780, 380 + stepIdx * 28);
    this._noiseBurst(0.028, { gain: 0.035, delay: 0, freq: 1550, q: 1.6 });
    this._tone(pitch, 0.065, { type: 'triangle', gain: 0.055, delay: 0 });
  }

  playTokenExitBase() {
    this._glide(280, 620, 0.14, { type: 'triangle', gain: 0.075, delay: 0 });
    this._tone(783.99, 0.16, { type: 'sine', gain: 0.06, delay: 0.08 });
  }

  playTokenCapture() {
    this._noiseBurst(0.11, { gain: 0.08, delay: 0, freq: 1400, q: 1.0 });
    this._glide(440, 120, 0.22, { type: 'triangle', gain: 0.095, delay: 0 });
    this._tone(659.25, 0.12, { type: 'sine', gain: 0.055, delay: 0.05 });
  }

  playSafeTile() {
    this._tone(587.33, 0.1, { type: 'sine', gain: 0.052, delay: 0 });
    this._tone(880, 0.15, { type: 'sine', gain: 0.05, delay: 0.06 });
  }

  playTripleSix() {
    this._glide(320, 140, 0.22, { type: 'sawtooth', gain: 0.065, delay: 0, filterFreq: 850 });
    this._tone(164.81, 0.24, { type: 'triangle', gain: 0.07, delay: 0.12 });
  }

  playTokenFinish() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      this._tone(freq, 0.19, { type: 'sine', gain: 0.072, delay: idx * 0.065 });
    });
  }

  // --- Ular Tangga Klasik SFX ---
  playLadderClimb(steps = 5) {
    const count = Math.max(4, Math.min(8, Number(steps) || 5));
    const scale = [392.0, 440.0, 493.88, 523.25, 587.33, 659.25, 783.99, 880.0];
    for (let i = 0; i < count; i += 1) {
      this._tone(scale[i % scale.length], 0.12, { type: 'triangle', gain: 0.065, delay: i * 0.065 });
    }
  }

  playSnakeSlide() {
    this._noiseBurst(0.28, { gain: 0.055, delay: 0, freq: 2400, q: 0.85 });
    this._glide(640, 145, 0.48, { type: 'triangle', gain: 0.08, delay: 0.04, filterFreq: 1200 });
  }

  playBounceBack() {
    this._glide(320, 560, 0.09, { type: 'sine', gain: 0.068, delay: 0 });
    this._glide(560, 260, 0.12, { type: 'sine', gain: 0.065, delay: 0.08 });
  }

  playShieldBlock() {
    this._tone(987.77, 0.16, { type: 'triangle', gain: 0.075, delay: 0 });
    this._tone(1318.51, 0.22, { type: 'sine', gain: 0.068, delay: 0.04 });
    this._noiseBurst(0.08, { gain: 0.055, delay: 0, freq: 2600, q: 2.2 });
  }

  playFreezeTile() {
    [1046.5, 1318.5, 1567.98].forEach((freq, idx) => {
      this._tone(freq, 0.14, { type: 'sine', gain: 0.052, delay: idx * 0.045 });
    });
    this._noiseBurst(0.11, { gain: 0.04, delay: 0.02, freq: 3200, q: 2.5 });
  }

  playExtraRollTile() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      this._tone(freq, 0.14, { type: 'triangle', gain: 0.062, delay: idx * 0.045 });
    });
  }

  playKickOpponent() {
    this._noiseBurst(0.08, { gain: 0.075, delay: 0, freq: 1150, q: 1.2 });
    this._glide(280, 95, 0.16, { type: 'triangle', gain: 0.095, delay: 0 });
  }

  // --- Global UI, Navigation, Modal, Notification & Lobby SFX ---
  playButtonClick() {
    this._noiseBurst(0.022, { gain: 0.14, freq: 1700, q: 1.6 });
    this._glide(540, 420, 0.042, { type: 'triangle', gain: 0.18 });
  }

  playPrimaryAction() {
    this._noiseBurst(0.025, { gain: 0.15, freq: 1850, q: 1.5 });
    this._glide(420, 660, 0.072, { type: 'triangle', gain: 0.2, delay: 0 });
    this._tone(783.99, 0.1, { type: 'sine', gain: 0.16, delay: 0.026 });
  }

  playCancelClick() {
    this._noiseBurst(0.022, { gain: 0.12, freq: 1050, q: 1.5 });
    this._glide(360, 210, 0.068, { type: 'triangle', gain: 0.17 });
  }

  playTabSwitch() {
    this._noiseBurst(0.026, { gain: 0.12, freq: 2200, q: 1.5 });
    this._tone(660, 0.055, { type: 'sine', gain: 0.17 });
  }

  playGameSwitch() {
    this._noiseBurst(0.03, { gain: 0.14, freq: 1650, q: 1.4 });
    this._tone(466.16, 0.085, { type: 'triangle', gain: 0.19, delay: 0 });
    this._tone(622.25, 0.125, { type: 'sine', gain: 0.19, delay: 0.042 });
  }

  playToggle(isOn = true) {
    this._noiseBurst(0.02, { gain: 0.13, freq: 1950, q: 1.7 });
    if (isOn) {
      this._glide(380, 660, 0.065, { type: 'triangle', gain: 0.19 });
    } else {
      this._glide(600, 330, 0.065, { type: 'triangle', gain: 0.18 });
    }
  }

  playDropdownOpen() {
    this._glide(330, 560, 0.055, { type: 'sine', gain: 0.15 });
  }

  playDropdownClose() {
    this._glide(520, 300, 0.05, { type: 'sine', gain: 0.13 });
  }

  playSelectChange() {
    this._noiseBurst(0.022, { gain: 0.13, freq: 1850, q: 1.6 });
    this._tone(540, 0.048, { type: 'sine', gain: 0.16, delay: 0 });
    this._tone(740, 0.07, { type: 'sine', gain: 0.16, delay: 0.03 });
  }

  playSliderTick(ratio = 0.5) {
    const now = this._nowMs();
    if (now - this._lastSliderTickAt < 45) return;
    this._lastSliderTickAt = now;
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0.5));
    const freq = 380 + clamped * 360;
    this._tone(freq, 0.028, { type: 'sine', gain: 0.11, markHandled: false });
  }

  playInputFocus() {
    this._tone(520, 0.032, { type: 'sine', gain: 0.085, markHandled: false });
  }

  playCopy() {
    this._tone(783.99, 0.058, { type: 'sine', gain: 0.19, delay: 0 });
    this._tone(1174.66, 0.105, { type: 'sine', gain: 0.19, delay: 0.045 });
  }

  playModalOpen() {
    this._lastModalSfxAt = this._nowMs();
    this._noiseBurst(0.065, { gain: 0.13, freq: 1350, q: 1.2 });
    this._glide(280, 480, 0.105, { type: 'sine', gain: 0.16, delay: 0 });
    this._tone(587.33, 0.125, { type: 'sine', gain: 0.15, delay: 0.035 });
  }

  playModalClose() {
    this._lastModalSfxAt = this._nowMs();
    this._noiseBurst(0.055, { gain: 0.11, freq: 1050, q: 1.2 });
    this._glide(440, 240, 0.095, { type: 'sine', gain: 0.15, delay: 0 });
  }

  playDrawerOpen() {
    this._lastModalSfxAt = this._nowMs();
    this._noiseBurst(0.06, { gain: 0.12, freq: 1500, q: 1.2 });
    this._glide(250, 440, 0.09, { type: 'triangle', gain: 0.14, delay: 0 });
  }

  playDrawerClose() {
    this._lastModalSfxAt = this._nowMs();
    this._noiseBurst(0.052, { gain: 0.1, freq: 1100, q: 1.2 });
    this._glide(410, 220, 0.085, { type: 'triangle', gain: 0.13, delay: 0 });
  }

  playToastInfo() {
    this._tone(587.33, 0.085, { type: 'sine', gain: 0.16, delay: 0 });
    this._tone(783.99, 0.125, { type: 'sine', gain: 0.16, delay: 0.055 });
  }

  playSuccess() {
    this._tone(523.25, 0.085, { type: 'sine', gain: 0.17, delay: 0 });
    this._tone(659.25, 0.085, { type: 'sine', gain: 0.17, delay: 0.05 });
    this._tone(783.99, 0.145, { type: 'sine', gain: 0.19, delay: 0.105 });
  }

  playError() {
    this._glide(220, 140, 0.105, { type: 'triangle', gain: 0.18, delay: 0 });
    this._glide(185, 115, 0.13, { type: 'triangle', gain: 0.17, delay: 0.085 });
  }

  playPlayerJoin() {
    this._tone(523.25, 0.09, { type: 'sine', gain: 0.17, delay: 0 });
    this._tone(659.25, 0.14, { type: 'sine', gain: 0.18, delay: 0.065 });
  }

  playPlayerLeave() {
    this._tone(440, 0.09, { type: 'sine', gain: 0.16, delay: 0 });
    this._tone(329.63, 0.135, { type: 'sine', gain: 0.16, delay: 0.065 });
  }

  playReadyToggle(ready = true) {
    if (ready) {
      this._tone(523.25, 0.075, { type: 'sine', gain: 0.17, delay: 0 });
      this._tone(783.99, 0.125, { type: 'sine', gain: 0.18, delay: 0.05 });
    } else {
      this._tone(440, 0.075, { type: 'triangle', gain: 0.16, delay: 0 });
      this._tone(329.63, 0.11, { type: 'triangle', gain: 0.15, delay: 0.05 });
    }
  }

  playMatchStart() {
    this._markGameEndSfx();
    this._noiseBurst(0.045, { gain: 0.14, freq: 1700, q: 1.3 });
    [392, 523.25, 659.25, 783.99].forEach((freq, idx) => {
      this._tone(freq, idx === 3 ? 0.22 : 0.11, { type: 'triangle', gain: 0.2, delay: idx * 0.06 });
    });
  }

  playTurnNotify() {
    this._tone(659.25, 0.085, { type: 'sine', gain: 0.17, delay: 0 });
    this._tone(880, 0.145, { type: 'sine', gain: 0.18, delay: 0.058 });
  }

  playCountdownTick(isFinal = false) {
    if (isFinal) {
      this._tone(1174.66, 0.14, { type: 'triangle', gain: 0.2 });
    } else {
      this._tone(880, 0.048, { type: 'triangle', gain: 0.16 });
    }
  }

  playVoiceToggle(active = true) {
    if (active) {
      this._glide(480, 820, 0.085, { type: 'sine', gain: 0.17 });
    } else {
      this._glide(680, 340, 0.085, { type: 'sine', gain: 0.16 });
    }
  }

  playConnect() {
    this._tone(440, 0.068, { type: 'sine', gain: 0.14, delay: 0 });
    this._tone(587.33, 0.105, { type: 'sine', gain: 0.15, delay: 0.05 });
  }

  playDisconnect() {
    this._tone(392, 0.07, { type: 'sine', gain: 0.14, delay: 0 });
    this._tone(293.66, 0.11, { type: 'sine', gain: 0.14, delay: 0.06 });
  }

  playCardHover() {
    const now = this._nowMs();
    if (now - this._lastHoverAt < 55) return;
    this._lastHoverAt = now;
    this._noiseBurst(0.018, { gain: 0.075, freq: 2300, q: 1.5, markHandled: false });
  }

  playHoverTick() {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this._nowMs();
    if (now - this._lastUiHoverAt < 70) return;
    this._lastUiHoverAt = now;
    this._noiseBurst(0.016, { gain: 0.045, freq: 2400, q: 1.5, markHandled: false });
    this._tone(760, 0.022, { type: 'sine', gain: 0.045, markHandled: false });
  }

  playInvalidClick() {
    this._glide(175, 120, 0.07, { type: 'triangle', gain: 0.17 });
  }

  syncLobbyPresence(roomKey, players = [], joinRequests = [], viewerId = null) {
    if (!roomKey) return;
    const list = Array.isArray(players) ? players.filter(Boolean) : [];
    const reqCount = Array.isArray(joinRequests) ? joinRequests.length : 0;
    const ids = new Set(list.map((p, idx) => String(p.id || p.playerId || p.name || idx)));
    const readyMap = new Map(
      list.map((p, idx) => [String(p.id || p.playerId || p.name || idx), Boolean(p.ready)])
    );

    const prev = this._lobbySnapshots.get(roomKey);
    this._lobbySnapshots.set(roomKey, { ids, readyMap, reqCount });
    if (!prev) return;

    let added = 0;
    for (const id of ids) {
      if (!prev.ids.has(id) && id !== String(viewerId)) {
        added += 1;
      }
    }
    let removed = 0;
    for (const id of prev.ids) {
      if (!ids.has(id) && id !== String(viewerId)) {
        removed += 1;
      }
    }

    if (added > 0) {
      this.playPlayerJoin();
      return;
    }
    if (removed > 0) {
      this.playPlayerLeave();
      return;
    }
    if (reqCount > prev.reqCount) {
      this.playToastInfo();
      return;
    }
    for (const [id, isReady] of readyMap.entries()) {
      if (prev.readyMap.has(id) && prev.readyMap.get(id) !== isReady) {
        this.playReadyToggle(isReady);
        return;
      }
    }
  }

  clearLobbyPresence(roomKey) {
    if (roomKey) this._lobbySnapshots.delete(roomKey);
  }

  syncTurnState(matchKey, isMyTurn, remainingSecs = null) {
    if (!matchKey) return;
    const nowTurn = Boolean(isMyTurn);
    const prev = this._turnSnapshots.get(matchKey);
    if (!prev) {
      this._turnSnapshots.set(matchKey, { isMyTurn: nowTurn, lastTickSec: null });
      return;
    }

    if (nowTurn && !prev.isMyTurn && (!this._lastGameEndSfxAt || this._nowMs() - this._lastGameEndSfxAt > 500)) {
      this.playTurnNotify();
    }

    if (nowTurn && remainingSecs !== null && remainingSecs !== undefined) {
      const sec = Math.ceil(Number(remainingSecs));
      if (Number.isFinite(sec) && sec >= 1 && sec <= 3) {
        if (prev.lastTickSec !== sec) {
          prev.lastTickSec = sec;
          this.playCountdownTick(sec === 1);
        }
      } else {
        prev.lastTickSec = null;
      }
    } else {
      prev.lastTickSec = null;
    }

    prev.isMyTurn = nowTurn;
  }

  clearTurnState(matchKey) {
    if (matchKey) this._turnSnapshots.delete(matchKey);
  }

  syncConnectionState(connKey, status) {
    if (!connKey || !status) return;
    const prev = this._connSnapshots.get(connKey);
    this._connSnapshots.set(connKey, status);
    if (!prev || prev === status) return;

    if ((prev === 'reconnecting' || prev === 'disconnected') && status === 'connected') {
      this.playConnect();
    } else if (prev === 'connected' && (status === 'reconnecting' || status === 'disconnected')) {
      this.playDisconnect();
    }
  }

  _isDialogElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.tagName === 'DIALOG') return true;
    return typeof el.matches === 'function' && el.matches('[role="dialog"], .modal-backdrop, .mobile-nav-drawer, .room-chat-drawer, #uno-lobby-config-pane');
  }

  _isDialogCurrentlyOpen(el) {
    if (!el) return false;
    if (el.tagName === 'DIALOG') {
      return Boolean(el.open);
    }
    if (el.id === 'uno-lobby-config-pane') {
      return Boolean(el.classList?.contains('is-mobile-popup-open'));
    }
    if (el.classList?.contains('mobile-nav-drawer') || el.classList?.contains('room-chat-drawer')) {
      return Boolean(el.classList.contains('is-open') || el.getAttribute?.('aria-hidden') === 'false');
    }
    return !el.hidden && el.getAttribute?.('aria-hidden') !== 'true';
  }

  initUiSounds() {
    if (this._uiSoundsBound || typeof document === 'undefined') return;
    this._uiSoundsBound = true;

    const interactiveSelector = [
      'button',
      '[role="button"]',
      '[role="tab"]',
      '[role="switch"]',
      '[role="option"]',
      'a[href]',
      'summary',
      'label[for]',
      '.btn',
      '.nav-link',
      '.nav-dropdown-item',
      '.mode-tab',
      '.rules-tab',
      '.filter-pill',
      '.count-pill',
      '.skill-switch',
      '.room-chat-chip',
      '.trn-status-filter-btn',
      '.trn-code-chip',
      '.trn-select-trigger',
      '.trn-select-option',
      '.ui-select-trigger',
      '.ui-select-options button',
      '.feedback-dropdown-trigger',
      '.feedback-dropdown-item',
      '.nav-dropdown-toggle',
      '.play-hamburger-btn',
      '.brand-home-btn',
      '.footer-btn',
      '.btn-link',
      '.btn-skip-peek',
      '.hub-play-pill',
      '.hub-carousel-nav',
      '.pop-go-btn',
      '.flow-track',
      '.flow-go-btn',
      '.server-room-card',
      '.trn-card',
      '.trn-saved-chip',
      '.game-card',
      '.hub-game-card',
      '.pop-game-card',
      '.featured-spotlight-card',
      '.dock-item',
      '.uno-color-btn',
      '.uno-emote-toggle-btn',
      '.uno-emote-item',
      '.uno-emote-btn',
      '.catur-replay-move',
      '[data-open-servers]',
      '[data-game-id]',
      '[data-nav]',
      '[data-action]',
      '[data-filter]',
      '[data-tab]',
      '[data-view]',
      '[data-mode]',
      '[data-game]',
      '[data-trn-tab]',
      '[data-feedback-tab]',
      '[data-rules-tab]'
    ].join(', ');

    const scheduleMicrotask =
      typeof queueMicrotask === 'function'
        ? queueMicrotask
        : (fn) => Promise.resolve().then(fn);

    // Pre-unlock AudioContext on pointerdown/keydown so synchronous click handlers always fire into a running ctx.
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.muted) return;
        this._ensureContext();
        const target = e.target;
        if (e.isTrusted !== false && target && typeof target.matches === 'function' && !target.closest('[data-no-sfx]')) {
          if (target.matches('select')) {
            this._glide(330, 560, 0.055, { type: 'sine', gain: 0.14, markHandled: false });
          }
        }
      },
      true
    );

    // Capture phase ensures buttons that call e.stopPropagation() still trigger UI audio,
    // while microtask deferral lets explicit click handlers fire first and mark handled.
    document.addEventListener(
      'click',
      (e) => {
        if (e.isTrusted === false) return;
        if (this.bgmRunning && !this.musicMuted && !this.pausedByVisibility && !this.bgmUnlockListenersBound && this.bgmAudio && this.bgmAudio.paused && !this.bgmAudioFailed) {
          this._playCurrentBgmTrack();
        }
        if (this.muted) return;
        const target = e.target;
        if (!target || typeof target.closest !== 'function') return;
        if (target.closest('[data-no-sfx], canvas')) return;
        const el = target.closest(interactiveSelector);
        if (!el) return;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return;
        if (el.matches('input[type="checkbox"], input[type="radio"], select, input[type="range"]')) return;

        this._ensureContext();

        scheduleMicrotask(() => {
          if (this.muted || this._wasRecentlyHandled(80)) return;

          if (el.matches('[role="tab"], .mode-tab, .tab-btn, .rules-tab, .filter-pill, .trn-status-filter-btn, [data-tab], [data-trn-tab], [data-feedback-tab], [data-rules-tab], [data-filter], .uno-mode-guide-tab')) {
            this.playTabSwitch();
            return;
          }
          if (el.matches('[data-game], [data-game-id], .game-card, .hub-game-card, .pop-game-card, .featured-spotlight-card, .dock-item, .dock-game-btn, .nav-dropdown-item')) {
            this.playGameSwitch();
            return;
          }
          if (el.matches('.copy-btn, .trn-code-chip, [data-copy], [id*="copy"]')) {
            this.playCopy();
            return;
          }
          if (el.matches('.modal-close, .close-btn, .mobile-nav-close-btn, .room-chat-close-btn, [data-close], .btn-cancel, .btn-danger, .btn-danger-quiet, .seat-kick-btn, [id*="close"], [id*="cancel"], [id*="leave"], [id*="back"], [id*="surrender"]')) {
            this.playCancelClick();
            return;
          }
          if (el.matches('.nav-dropdown-toggle, .play-hamburger-btn, .uno-emote-toggle-btn, .trn-select-trigger, .ui-select-trigger, .feedback-dropdown-trigger, #sound-toggle-btn, #header-join-room-btn, #uno-lobby-mobile-settings-btn, [aria-haspopup]')) {
            this.playDropdownOpen();
            return;
          }
          if (el.matches('.count-pill, [role="option"], .trn-select-option, .ui-select-options button, .feedback-dropdown-item')) {
            this.playSelectChange();
            return;
          }
          if (el.matches('[role="switch"], .skill-switch, [aria-pressed]')) {
            const pressed = el.getAttribute('aria-pressed');
            const isOn = pressed !== null ? pressed === 'true' : el.classList.contains('is-on');
            this.playToggle(isOn);
            return;
          }
          if (el.matches('button[type="submit"], .btn-primary, .btn-forest, .btn-brass, .btn-clay-server, .hub-play-pill, .primary-btn, .cta-btn, [id*="start"], [id*="create"], [id*="join"], [id*="rematch"]')) {
            this.playPrimaryAction();
            return;
          }
          this.playButtonClick();
        });
      },
      true
    );

    const hoverSelector = [
      '.nav-link',
      '.filter-pill',
      '.mode-tab',
      '.rules-tab',
      '.count-pill',
      '.hub-game-card:not(.is-upcoming)',
      '.pop-game-card:not(.is-soon)',
      '.flow-track',
      '.server-room-card',
      '.trn-card',
      '.btn-brass',
      '.btn-clay-server',
      '.btn-forest',
      '.hub-play-pill'
    ].join(', ');
    let lastHoveredEl = null;

    document.addEventListener('pointerover', (e) => {
      if (e.pointerType === 'touch' || this.muted) return;
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('.app-shell.is-playing, [data-no-sfx]')) return;
      const item = target.closest(hoverSelector);
      if (!item || item === lastHoveredEl || item.disabled || item.getAttribute('aria-disabled') === 'true') return;
      lastHoveredEl = item;
      this.playHoverTick();
    });

    document.addEventListener('pointerout', (e) => {
      if (!lastHoveredEl) return;
      const related = e.relatedTarget;
      if (!related || !lastHoveredEl.contains(related)) {
        lastHoveredEl = null;
      }
    });

    document.addEventListener('change', (e) => {
      if (e.isTrusted === false || this.muted) return;
      const target = e.target;
      if (!target || typeof target.matches !== 'function') return;
      if (target.closest('[data-no-sfx]')) return;
      if (this._wasRecentlyHandled(80)) return;

      if (target.matches('input[type="checkbox"], input[type="radio"]')) {
        this.playToggle(Boolean(target.checked));
      } else if (target.matches('select')) {
        this.playSelectChange();
      }
    });

    document.addEventListener('input', (e) => {
      if (e.isTrusted === false || this.muted) return;
      const target = e.target;
      if (!target || typeof target.matches !== 'function') return;
      if (target.closest('[data-no-sfx]')) return;
      if (target.matches('input[type="range"]')) {
        const min = Number(target.min || 0);
        const max = Number(target.max || 100);
        const val = Number(target.value || 0);
        const ratio = max > min ? (val - min) / (max - min) : 0.5;
        this.playSliderTick(ratio);
      }
    });

    document.addEventListener('focusin', (e) => {
      if (this.muted) return;
      const target = e.target;
      if (!target || typeof target.matches !== 'function') return;
      if (target.closest('[data-no-sfx]')) return;
      if (target.matches('input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="hidden"]), textarea')) {
        this.playInputFocus();
      }
    });

    document.addEventListener(
      'submit',
      (e) => {
        if (this.muted) return;
        const target = e.target;
        if (target?.closest?.('[data-no-sfx]')) return;
        this._ensureContext();
        scheduleMicrotask(() => {
          if (this.muted || this._wasRecentlyHandled(90)) return;
          this.playPrimaryAction();
        });
      },
      true
    );

    if (typeof MutationObserver !== 'undefined' && document.body) {
      document.querySelectorAll('dialog, [role="dialog"], .modal-backdrop, .mobile-nav-drawer, .room-chat-drawer, #uno-lobby-config-pane').forEach((node) => {
        this._dialogOpenStates.set(node, this._isDialogCurrentlyOpen(node));
      });

      this._uiModalObserver = new MutationObserver((mutations) => {
        if (this.muted) return;
        const now = this._nowMs();
        for (const m of mutations) {
          const el = m.target;
          if (!this._isDialogElement(el)) continue;
          const prevOpen = this._dialogOpenStates.get(el);
          const nextOpen = this._isDialogCurrentlyOpen(el);
          if (prevOpen === nextOpen) continue;
          this._dialogOpenStates.set(el, nextOpen);

          if (now - this._lastModalSfxAt < 100) continue;
          if (nextOpen && this._lastGameEndSfxAt > 0 && now - this._lastGameEndSfxAt < 350) continue;

          const isDrawer =
            el.id === 'uno-lobby-config-pane' ||
            el.classList?.contains('mobile-nav-drawer') ||
            el.classList?.contains('room-chat-drawer');
          const isDropdownDialog = el.classList?.contains('is-navbar-dropdown');
          if (nextOpen) {
            if (isDropdownDialog) this.playDropdownOpen();
            else if (isDrawer) this.playDrawerOpen();
            else this.playModalOpen();
          } else {
            if (isDropdownDialog) this.playDropdownClose();
            else if (isDrawer) this.playDrawerClose();
            else this.playModalClose();
          }
        }
      });

      this._uiModalObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['hidden', 'aria-hidden', 'class', 'open'],
        subtree: true
      });
    }
  }
}

export const sound = new SoundEffects();
