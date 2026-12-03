const STORAGE_KEY = 'meja-memori-muted';
const BGM_PLAYLIST = [
  'assets/Audio/Afternoon_at_the_Oak_Desk.mp3',
  'assets/Audio/Coffee_and_Hardcover.mp3',
  'assets/Audio/Midnight_Desk_Lamp.mp3'
];

// Warm lo-fi / cozy tabletop chord progression (fallback if MP3 fails)
const CHORD_PROGRESSION = [
  { bass: 87.31, pad: [174.61, 220.0, 261.63, 329.63], melody: [523.25, 440.0, 392.0, 440.0] },
  { bass: 82.41, pad: [164.81, 196.0, 246.94, 293.66], melody: [493.88, 392.0, 440.0, 329.63] },
  { bass: 73.42, pad: [146.83, 174.61, 220.0, 261.63, 329.63], melody: [440.0, 523.25, 587.33, 523.25] },
  { bass: 65.41, pad: [130.81, 164.81, 196.0, 246.94, 293.66], melody: [392.0, 440.0, 329.63, 293.66] }
];

const BGM_BASE_VOLUME = 0.28;
const BGM_DUCKED_VOLUME = 0.06;
const BEAT_MS = 820; // ~73 BPM chill tempo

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
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.autoStartBound = false;

    try {
      this.muted = localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      this.muted = false;
    }
  }

  _playCurrentBgmTrack() {
    if (!this.bgmAudio || this.bgmAudioFailed || !this.bgmRunning || this.muted) return;
    this.bgmAudio.volume = this.bgmDucked ? BGM_DUCKED_VOLUME : BGM_BASE_VOLUME;
    const playPromise = this.bgmAudio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (this.bgmRunning && !this.muted && this.bgmAudioFailed) {
          this._startSynthBgm();
        }
      });
    }
  }

  _advanceBgmTrack() {
    if (!this.bgmAudio || this.bgmAudioFailed) return;
    this.bgmTrackIndex = (this.bgmTrackIndex + 1) % BGM_PLAYLIST.length;
    this.bgmAudio.src = BGM_PLAYLIST[this.bgmTrackIndex];
    this.bgmAudio.currentTime = 0;
    if (this.bgmRunning && !this.muted) {
      this._playCurrentBgmTrack();
    }
  }

  _ensureBgmAudio() {
    if (this.bgmAudioFailed || typeof Audio === 'undefined') return null;
    if (!this.bgmAudio) {
      const audio = new Audio(BGM_PLAYLIST[this.bgmTrackIndex]);
      audio.loop = false;
      audio.preload = 'auto';
      audio.volume = this.bgmDucked ? BGM_DUCKED_VOLUME : BGM_BASE_VOLUME;

      audio.addEventListener('ended', () => {
        this._advanceBgmTrack();
      });

      audio.addEventListener('error', () => {
        this.bgmFailedTracks.add(this.bgmTrackIndex);
        if (this.bgmFailedTracks.size >= BGM_PLAYLIST.length) {
          this.bgmAudioFailed = true;
          if (this.bgmRunning && !this.muted) {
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
    if (this.muted) return null;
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

  initAutoBgm() {
    if (this.autoStartBound || typeof document === 'undefined') return;
    this.autoStartBound = true;

    const unlock = (e) => {
      if (e?.target?.closest?.('#sound-toggle-btn, #play-sound-btn')) {
        return;
      }
      if (!this.muted) {
        this.startBgm();
      }
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
    };

    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
  }

  setBgmDucked(ducked) {
    this.bgmDucked = Boolean(ducked);
    const target = this.bgmDucked ? BGM_DUCKED_VOLUME : BGM_BASE_VOLUME;
    if (this.bgmAudio && !this.bgmAudioFailed) {
      this.bgmAudio.volume = this.muted ? 0 : target;
    }
    if (!this.ctx || !this.bgmMaster || !this.bgmRunning || this.muted) return;
    const now = this.ctx.currentTime;
    this.bgmMaster.gain.cancelScheduledValues(now);
    this.bgmMaster.gain.setTargetAtTime(target, now, 0.25);
  }

  startBgm() {
    if (this.muted) return;
    this.bgmRunning = true;

    const audio = this._ensureBgmAudio();
    if (audio && !this.bgmAudioFailed) {
      this._playCurrentBgmTrack();
      return;
    }

    this._startSynthBgm();
  }

  _startSynthBgm() {
    if (this.muted || !this.bgmRunning) return;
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
    } catch {
      // Ignore storage errors
    }
    if (this.muted) {
      this.stopBgm();
    } else {
      this.startBgm();
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  _tone(freq, duration, { type = 'sine', gain = 0.08, delay = 0 } = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);

    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    osc.connect(amp);
    amp.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + duration + 0.02);
  }

  _glide(startFreq, endFreq, duration, { type = 'triangle', gain = 0.09, delay = 0, filterFreq = 0 } = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;

    const start = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), start);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration);

    amp.gain.setValueAtTime(0.0001, start);
    amp.gain.exponentialRampToValueAtTime(gain, start + Math.min(0.018, duration * 0.25));
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);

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
  }

  _noiseBurst(duration, { gain = 0.045, delay = 0, freq = 1400, q = 1.2 } = {}) {
    const ctx = this._ensureContext();
    if (!ctx) return;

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
    amp.gain.setValueAtTime(gain, start);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(ctx.destination);
    src.start(start);
    src.stop(start + duration + 0.02);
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
    this._tone(330, 0.14, { type: 'triangle', gain: 0.065, delay: 0 });
    this._tone(262, 0.16, { type: 'triangle', gain: 0.065, delay: 0.1 });
    this._tone(196, 0.24, { type: 'triangle', gain: 0.065, delay: 0.21 });
  }

  playSkill() {
    this._tone(523.25, 0.11, { type: 'sine', gain: 0.07, delay: 0 });
    this._tone(659.25, 0.16, { type: 'sine', gain: 0.07, delay: 0.06 });
  }

  playWin() {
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
    // Punchy two-beat halt/block buzzer so SKIP is immediately unmistakable
    this._glide(520, 310, 0.11, { type: 'sawtooth', gain: 0.085, delay: 0, filterFreq: 1400 });
    this._glide(280, 145, 0.18, { type: 'sawtooth', gain: 0.095, delay: 0.095, filterFreq: 1100 });
    this._noiseBurst(0.07, { gain: 0.05, delay: 0.09, freq: 950, q: 1.6 });
  }

  playUnoReverse() {
    // Energetic bidirectional spin-swoosh for REVERSE
    this._noiseBurst(0.14, { gain: 0.06, delay: 0, freq: 1650, q: 1.0 });
    this._glide(280, 740, 0.14, { type: 'triangle', gain: 0.095, delay: 0 });
    this._glide(720, 392, 0.15, { type: 'triangle', gain: 0.085, delay: 0.11 });
    this._tone(587.33, 0.12, { type: 'sine', gain: 0.07, delay: 0.16 });
  }

  playUnoWild() {
    // Crisp ascending rainbow arpeggio for Wild color change
    const notes = [440, 554.37, 659.25, 880];
    notes.forEach((freq, idx) => {
      this._tone(freq, 0.13, { type: 'sine', gain: 0.075, delay: idx * 0.048 });
    });
  }

  playUnoPlus(amount = 2) {
    // Escalating bass thump + stacked staccato brass hits for +2, +4, +6, +8, +10 up to +25
    const amt = Math.max(2, Number(amount) || 2);
    const tier = amt >= 16 ? 4 : amt >= 10 ? 3 : amt >= 6 ? 2 : amt >= 4 ? 1 : 0;

    // Deep impact thump
    const bassStart = 155 + tier * 12;
    const bassEnd = Math.max(46, 62 - tier * 4);
    this._glide(bassStart, bassEnd, 0.22 + tier * 0.03, {
      type: 'triangle',
      gain: 0.12 + tier * 0.015,
      delay: 0
    });

    // Rapid escalating staccato hits scaled to penalty size
    const hitPatterns = [
      [330, 392],
      [330, 415.3, 493.88],
      [349.23, 440, 523.25, 622.25],
      [349.23, 440, 554.37, 659.25, 783.99],
      [329.63, 440, 554.37, 659.25, 880, 1046.5]
    ];
    const hits = hitPatterns[tier];
    const step = tier >= 3 ? 0.055 : 0.068;
    hits.forEach((freq, idx) => {
      this._glide(freq * 0.96, freq, 0.12, {
        type: 'sawtooth',
        gain: 0.068 + tier * 0.006,
        delay: 0.035 + idx * step,
        filterFreq: 1700 + tier * 300
      });
    });

    if (tier >= 2) {
      // Extra sizzling burst for Mega Plus (+6/+8/+10..+25)
      this._noiseBurst(0.16, { gain: 0.06 + tier * 0.01, delay: 0.05, freq: 2100, q: 0.9 });
    }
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
    this.playUnoPlus(amount);
  }

  playUnoCall() {
    // Bright celebratory 4-note brass fanfare when anyone shouts UNO!
    const melody = [523.25, 659.25, 783.99, 1046.5];
    melody.forEach((freq, idx) => {
      const d = idx * 0.065;
      const dur = idx === melody.length - 1 ? 0.3 : 0.11;
      this._tone(freq, dur, { type: 'triangle', gain: 0.1, delay: d });
      this._tone(freq * 0.5, dur, { type: 'sawtooth', gain: 0.038, delay: d });
    });
  }

  playUnoCatch() {
    // Urgent double referee alert whistle when catching someone who forgot UNO
    this._glide(920, 620, 0.12, { type: 'triangle', gain: 0.095, delay: 0 });
    this._glide(960, 520, 0.18, { type: 'triangle', gain: 0.095, delay: 0.11 });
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
    } else {
      // mock / cheeky boing
      this._glide(390, 660, 0.09, { type: 'triangle', gain: 0.07, delay: 0 });
      this._glide(660, 440, 0.1, { type: 'triangle', gain: 0.065, delay: 0.08 });
    }
  }
}

export const sound = new SoundEffects();
