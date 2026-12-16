import { PLAYER_PALETTES, computeOptimalGrid, getCanvasPointerPos } from '../../js/shared/rules.js?v=39';
import { drawCardBack, drawCardFront, getSymbolMeta } from '../../js/shared/symbols.js';

const PALETTE = {
  feltBase: '#1F4D36',
  walnutEdge: '#8A5A30',
  cardBack: '#263948',
  cardBackRim: '#F5B83D',
  cardBackPattern: '#FBF1DE',
  cardFront: '#FFFAF0',
  cardFrontBorder: '#DEC9A8',
  cardShadow: 'rgba(18, 12, 8, 0.38)',
  p1Accent: '#C6422C',
  p1Soft: '#FCECE8',
  p2Accent: '#275D85',
  p2Soft: '#E7F1F8',
  mismatchRim: '#A83328',
  focusRing: '#F5B83D',
  peekBarTrack: 'rgba(20, 28, 24, 0.45)',
  peekBarFill: '#F5B83D',
  hoverBrassRim: '#FFD067'
};

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutBack(t) {
  const c1 = 1.45;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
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

export class CanvasBoard {
  constructor(canvas, { onCardClick, onHoverCard } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onCardClick = onCardClick;
    this.onHoverCard = onHoverCard;

    this.cards = [];
    this.visualCards = [];
    this.cardRects = [];
    this.cardCount = 16;
    this.cols = 4;
    this.rows = 4;
    this.canInteract = false;
    this.mode = 'solo';

    // Smooth visual progress bar along tabletop top rim (used for peek or turn countdown)
    this.topBarRatio = 0;
    this.topBarColor = PALETTE.peekBarFill;
    this.frameColor = PALETTE.walnutEdge;
    this.turnBannerText = '';
    this.turnBannerMs = 0;
    this._lastTurnBannerKey = '';

    this.hoverIndex = -1;
    this.focusIndex = 0;
    this.showFocusRing = false;

    this.particles = [];
    this.rings = [];
    this.popups = [];
    this.lastProcessedEventId = null;

    this.width = 960;
    this.height = 540;
    this.dpr = window.devicePixelRatio || 1;
    this.reducedMotion = false;

    this.setReducedMotion = (flag) => {
      this.reducedMotion = Boolean(flag);
      this._dirty = true;
    };

    this.feltPattern = this._buildFeltPattern();
    this._spriteCache = new Map();
    this._bgLayer = null;
    this._bgKey = '';
    this._dirty = true;
    this.rafId = null;
    this.paused = true;
    this.lastFrameTime = performance.now();

    this._bindEvents();
    this._resize();
  }

  _buildFeltPattern() {
    const off = document.createElement('canvas');
    off.width = 96;
    off.height = 96;
    const octx = off.getContext('2d');
    octx.fillStyle = PALETTE.feltBase;
    octx.fillRect(0, 0, 96, 96);

    let seed = 42;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };

    for (let i = 0; i < 420; i += 1) {
      const x = Math.floor(rand() * 96);
      const y = Math.floor(rand() * 96);
      octx.fillStyle = rand() > 0.5 ? 'rgba(255, 250, 240, 0.025)' : 'rgba(14, 24, 19, 0.045)';
      octx.fillRect(x, y, 1, 1);
    }
    return this.ctx.createPattern(off, 'repeat');
  }

  _bindEvents() {
    this._resizeObserver = new ResizeObserver(() => this._resize());
    if (this.canvas.parentElement) {
      this._resizeObserver.observe(this.canvas.parentElement);
    }

    this._onPointerMove = (e) => {
      if (e.pointerType === 'touch') return;
      const idx = this._hitTest(e.clientX, e.clientY);
      const clickable = this._isCardClickable(idx);
      if (idx !== this.hoverIndex && clickable) {
        this.onHoverCard?.();
      }
      this.hoverIndex = idx;
      this.canvas.style.cursor = clickable ? 'pointer' : 'default';
    };

    this._onPointerLeave = () => {
      this.hoverIndex = -1;
      this.canvas.style.cursor = 'default';
    };

    this._onClick = (e) => {
      this.showFocusRing = false;
      const idx = this._hitTest(e.clientX, e.clientY);
      if (idx !== -1) {
        this.focusIndex = idx;
      }
      if (this._isCardClickable(idx)) {
        this.onCardClick?.(idx);
      }
    };

    this._onKeyDown = (e) => {
      if (!this.cards.length) return;
      const total = this.cards.length;
      const cols = this.cols;
      let handled = true;

      if (e.key === 'ArrowRight') {
        this.showFocusRing = true;
        this.focusIndex = (this.focusIndex + 1) % total;
      } else if (e.key === 'ArrowLeft') {
        this.showFocusRing = true;
        this.focusIndex = (this.focusIndex - 1 + total) % total;
      } else if (e.key === 'ArrowDown') {
        this.showFocusRing = true;
        this.focusIndex = (this.focusIndex + cols) % total;
      } else if (e.key === 'ArrowUp') {
        this.showFocusRing = true;
        this.focusIndex = (this.focusIndex - cols + total) % total;
      } else if (e.key === 'Enter' || e.key === ' ') {
        this.showFocusRing = true;
        if (this._isCardClickable(this.focusIndex)) {
          this.onCardClick?.(this.focusIndex);
        }
      } else {
        handled = false;
      }

      if (handled) {
        this._dirty = true;
        e.preventDefault();
      }
    };

    this._onFocus = () => {
      this.showFocusRing = true;
      this._dirty = true;
    };

    this._onBlur = () => {
      this.showFocusRing = false;
      this._dirty = true;
    };

    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('click', this._onClick);
    this.canvas.addEventListener('keydown', this._onKeyDown);
    this.canvas.addEventListener('focus', this._onFocus);
    this.canvas.addEventListener('blur', this._onBlur);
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
    if (this.width !== width || this.height !== height) {
      this._spriteCache.clear();
      this._bgLayer = null;
    }
    this.width = width;
    this.height = height;

    if (this.canvas.width !== targetW) this.canvas.width = targetW;
    if (this.canvas.height !== targetH) this.canvas.height = targetH;
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;

    this._computeLayout();
    this._dirty = true;
    if (!this.paused && this.cards.length > 0) {
      this._dirty = false;
      this._render(performance.now());
    }
  }

  _computeLayout() {
    const isCompactViewport = this.height <= 440 || this.width <= 640;
    const padX = this.cardCount > 80 || isCompactViewport ? 8 : 16;
    const padY = this.cardCount > 80 || isCompactViewport ? 8 : 16;
    const availW = Math.max(120, this.width - padX * 2);
    const availH = Math.max(120, this.height - padY * 2);

    const grid = computeOptimalGrid(this.cardCount, availW, availH);
    this.cols = grid.cols;
    this.rows = grid.rows;

    const { cardW, cardH, gap, cols, rows } = grid;
    const totalH = cardH * rows + gap * (rows - 1);
    const startY = (this.height - totalH) / 2;

    this.cardRects = [];
    for (let i = 0; i < this.cardCount; i += 1) {
      const row = Math.floor(i / cols);
      const col = i % cols;
      const cardsInThisRow =
        row === rows - 1 ? this.cardCount - row * cols : cols;
      const rowWidth = cardW * cardsInThisRow + gap * (cardsInThisRow - 1);
      const rowStartX = (this.width - rowWidth) / 2;

      this.cardRects.push({
        x: rowStartX + col * (cardW + gap),
        y: startY + row * (cardH + gap),
        w: cardW,
        h: cardH
      });
    }
  }

  _hitTest(clientX, clientY) {
    const { x, y } = getCanvasPointerPos(this.canvas, clientX, clientY, this.width, this.height);

    for (let i = 0; i < this.cardRects.length; i += 1) {
      const c = this.cardRects[i];
      if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) {
        return i;
      }
    }
    return -1;
  }

  _isCardClickable(index) {
    if (!this.canInteract || index < 0 || index >= this.cards.length) return false;
    const card = this.cards[index];
    return Boolean(card && !card.faceUp && card.matchedBy === null);
  }

  setTopBar(ratio, color = PALETTE.peekBarFill) {
    const nextRatio = clamp01(Number(ratio) || 0);
    if (nextRatio !== this.topBarRatio || (color && color !== this.topBarColor)) {
      this.topBarRatio = nextRatio;
      if (color) this.topBarColor = color;
      this._dirty = true;
    }
  }

  _triggerDealWave() {
    const total = Math.max(1, this.visualCards.length);
    for (let i = 0; i < total; i += 1) {
      const vis = this.visualCards[i];
      if (!vis) continue;
      if (this.reducedMotion) {
        vis.dealProgress = 1;
        vis.dealDelayMs = 0;
      } else {
        vis.dealProgress = 0;
        // Total wave always finishes cleanly within ~340ms + 240ms travel
        const row = Math.floor(i / Math.max(1, this.cols));
        const col = i % Math.max(1, this.cols);
        const orderRatio = (row + col) / Math.max(1, this.cols + this.rows - 2);
        vis.dealDelayMs = Math.round(orderRatio * 260);
      }
    }
  }

  setState({ deck, cardCount, canInteract, mode, lastEvent, topBarRatio = 0, topBarColor, frameColor, turnLabel = '' }) {
    this._dirty = true;
    const countChanged = this.cardCount !== cardCount || this.visualCards.length !== deck.length;
    this.cardCount = cardCount;
    this.canInteract = Boolean(canInteract);
    this.mode = mode || 'solo';
    this.topBarRatio = clamp01(Number(topBarRatio) || 0);
    if (topBarColor) this.topBarColor = topBarColor;
    this.frameColor = frameColor || PALETTE.walnutEdge;
    if (this.mode !== 'solo' && turnLabel) {
      const nextKey = `${turnLabel}|${this.frameColor}`;
      if (nextKey !== this._lastTurnBannerKey) {
        this._lastTurnBannerKey = nextKey;
        this.turnBannerText = turnLabel;
        this.turnBannerMs = this.reducedMotion ? 0 : 1250;
      }
    } else {
      this._lastTurnBannerKey = '';
      this.turnBannerText = '';
      this.turnBannerMs = 0;
    }
    this.cards = deck.map((c) => ({ ...c }));

    if (countChanged) {
      this.visualCards = deck.map((c) => ({
        flip: c.faceUp || c.matchedBy !== null || c.hinted ? 1 : 0,
        cachedSymbolId: c.symbolId,
        hover: 0,
        shakeMs: 0,
        matchPulseMs: 0,
        flipBounceMs: 0,
        dealProgress: this.reducedMotion ? 1 : 0,
        dealDelayMs: 0
      }));
      this.particles = [];
      this.rings = [];
      this.popups = [];
      this.focusIndex = 0;
      this.lastProcessedEventId = null;
      this._computeLayout();
      this._triggerDealWave();
    } else {
      for (let i = 0; i < deck.length; i += 1) {
        const card = deck[i];
        const vis = this.visualCards[i];
        if (card.symbolId !== null && card.symbolId !== undefined) {
          vis.cachedSymbolId = card.symbolId;
        }
        if (this.reducedMotion) {
          vis.flip = card.faceUp || card.matchedBy !== null || card.hinted ? 1 : 0;
        }
      }
    }

    if (lastEvent && lastEvent.id && lastEvent.id !== this.lastProcessedEventId) {
      this.lastProcessedEventId = lastEvent.id;
      this._handleEventEffect(lastEvent);
    }

    this.canvas.style.cursor = this._isCardClickable(this.hoverIndex) ? 'pointer' : 'default';
  }

  _handleEventEffect(event) {
    if (event.type === 'game_started' || event.type === 'peek_started') {
      this._triggerDealWave();
      return;
    }

    if (event.type === 'mismatch' && Array.isArray(event.indices)) {
      for (const idx of event.indices) {
        if (this.visualCards[idx]) {
          this.visualCards[idx].shakeMs = this.reducedMotion ? 0 : 340;
        }
      }
    } else if (event.type === 'match' && Array.isArray(event.indices)) {
      const palette =
        this.mode === 'solo'
          ? PLAYER_PALETTES[0]
          : PLAYER_PALETTES[event.playerIndex % PLAYER_PALETTES.length] || PLAYER_PALETTES[0];
      const accent = palette.accent;

      let sumX = 0;
      let sumY = 0;
      let validCount = 0;

      for (const idx of event.indices) {
        if (this.visualCards[idx]) {
          this.visualCards[idx].matchPulseMs = this.reducedMotion ? 0 : 420;
        }
        const r = this.cardRects[idx];
        if (r) {
          const cx = r.x + r.w / 2;
          const cy = r.y + r.h / 2;
          sumX += cx;
          sumY += cy;
          validCount += 1;
          if (!this.reducedMotion) {
            this.rings.push({
              x: cx,
              y: cy,
              maxRadius: Math.max(r.w, r.h) * 0.78,
              color: accent,
              ageMs: 0,
              durationMs: 560
            });
            this._spawnConfetti(cx, cy, accent);
          }
        }
      }

      if (validCount > 0 && event.points) {
        const doubleTag = event.doubled ? ' 2x' : '';
        const label =
          event.streak && event.streak > 1
            ? `+${event.points}${doubleTag} (Seri ${event.streak}x)`
            : `+${event.points}${doubleTag}`;
        this.popups.push({
          x: sumX / validCount,
          y: sumY / validCount,
          text: label,
          color: accent,
          ageMs: 0,
          durationMs: 1100
        });
      }
    } else if (event.type === 'skill_used') {
      if (event.shuffled) {
        for (let i = 0; i < this.cards.length; i += 1) {
          const c = this.cards[i];
          if (!c.faceUp && c.matchedBy === null && this.visualCards[i]) {
            this.visualCards[i].shakeMs = this.reducedMotion ? 0 : 280;
          }
        }
      }
      if (!this.reducedMotion) {
        for (let i = 0; i < this.cards.length; i += 1) {
          if (this.cards[i]?.hinted && this.cardRects[i]) {
            const r = this.cardRects[i];
            this.rings.push({
              x: r.x + r.w / 2,
              y: r.y + r.h / 2,
              maxRadius: Math.max(r.w, r.h) * 0.65,
              color: '#E8B84B',
              ageMs: 0,
              durationMs: 540
            });
          }
        }
      }
    }
  }

  _spawnConfetti(x, y, accent) {
    const colors = [accent, '#D99B26', '#FAF6EE', '#4E8268'];
    for (let i = 0; i < 12; i += 1) {
      const angle = (Math.PI * 2 * i) / 12 + (Math.random() - 0.5) * 0.38;
      const speed = 48 + Math.random() * 82;
      this.particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 30,
        size: 2.6 + Math.random() * 3.1,
        color: colors[i % colors.length],
        rot: Math.random() * Math.PI,
        vRot: (Math.random() - 0.5) * 7,
        ageMs: 0,
        durationMs: 640 + Math.random() * 240
      });
    }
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
    this._dirty = true;
    this.lastFrameTime = performance.now();
    if (!this.rafId) {
      this._startLoop();
    }
  }

  _startLoop() {
    if (this.paused || this.rafId) return;
    const tick = (now) => {
      if (this.paused) {
        this.rafId = null;
        return;
      }
      const dtMs = Math.min(48, Math.max(1, now - this.lastFrameTime));
      this.lastFrameTime = now;
      const animating = this._update(dtMs);
      // Idle frames are skipped entirely: a static 200-card board costs ~0 CPU
      if (animating || this._dirty) {
        this._dirty = false;
        this._render(now);
      }
      if (!this.paused) {
        this.rafId = requestAnimationFrame(tick);
      } else {
        this.rafId = null;
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  markDirty() {
    this._dirty = true;
  }

  // Pre-rendered card bitmaps (shadow + face) so each frame is a cheap drawImage per card
  _getCardSprite(key, w, h, compact, paint) {
    let sprite = this._spriteCache.get(key);
    if (sprite) return sprite;
    const pad = 4;
    const shadowY = compact ? 1.5 : 2.8;
    const off = document.createElement('canvas');
    off.width = Math.ceil((w + pad * 2) * this.dpr);
    off.height = Math.ceil((h + pad * 2 + shadowY) * this.dpr);
    const octx = off.getContext('2d');
    octx.scale(this.dpr, this.dpr);
    octx.translate(pad + w / 2, pad + h / 2);
    const radius = Math.max(4, Math.min(11, Math.min(w, h) * 0.11));
    octx.fillStyle = PALETTE.cardShadow;
    drawRoundedRect(octx, -w / 2 + 1, -h / 2 + shadowY, w, h, radius);
    octx.fill();
    paint(octx, -w / 2, -h / 2);
    sprite = { canvas: off, pad, cssW: w + pad * 2, cssH: h + pad * 2 + shadowY };
    this._spriteCache.set(key, sprite);
    return sprite;
  }

  _getBackgroundLayer() {
    const key = `${this.width}x${this.height}@${this.dpr}|${this.frameColor}`;
    if (this._bgLayer && this._bgKey === key) return this._bgLayer;
    const off = document.createElement('canvas');
    off.width = Math.floor(this.width * this.dpr);
    off.height = Math.floor(this.height * this.dpr);
    const ctx = off.getContext('2d');
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = this.feltPattern || PALETTE.feltBase;
    drawRoundedRect(ctx, 0, 0, this.width, this.height, 10);
    ctx.fill();

    const edgeGrad = ctx.createRadialGradient(
      this.width / 2,
      this.height * 0.45,
      Math.min(this.width, this.height) * 0.16,
      this.width / 2,
      this.height / 2,
      Math.max(this.width, this.height) * 0.72
    );
    edgeGrad.addColorStop(0, 'rgba(250, 243, 227, 0.055)');
    edgeGrad.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
    edgeGrad.addColorStop(1, 'rgba(12, 20, 16, 0.3)');
    ctx.fillStyle = edgeGrad;
    drawRoundedRect(ctx, 0, 0, this.width, this.height, 10);
    ctx.fill();

    ctx.lineWidth = 6;
    ctx.strokeStyle = this.frameColor || PALETTE.walnutEdge;
    drawRoundedRect(ctx, 3, 3, this.width - 6, this.height - 6, 9);
    ctx.stroke();

    const rivetOffset = 14;
    ctx.fillStyle = 'rgba(232, 184, 75, 0.48)';
    for (const [rx, ry] of [
      [rivetOffset, rivetOffset],
      [this.width - rivetOffset, rivetOffset],
      [rivetOffset, this.height - rivetOffset],
      [this.width - rivetOffset, this.height - rivetOffset]
    ]) {
      ctx.beginPath();
      ctx.arc(rx, ry, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    this._bgLayer = off;
    this._bgKey = key;
    return off;
  }

  _update(dtMs) {
    const flipSpeed = dtMs / 225;
    const hoverSpeed = dtMs / 115;
    const dealSpeed = dtMs / 250;
    let animating = false;

    for (let i = 0; i < this.cards.length; i += 1) {
      const card = this.cards[i];
      const vis = this.visualCards[i];
      if (!vis) continue;

      if (vis.dealProgress < 1) {
        animating = true;
        if (this.reducedMotion) {
          vis.dealProgress = 1;
        } else if (vis.dealDelayMs > 0) {
          vis.dealDelayMs = Math.max(0, vis.dealDelayMs - dtMs);
        } else {
          vis.dealProgress = Math.min(1, vis.dealProgress + dealSpeed);
        }
      }

      const prevFlip = vis.flip;
      const targetFlip = card.faceUp || card.matchedBy !== null || card.hinted ? 1 : 0;
      if (vis.flip !== targetFlip) animating = true;
      if (this.reducedMotion) {
        vis.flip = targetFlip;
      } else if (vis.flip < targetFlip) {
        vis.flip = Math.min(1, vis.flip + flipSpeed);
        if (prevFlip < 1 && vis.flip === 1) {
          vis.flipBounceMs = 150;
        }
      } else if (vis.flip > targetFlip) {
        vis.flip = Math.max(0, vis.flip - flipSpeed);
      }

      if (vis.flip === 0 && !card.faceUp && card.matchedBy === null && !card.hinted) {
        vis.cachedSymbolId = null;
      }

      const isHovered = this.hoverIndex === i && this._isCardClickable(i);
      const targetHover = isHovered ? 1 : 0;
      if (vis.hover !== targetHover) animating = true;
      if (vis.hover < targetHover) {
        vis.hover = Math.min(1, vis.hover + hoverSpeed);
      } else if (vis.hover > targetHover) {
        vis.hover = Math.max(0, vis.hover - hoverSpeed);
      }

      if (vis.shakeMs > 0 || vis.matchPulseMs > 0 || vis.flipBounceMs > 0) animating = true;

      if (vis.shakeMs > 0) {
        vis.shakeMs = Math.max(0, vis.shakeMs - dtMs);
      }
      if (vis.matchPulseMs > 0) {
        vis.matchPulseMs = Math.max(0, vis.matchPulseMs - dtMs);
      }
      if (vis.flipBounceMs > 0) {
        vis.flipBounceMs = Math.max(0, vis.flipBounceMs - dtMs);
      }
    }

    if (this.rings.length || this.particles.length || this.popups.length) animating = true;

    const dtSec = dtMs / 1000;
    this.rings = this.rings.filter((ring) => {
      ring.ageMs += dtMs;
      return ring.ageMs < ring.durationMs;
    });

    this.particles = this.particles.filter((p) => {
      p.ageMs += dtMs;
      p.x += p.vx * dtSec;
      p.y += p.vy * dtSec;
      p.vy += 195 * dtSec;
      p.rot += p.vRot * dtSec;
      return p.ageMs < p.durationMs;
    });

    this.popups = this.popups.filter((pop) => {
      pop.ageMs += dtMs;
      return pop.ageMs < pop.durationMs;
    });
    if (this.turnBannerMs > 0) {
      this.turnBannerMs = Math.max(0, this.turnBannerMs - dtMs);
      animating = true;
    }
    return animating;
  }

  _render(nowMs = performance.now()) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this._getBackgroundLayer(), 0, 0);
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Top thin progress strip (peek countdown or per-turn countdown, never covers cards)
    if (this.topBarRatio > 0) {
      const barH = 4;
      ctx.fillStyle = PALETTE.peekBarTrack;
      ctx.fillRect(4, 3, this.width - 8, barH);
      ctx.fillStyle = this.topBarColor;
      ctx.fillRect(4, 3, (this.width - 8) * this.topBarRatio, barH);
    }

    // Expanding match / skill shockwave rings beneath cards
    for (const ring of this.rings) {
      const t = clamp01(ring.ageMs / ring.durationMs);
      const radius = 10 + ring.maxRadius * (1 - Math.pow(1 - t, 3));
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.52;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2.6 - t * 1.5;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Cards
    for (let i = 0; i < this.cards.length; i += 1) {
      const rect = this.cardRects[i];
      if (!rect) continue;
      this._drawCard(ctx, i, this.cards[i], this.visualCards[i], rect, nowMs);
    }

    // Matte paper confetti
    for (const p of this.particles) {
      const alpha = 1 - clamp01(p.ageMs / p.durationMs);
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.7);
      ctx.restore();
    }

    // Score popups
    for (const pop of this.popups) {
      const progress = clamp01(pop.ageMs / pop.durationMs);
      const alpha = progress < 0.18 ? progress / 0.18 : 1 - (progress - 0.18) / 0.82;
      const offsetY = -28 * easeInOutCubic(progress);

      ctx.save();
      ctx.globalAlpha = clamp01(alpha);
      ctx.font = '800 14px "Baloo 2", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const textW = ctx.measureText(pop.text).width + 20;
      const px = Math.max(textW / 2 + 10, Math.min(this.width - textW / 2 - 10, pop.x));
      const py = Math.max(24, pop.y + offsetY);

      ctx.fillStyle = '#FCF8F0';
      drawRoundedRect(ctx, px - textW / 2, py - 13, textW, 26, 7);
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = pop.color;
      ctx.stroke();

      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, px, py + 0.5);
      ctx.restore();
    }

    // Brief non-blocking turn-handoff banner in multiplayer
    if (this.turnBannerMs > 0 && this.turnBannerText) {
      const progress = 1 - clamp01(this.turnBannerMs / 1250);
      const alpha = progress < 0.14 ? progress / 0.14 : progress > 0.78 ? (1 - progress) / 0.22 : 1;
      ctx.save();
      ctx.globalAlpha = clamp01(alpha);
      ctx.font = '800 14px "Baloo 2", sans-serif';
      const label = `GILIRAN ${this.turnBannerText}`;
      const pillW = Math.min(this.width - 32, ctx.measureText(label).width + 32);
      const pillH = 30;
      const bx = (this.width - pillW) / 2;
      const by = 14;
      ctx.fillStyle = this.frameColor || PALETTE.walnutEdge;
      drawRoundedRect(ctx, bx, by, pillW, pillH, 15);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#FFF7E4';
      ctx.stroke();
      ctx.fillStyle = '#FFFFFF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, this.width / 2, by + pillH / 2 + 0.5);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawCard(ctx, index, card, vis, rect, nowMs) {
    if (vis.dealProgress <= 0.01) return;

    const dealEase = vis.dealProgress < 1 ? easeOutBack(vis.dealProgress) : 1;
    const dealOffsetY = vis.dealProgress < 1 ? (1 - dealEase) * 18 : 0;
    const dealScale = vis.dealProgress < 1 ? 0.84 + 0.16 * dealEase : 1;

    const p = easeInOutCubic(vis.flip);
    const cosAngle = Math.cos(p * Math.PI);
    const scaleX = Math.max(0.03, Math.abs(cosAngle));
    const showFront = p >= 0.5;

    const minDim = Math.min(rect.w, rect.h);
    const compact = minDim < 58;
    const lift = Math.sin(p * Math.PI) * (compact ? 3 : 6) + vis.hover * (compact ? 2 : 3.5);
    const pulseScale =
      vis.matchPulseMs > 0 ? 1 + Math.sin((vis.matchPulseMs / 420) * Math.PI) * 0.075 : 1;
    const flipBounceScale =
      vis.flipBounceMs > 0 ? 1 + Math.sin((vis.flipBounceMs / 150) * Math.PI) * 0.035 : 1;
    const hoverScale = 1 + vis.hover * (compact ? 0.02 : 0.03);
    const totalScale = dealScale * pulseScale * flipBounceScale * hoverScale;

    const shakeX =
      vis.shakeMs > 0
        ? Math.sin((vis.shakeMs / 340) * Math.PI * 5) * 3.8 * (vis.shakeMs / 340)
        : 0;

    const cx = rect.x + rect.w / 2 + shakeX;
    const cy = rect.y + rect.h / 2 - lift + dealOffsetY;
    const radius = Math.max(4, Math.min(11, minDim * 0.11));

    ctx.save();
    if (vis.dealProgress < 1) {
      ctx.globalAlpha = clamp01(vis.dealProgress * 1.4);
    }
    ctx.translate(cx, cy);
    ctx.scale(scaleX * totalScale, totalScale);

    const roundW = Math.round(rect.w * 10) / 10;
    const roundH = Math.round(rect.h * 10) / 10;
    const blit = (sprite) => {
      ctx.drawImage(
        sprite.canvas,
        -rect.w / 2 - sprite.pad,
        -rect.h / 2 - sprite.pad,
        sprite.cssW,
        sprite.cssH
      );
    };

    if (!showFront) {
      const hovered = vis.hover > 0.25;
      blit(
        this._getCardSprite(`b|${hovered ? 1 : 0}|${roundW}x${roundH}`, rect.w, rect.h, compact, (c, x, y) =>
          drawCardBack(c, x, y, rect.w, rect.h, { isHovered: hovered })
        )
      );
    } else {
      const symbolId =
        card.symbolId !== null && card.symbolId !== undefined
          ? card.symbolId
          : vis.cachedSymbolId;
      const meta =
        symbolId !== null && symbolId !== undefined ? getSymbolMeta(symbolId) : null;

      let customFill = null;
      let customBorder = null;
      if (card.matchedBy !== null) {
        const ownerPalette =
          PLAYER_PALETTES[card.matchedBy % PLAYER_PALETTES.length] || PLAYER_PALETTES[0];
        customFill = this.mode === 'solo' ? '#FAF5E8' : ownerPalette.soft;
        customBorder = this.mode === 'solo' ? '#E6B44C' : ownerPalette.accent;
      } else if (card.hinted) {
        customFill = '#FBF5E4';
        customBorder = '#E8B84B';
      } else if (vis.shakeMs > 0) {
        customBorder = PALETTE.mismatchRim;
      }

      const pairId = meta ? meta.pairId : 1;
      const isMatched = card.matchedBy !== null;
      blit(
        this._getCardSprite(
          `f|${pairId}|${isMatched ? 1 : 0}|${customFill}|${customBorder}|${roundW}x${roundH}`,
          rect.w,
          rect.h,
          compact,
          (c, x, y) =>
            drawCardFront(c, x, y, rect.w, rect.h, pairId, {
              isMatched,
              fillColor: customFill,
              borderColor: customBorder
            })
        )
      );

      if (!this.reducedMotion && p > 0.5 && p < 0.94) {
        ctx.save();
        drawRoundedRect(ctx, -rect.w / 2, -rect.h / 2, rect.w, rect.h, radius);
        ctx.clip();
        const sheenT = (p - 0.5) / 0.44;
        const sx = -rect.w * 0.9 + sheenT * (rect.w * 1.8);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
        ctx.beginPath();
        ctx.moveTo(sx - 9, -rect.h / 2);
        ctx.lineTo(sx + 9, -rect.h / 2);
        ctx.lineTo(sx - 7, rect.h / 2);
        ctx.lineTo(sx - 25, rect.h / 2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Temporary skill hint tag ("INTIP")
      if (card.hinted && !card.faceUp && card.matchedBy === null) {
        const pad = Math.max(2.5, minDim * 0.06);
        const tagW = Math.max(24, Math.min(34, rect.w * 0.44));
        const tagH = Math.max(11, Math.min(15, rect.h * 0.18));
        const tx = rect.w / 2 - pad - tagW;
        const ty = rect.h / 2 - pad - tagH;
        ctx.fillStyle = '#B07A20';
        drawRoundedRect(ctx, tx, ty, tagW, tagH, 3);
        ctx.fill();

        const tFont = Math.max(7, Math.floor(tagH * 0.62));
        ctx.font = `700 ${tFont}px "Nunito", sans-serif`;
        ctx.fillStyle = '#FAF6EE';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('INTIP', tx + tagW / 2, ty + tagH / 2 + 0.5);
      }

      // Owner marker badge in multiplayer modes (P1..P4)
      if (card.matchedBy !== null && this.mode !== 'solo') {
        const ownerPalette =
          PLAYER_PALETTES[card.matchedBy % PLAYER_PALETTES.length] || PLAYER_PALETTES[0];
        const pad = Math.max(2.5, minDim * 0.06);
        const badgeW = Math.max(16, Math.min(24, rect.w * 0.3));
        const badgeH = Math.max(11, Math.min(15, rect.h * 0.2));
        const bx = rect.w / 2 - pad - badgeW;
        const by = rect.h / 2 - pad - badgeH;
        ctx.fillStyle = ownerPalette.accent;
        drawRoundedRect(ctx, bx, by, badgeW, badgeH, 3);
        ctx.fill();

        const bFont = Math.max(7.5, Math.floor(badgeH * 0.66));
        ctx.font = `700 ${bFont}px "Nunito", sans-serif`;
        ctx.fillStyle = '#FAF6EE';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ownerPalette.badge, bx + badgeW / 2, by + badgeH / 2 + 0.5);
      }
    }

    ctx.restore();

    if (this.showFocusRing && this.focusIndex === index) {
      ctx.save();
      ctx.strokeStyle = PALETTE.focusRing;
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 3]);
      drawRoundedRect(ctx, rect.x - 3, rect.y - 3 - lift, rect.w + 6, rect.h + 6, radius + 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  destroy() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this._spriteCache.clear();
    this._bgLayer = null;
    this._resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('click', this._onClick);
    this.canvas.removeEventListener('keydown', this._onKeyDown);
    this.canvas.removeEventListener('focus', this._onFocus);
    this.canvas.removeEventListener('blur', this._onBlur);
  }
}
