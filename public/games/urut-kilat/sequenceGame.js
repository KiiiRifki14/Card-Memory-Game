import { PLAYER_PALETTES, computeWinners, findNextActivePlayer, getCanvasPointerPos } from '../../js/shared/rules.js?v=39';
import { drawSymbol } from '../../js/shared/symbols.js';
import { sound } from '../../js/core/sound.js?v=44';

// 9 distinct non-neon woodblock heritage tile inks & pitches (for 2x2, 3x2, and 3x3 boards)
const TILE_SPECS = [
  { symbolId: 0, fill: '#C88920', lit: '#E8B84B', ink: '#241A14', freq: 293.66 }, // Oker - D4
  { symbolId: 2, fill: '#265E49', lit: '#428C6F', ink: '#FAF3E3', freq: 329.63 }, // Pinus - E4
  { symbolId: 1, fill: '#295375', lit: '#487EA8', ink: '#FAF3E3', freq: 369.99 }, // Biru Laut - F#4
  { symbolId: 6, fill: '#B34932', lit: '#DB6F56', ink: '#FAF3E3', freq: 440.0 },  // Terracotta - A4
  { symbolId: 3, fill: '#6E3552', lit: '#9C567A', ink: '#FAF3E3', freq: 493.88 }, // Plum - B4
  { symbolId: 9, fill: '#8B5B2B', lit: '#B88048', ink: '#FAF3E3', freq: 587.33 }, // Kayu - D5
  { symbolId: 12, fill: '#3A6B5C', lit: '#5A9985', ink: '#FAF3E3', freq: 659.25 }, // Sage - E5
  { symbolId: 14, fill: '#9E6E1B', lit: '#CFA042', ink: '#241A14', freq: 739.99 }, // Kuningan - F#5
  { symbolId: 17, fill: '#3C4866', lit: '#607199', ink: '#FAF3E3', freq: 880.0 }   // Indigo - A5
];

const SEQ_BEST_PREFIX = 'meja-main-urut-best-';

function loadSeqBest(tileCount) {
  try {
    const raw = localStorage.getItem(`${SEQ_BEST_PREFIX}${tileCount}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveSeqBest(tileCount, score, level) {
  try {
    const existing = loadSeqBest(tileCount);
    const isBetter = !existing || score > existing.score || (score === existing.score && level > existing.level);
    if (isBetter) {
      const rec = { score, level };
      localStorage.setItem(`${SEQ_BEST_PREFIX}${tileCount}`, JSON.stringify(rec));
      return { record: rec, isNewBest: true };
    }
    return { record: existing, isNewBest: false };
  } catch {
    return { record: null, isNewBest: false };
  }
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export class SequenceCanvasGame {
  constructor(canvas, { onStateChange } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onStateChange = onStateChange;
    this.onlineInput = null;
    this.onlineCue = '';

    this.mode = 'solo'; // 'solo' | 'multi'
    this.tileCount = 6; // 4, 6, or 9
    this.speedMode = 'normal'; // 'santai' | 'normal' | 'kilat'
    this.players = [];
    this.currentTurn = 0;
    this.sequence = [];
    this.inputIndex = 0;
    this.roundLevel = 1;
    this.phase = 'idle'; // 'idle' | 'showing' | 'input' | 'feedback' | 'finished'
    this.bestRecord = null;
    this.isNewBest = false;
    this.winner = null;
    this.winners = [];
    this.endedBySurrender = false;
    this.statusNote = '';

    this.litTile = -1;
    this.litErrorTile = -1;
    this.hoverTile = -1;
    this.focusTile = 0;
    this.showFocus = false;

    this.tileRects = [];
    this.cols = 3;
    this.rows = 2;
    this.width = 640;
    this.height = 420;
    this.dpr = window.devicePixelRatio || 1;

    this.timers = new Set();
    this.rafId = null;
    this.paused = true;

    this._bindEvents();
    this._resize();
  }

  _bindEvents() {
    this._resizeObserver = new ResizeObserver(() => this._resize());
    if (this.canvas.parentElement) {
      this._resizeObserver.observe(this.canvas.parentElement);
    }

    this._onPointerMove = (e) => {
      if (e.pointerType === 'touch') return;
      const idx = this._hitTest(e.clientX, e.clientY);
      this.hoverTile = idx;
      this.canvas.style.cursor = this._canPressTile() && idx !== -1 ? 'pointer' : 'default';
    };

    this._onPointerLeave = () => {
      this.hoverTile = -1;
      this.canvas.style.cursor = 'default';
    };

    this._onClick = (e) => {
      this.showFocus = false;
      const idx = this._hitTest(e.clientX, e.clientY);
      if (idx !== -1) {
        this.focusTile = idx;
        this.handleTilePress(idx);
      }
    };

    this._onKeyDown = (e) => {
      if (this.phase === 'idle' || this.phase === 'finished') return;
      if (e.key >= '1' && e.key <= String(this.tileCount)) {
        e.preventDefault();
        const idx = Number(e.key) - 1;
        this.focusTile = idx;
        this.showFocus = true;
        this.handleTilePress(idx);
        return;
      }

      let handled = true;
      if (e.key === 'ArrowRight') {
        this.showFocus = true;
        this.focusTile = (this.focusTile + 1) % this.tileCount;
      } else if (e.key === 'ArrowLeft') {
        this.showFocus = true;
        this.focusTile = (this.focusTile - 1 + this.tileCount) % this.tileCount;
      } else if (e.key === 'ArrowDown') {
        this.showFocus = true;
        this.focusTile = (this.focusTile + this.cols) % this.tileCount;
      } else if (e.key === 'ArrowUp') {
        this.showFocus = true;
        this.focusTile = (this.focusTile - this.cols + this.tileCount) % this.tileCount;
      } else if (e.key === 'Enter' || e.key === ' ') {
        this.showFocus = true;
        this.handleTilePress(this.focusTile);
      } else {
        handled = false;
      }
      if (handled) e.preventDefault();
    };

    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('click', this._onClick);
    this.canvas.addEventListener('keydown', this._onKeyDown);
  }

  _clearTimers() {
    for (const t of this.timers) {
      clearTimeout(t);
    }
    this.timers.clear();
  }

  _schedule(fn, ms) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  forceResize() {
    this._resize();
  }

  _resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const width = Math.floor(parent.clientWidth || parent.getBoundingClientRect().width);
    const height = Math.floor(parent.clientHeight || parent.getBoundingClientRect().height);
    if (width < 10 || height < 10) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);
    if (
      this.width === width &&
      this.height === height &&
      this.dpr === dpr &&
      this.canvas.width === targetW &&
      this.canvas.height === targetH
    ) {
      return;
    }

    this.dpr = dpr;
    this.width = width;
    this.height = height;
    if (this.canvas.width !== targetW) this.canvas.width = targetW;
    if (this.canvas.height !== targetH) this.canvas.height = targetH;
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this._computeLayout();
    if (!this.paused && this.tileRects.length > 0) {
      this._render();
    }
  }

  _computeLayout() {
    const isPortrait = this.height > this.width * 1.05;
    const isCompactViewport = this.height <= 440;
    if (this.tileCount === 4) {
      this.cols = 2;
      this.rows = 2;
    } else if (this.tileCount === 6) {
      this.cols = isPortrait ? 2 : 3;
      this.rows = isPortrait ? 3 : 2;
    } else {
      this.cols = 3;
      this.rows = 3;
    }

    const pad = isCompactViewport ? Math.max(8, Math.min(this.width, this.height) * 0.035) : Math.max(16, Math.min(this.width, this.height) * 0.05);
    const gap = isCompactViewport ? Math.max(8, Math.min(14, Math.min(this.width, this.height) * 0.025)) : Math.max(12, Math.min(22, Math.min(this.width, this.height) * 0.03));
    const availW = Math.max(140, this.width - pad * 2);
    const availH = Math.max(140, this.height - pad * 2);

    const maxTileW = (availW - gap * (this.cols - 1)) / this.cols;
    const maxTileH = (availH - gap * (this.rows - 1)) / this.rows;
    const tileSize = Math.min(maxTileW, maxTileH, 195);

    const totalW = tileSize * this.cols + gap * (this.cols - 1);
    const totalH = tileSize * this.rows + gap * (this.rows - 1);
    const startX = (this.width - totalW) / 2;
    const startY = (this.height - totalH) / 2;

    this.tileRects = [];
    for (let i = 0; i < this.tileCount; i += 1) {
      const col = i % this.cols;
      const row = Math.floor(i / this.cols);
      this.tileRects.push({
        x: startX + col * (tileSize + gap),
        y: startY + row * (tileSize + gap),
        w: tileSize,
        h: tileSize
      });
    }
  }

  _hitTest(clientX, clientY) {
    const { x, y } = getCanvasPointerPos(this.canvas, clientX, clientY, this.width, this.height);
    for (let i = 0; i < this.tileRects.length; i += 1) {
      const t = this.tileRects[i];
      if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) {
        return i;
      }
    }
    return -1;
  }

  _getStepTimings() {
    const speedFactor = this.speedMode === 'santai' ? 1.25 : this.speedMode === 'kilat' ? 0.72 : 1;
    const progressive = Math.max(0.58, 1 - (this.sequence.length - 2) * 0.04);
    const litMs = Math.round(470 * speedFactor * progressive);
    const gapMs = Math.round(170 * speedFactor * progressive);
    return { litMs, gapMs };
  }

  _playTileNote(tileIdx) {
    const spec = TILE_SPECS[tileIdx % TILE_SPECS.length];
    sound._tone(spec.freq, 0.2, { type: 'sine', gain: 0.08 });
  }

  start({ mode = 'solo', tileCount = 6, speedMode = 'normal', playerCount = 2, playerNames = [] } = {}) {
    this._clearTimers();
    this.mode = mode === 'multi' ? 'multi' : 'solo';
    this.tileCount = [4, 6, 9].includes(Number(tileCount)) ? Number(tileCount) : 6;
    this.speedMode = ['santai', 'normal', 'kilat'].includes(speedMode) ? speedMode : 'normal';

    const count = this.mode === 'solo' ? 1 : Math.max(2, Math.min(4, Number(playerCount) || 2));
    this.players = [];
    for (let i = 0; i < count; i += 1) {
      const fallback = this.mode === 'solo' ? 'Anda' : `Pemain ${i + 1}`;
      const cleanName = String(playerNames[i] || '').trim().slice(0, 24) || fallback;
      this.players.push({
        name: cleanName,
        score: 0,
        cleared: 0,
        lives: this.mode === 'solo' ? 1 : 2,
        surrendered: false
      });
    }

    this.currentTurn = 0;
    this.sequence = [];
    this.inputIndex = 0;
    this.roundLevel = 1;
    this.winner = null;
    this.winners = [];
    this.endedBySurrender = false;
    this.bestRecord = this.mode === 'solo' ? loadSeqBest(this.tileCount) : null;
    this.isNewBest = false;
    this.litTile = -1;
    this.litErrorTile = -1;

    this._computeLayout();
    this.setPaused(false);

    // Start with 2 initial steps so round 1 is immediately engaging
    this._appendStep();
    this._appendStep();
    this._playSequence();
  }

  _appendStep() {
    const next = Math.floor(Math.random() * this.tileCount);
    this.sequence.push(next);
  }

  _playSequence() {
    this._clearTimers();
    this.phase = 'showing';
    this.inputIndex = 0;
    this.litTile = -1;
    this.litErrorTile = -1;
    const actor = this.players[this.currentTurn];
    this.statusNote = `Perhatikan pola (${this.sequence.length} langkah)...`;
    this._emit();

    const { litMs, gapMs } = this._getStepTimings();
    let offset = 450;

    this.sequence.forEach((tileIdx) => {
      this._schedule(() => {
        this.litTile = tileIdx;
        this._playTileNote(tileIdx);
      }, offset);

      this._schedule(() => {
        this.litTile = -1;
      }, offset + litMs);

      offset += litMs + gapMs;
    });

    this._schedule(() => {
      this.phase = 'input';
      this.litTile = -1;
      this.statusNote =
        this.mode === 'solo'
          ? `Ulangi ${this.sequence.length} langkah (0/${this.sequence.length})`
          : `Giliran ${actor.name}: ulangi ${this.sequence.length} langkah`;
      this._emit();
    }, offset + 80);
  }

  _canPressTile() {
    return this.phase === 'input' && (this.mode !== 'online' || Boolean(this.onlineInput));
  }

  applyOnlineState(state, onTilePress) {
    this._clearTimers();
    this.mode = 'online';
    this.onlineInput = onTilePress;
    this.phase = state.phase;
    this.currentTurn = state.currentTurn || 0;
    this.litTile = state.litTile ?? -1;
    this.litErrorTile = state.litErrorTile ?? -1;
    const cue = `${this.phase}:${this.currentTurn}:${state.inputIndex}:${this.litTile}:${this.litErrorTile}`;
    if (cue !== this.onlineCue) {
      if (this.litErrorTile !== -1) sound.playMismatch();
      else if (this.litTile !== -1) this._playTileNote(this.litTile);
      this.onlineCue = cue;
    }
    if (this.tileCount !== state.tileCount) {
      this.tileCount = state.tileCount;
      this.focusTile = 0;
      this.forceResize();
    }
  }

  handleTilePress(tileIdx) {
    if (!this._canPressTile()) return;
    if (tileIdx < 0 || tileIdx >= this.tileCount) return;
    if (this.mode === 'online') {
      this.onlineInput(tileIdx);
      return;
    }

    const expected = this.sequence[this.inputIndex];
    const actor = this.players[this.currentTurn];

    if (tileIdx === expected) {
      this.litTile = tileIdx;
      this._playTileNote(tileIdx);
      this._schedule(() => {
        if (this.litTile === tileIdx) this.litTile = -1;
      }, 200);

      this.inputIndex += 1;

      if (this.inputIndex >= this.sequence.length) {
        // Completed the full sequence!
        const earned = this.sequence.length * 10;
        actor.score += earned;
        actor.cleared += 1;
        this.roundLevel += 1;
        this.phase = 'feedback';
        this.statusNote = `Tepat! +${earned} poin. Bersiap pola berikutnya...`;
        sound.playMatch(Math.min(5, actor.cleared));
        this._emit();

        this._schedule(() => {
          this._appendStep();
          if (this.mode === 'multi') {
            this.currentTurn = findNextActivePlayer(this.players, this.currentTurn);
          }
          this._playSequence();
        }, 720);
      } else {
        this.statusNote = `Langkah benar (${this.inputIndex}/${this.sequence.length})`;
        this._emit();
      }
      return;
    }

    // Wrong tile pressed!
    this.litErrorTile = tileIdx;
    this.phase = 'feedback';
    sound.playMismatch();

    if (this.mode === 'solo') {
      this.statusNote = `Urutan salah! Mencapai pola ${this.sequence.length} langkah.`;
      this._emit();
      this._schedule(() => {
        this.litErrorTile = -1;
        this.phase = 'finished';
        this.winner = 0;
        this.winners = [0];
        const saved = saveSeqBest(this.tileCount, actor.score, this.sequence.length - 1);
        this.bestRecord = saved.record;
        this.isNewBest = saved.isNewBest;
        this._emit();
      }, 650);
      return;
    }

    // Multiplayer: lose 1 life; eliminate if 0 lives remain
    actor.lives = Math.max(0, actor.lives - 1);
    if (actor.lives === 0) {
      actor.surrendered = true;
      this.statusNote = `${actor.name} kehabisan nyawa dan tereliminasi!`;
    } else {
      this.statusNote = `${actor.name} salah urutan! Sisa ${actor.lives} nyawa.`;
    }
    this._emit();

    this._schedule(() => {
      this.litErrorTile = -1;
      const activeIndices = [];
      this.players.forEach((p, idx) => {
        if (!p.surrendered) activeIndices.push(idx);
      });

      if (activeIndices.length <= 1) {
        this.phase = 'finished';
        const outcome = computeWinners(this.players);
        this.winner = outcome.winner;
        this.winners = outcome.winners;
        sound.playWin();
        this._emit();
        return;
      }

      // Advance to next surviving player with the same sequence length
      this.currentTurn = findNextActivePlayer(this.players, this.currentTurn);
      this._playSequence();
    }, 850);
  }

  surrender() {
    if (this.phase === 'idle' || this.phase === 'finished') return;
    this._clearTimers();
    const actor = this.players[this.currentTurn];
    actor.surrendered = true;
    actor.lives = 0;
    sound.playSurrender();

    if (this.mode === 'solo') {
      this.phase = 'finished';
      this.endedBySurrender = true;
      this.winner = null;
      this.winners = [];
      this._emit();
      return;
    }

    const activeIndices = [];
    this.players.forEach((p, idx) => {
      if (!p.surrendered) activeIndices.push(idx);
    });

    if (activeIndices.length <= 1) {
      this.phase = 'finished';
      this.endedBySurrender = true;
      this.winner = activeIndices[0] ?? 'draw';
      this.winners = activeIndices;
      this._emit();
      return;
    }

    this.currentTurn = findNextActivePlayer(this.players, this.currentTurn);
    this._playSequence();
  }

  getState() {
    return {
      mode: this.mode,
      tileCount: this.tileCount,
      speedMode: this.speedMode,
      players: this.players.map((p) => ({ ...p })),
      currentTurn: this.currentTurn,
      sequenceLength: this.sequence.length,
      inputIndex: this.inputIndex,
      roundLevel: this.roundLevel,
      phase: this.phase,
      statusNote: this.statusNote,
      bestRecord: this.bestRecord,
      isNewBest: this.isNewBest,
      winner: this.winner,
      winners: this.winners,
      endedBySurrender: this.endedBySurrender
    };
  }

  getSnapshot() {
    if (this.phase === 'idle' || this.phase === 'finished' || !this.sequence.length) return null;
    return {
      ...this.getState(),
      sequence: [...this.sequence]
    };
  }

  restore(snapshot) {
    this._clearTimers();
    if (
      !snapshot ||
      typeof snapshot !== 'object' ||
      !Array.isArray(snapshot.sequence) ||
      snapshot.sequence.length === 0 ||
      snapshot.phase === 'idle' ||
      snapshot.phase === 'finished'
    ) {
      return false;
    }

    this.mode = snapshot.mode === 'multi' ? 'multi' : 'solo';
    this.tileCount = [4, 6, 9].includes(Number(snapshot.tileCount)) ? Number(snapshot.tileCount) : 6;
    this.speedMode = ['santai', 'normal', 'kilat'].includes(snapshot.speedMode) ? snapshot.speedMode : 'normal';
    this.players = Array.isArray(snapshot.players)
      ? snapshot.players.map((p, i) => ({
          name: p.name || `Pemain ${i + 1}`,
          score: Number(p.score) || 0,
          cleared: Number(p.cleared) || 0,
          lives: typeof p.lives === 'number' ? p.lives : this.mode === 'solo' ? 1 : 2,
          surrendered: Boolean(p.surrendered)
        }))
      : [{ name: 'Anda', score: 0, cleared: 0, lives: 1, surrendered: false }];
    this.currentTurn = Math.max(0, Math.min(this.players.length - 1, Number(snapshot.currentTurn) || 0));
    this.sequence = snapshot.sequence.map((n) => Number(n) || 0);
    this.inputIndex = 0;
    this.roundLevel = Math.max(1, Number(snapshot.roundLevel) || this.sequence.length);
    this.phase = 'showing';
    this.bestRecord = this.mode === 'solo' ? loadSeqBest(this.tileCount) : null;
    this.isNewBest = false;
    this.winner = null;
    this.winners = [];
    this.endedBySurrender = false;
    this.statusNote = snapshot.statusNote || 'Mengulang urutan ronde ini...';
    this.litTile = -1;
    this.litErrorTile = -1;

    this._resize();
    this.setPaused(false);
    this._emit();
    this._playSequence();
    return true;
  }

  _emit() {
    this.onStateChange?.(this.getState());
  }

  setPaused(paused) {
    const next = Boolean(paused);
    if (this.paused === next) return;
    this.paused = next;
    if (next) {
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      return;
    }
    if (!this.rafId) {
      this._startLoop();
    }
  }

  _startLoop() {
    if (this.paused || this.rafId) return;
    const tick = () => {
      if (this.paused) {
        this.rafId = null;
        return;
      }
      this._render();
      if (!this.paused) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  _render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Rich forest tabletop surface
    ctx.fillStyle = '#1F4536';
    drawRoundedRect(ctx, 0, 0, this.width, this.height, 12);
    ctx.fill();

    // Active player wood/heritage rim
    const activeAccent =
      this.phase === 'input'
        ? PLAYER_PALETTES[this.currentTurn % PLAYER_PALETTES.length].accent
        : '#5A4030';
    ctx.lineWidth = 4;
    ctx.strokeStyle = activeAccent;
    drawRoundedRect(ctx, 2, 2, this.width - 4, this.height - 4, 11);
    ctx.stroke();

    for (let i = 0; i < this.tileRects.length; i += 1) {
      const rect = this.tileRects[i];
      const spec = TILE_SPECS[i % TILE_SPECS.length];
      const isLit = this.litTile === i;
      const isErr = this.litErrorTile === i;
      const isHovered = this._canPressTile() && this.hoverTile === i;
      const lift = isLit ? 4 : isHovered ? 2 : 0;

      // Grounded shadow
      ctx.fillStyle = 'rgba(15, 11, 8, 0.36)';
      drawRoundedRect(ctx, rect.x + 2, rect.y + 5 - lift * 0.4, rect.w, rect.h, 14);
      ctx.fill();

      // Tile face
      ctx.fillStyle = isErr ? '#9E322B' : isLit ? spec.lit : spec.fill;
      drawRoundedRect(ctx, rect.x, rect.y - lift, rect.w, rect.h, 14);
      ctx.fill();

      // Brass/cream woodblock border
      ctx.lineWidth = isLit ? 3.5 : 2;
      ctx.strokeStyle = isLit ? '#FCF8F0' : 'rgba(250, 243, 227, 0.34)';
      ctx.stroke();

      // Inner emblem in warm cream badge
      const badgeR = rect.w * 0.27;
      ctx.beginPath();
      ctx.arc(rect.x + rect.w / 2, rect.y - lift + rect.h / 2, badgeR, 0, Math.PI * 2);
      ctx.fillStyle = isLit ? '#FCF8F0' : 'rgba(252, 248, 240, 0.9)';
      ctx.fill();

      drawSymbol(ctx, spec.symbolId, rect.x + rect.w / 2, rect.y - lift + rect.h / 2, rect.w * 0.42);

      // Keyboard shortcut number in top-left
      ctx.font = `700 ${Math.max(11, Math.floor(rect.w * 0.12))}px "Bricolage Grotesque", sans-serif`;
      ctx.fillStyle = isLit ? '#241A14' : spec.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(String(i + 1), rect.x + 11, rect.y - lift + 9);

      if (this.showFocus && this.focusTile === i) {
        ctx.strokeStyle = '#E5B04D';
        ctx.lineWidth = 3;
        ctx.setLineDash([5, 3]);
        drawRoundedRect(ctx, rect.x - 4, rect.y - lift - 4, rect.w + 8, rect.h + 8, 17);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    ctx.restore();
  }

  stop() {
    this._clearTimers();
    this.onlineInput = null;
    this.onlineCue = '';
    this.phase = 'idle';
    this.setPaused(true);
  }

  destroy() {
    this._clearTimers();
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this._resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('click', this._onClick);
    this.canvas.removeEventListener('keydown', this._onKeyDown);
  }
}
