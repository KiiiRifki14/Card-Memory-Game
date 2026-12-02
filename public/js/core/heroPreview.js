import { drawSymbol, getSymbolMeta } from '../shared/symbols.js';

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

const ORGANIC_TILTS = [-0.022, 0.016, -0.018, 0.02, -0.015, 0.022];

// Interactive miniature tabletop canvas for the Meja Main landing hero (with pause toggle for R-39)
export class HeroPreviewCanvas {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
    this.paused = this.reducedMotion;

    // 6-card mini deck (3 matching heritage pairs)
    this.cards = [
      { symbolId: 0, open: true, flip: 1, hover: 0, matched: false },
      { symbolId: 2, open: false, flip: 0, hover: 0, matched: false },
      { symbolId: 14, open: false, flip: 0, hover: 0, matched: false },
      { symbolId: 2, open: false, flip: 0, hover: 0, matched: false },
      { symbolId: 0, open: true, flip: 1, matched: false, hover: 0 },
      { symbolId: 14, open: false, flip: 0, hover: 0, matched: false }
    ];
    this.rects = [];
    this.rings = [];
    this.sparks = [];
    this.celebratedPairKeys = new Set(['0']);
    this.hoverIdx = -1;
    this.width = 480;
    this.height = 330;
    this.dpr = 1;
    this.autoTimer = 0;
    this.stepIdx = 0;
    this.lastTime = performance.now();
    this.rafId = null;

    this._bindEvents();
    this._resize();
    this._startLoop();
  }

  _bindEvents() {
    this._resizeObserver = new ResizeObserver(() => this._resize());
    if (this.canvas.parentElement) {
      this._resizeObserver.observe(this.canvas.parentElement);
    }

    this._onMove = (e) => {
      const idx = this._hit(e.clientX, e.clientY);
      this.hoverIdx = idx;
      this.canvas.style.cursor = idx !== -1 ? 'pointer' : 'default';
    };

    this._onLeave = () => {
      this.hoverIdx = -1;
      this.canvas.style.cursor = 'default';
    };

    this._onClick = (e) => {
      const idx = this._hit(e.clientX, e.clientY);
      if (idx !== -1) {
        this.cards[idx].open = !this.cards[idx].open;
        this.autoTimer = 0;
        this._checkOpenPairs();
      }
    };

    this.canvas.addEventListener('pointermove', this._onMove);
    this.canvas.addEventListener('pointerleave', this._onLeave);
    this.canvas.addEventListener('click', this._onClick);
  }

  _checkOpenPairs() {
    if (this.reducedMotion) return;
    const bySymbol = new Map();
    this.cards.forEach((c, idx) => {
      if (c.open) {
        if (!bySymbol.has(c.symbolId)) bySymbol.set(c.symbolId, []);
        bySymbol.get(c.symbolId).push(idx);
      }
    });

    const nextKeys = new Set();
    for (const [symbolId, indices] of bySymbol.entries()) {
      if (indices.length >= 2) {
        const key = String(symbolId);
        nextKeys.add(key);
        if (!this.celebratedPairKeys.has(key)) {
          this._spawnPairFx(indices, symbolId);
        }
      }
    }
    this.celebratedPairKeys = nextKeys;
  }

  _spawnPairFx(indices, symbolId) {
    const meta = getSymbolMeta(symbolId);
    const accent = meta ? meta.band : '#D99B26';
    for (const idx of indices) {
      const r = this.rects[idx];
      if (!r) continue;
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      this.rings.push({
        x: cx,
        y: cy,
        maxRadius: Math.max(r.w, r.h) * 0.72,
        color: '#E8B84B',
        ageMs: 0,
        durationMs: 620
      });
      for (let i = 0; i < 6; i += 1) {
        const angle = (Math.PI * 2 * i) / 6 + (Math.random() - 0.5) * 0.4;
        const speed = 28 + Math.random() * 44;
        this.sparks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 18,
          size: 2.2 + Math.random() * 2.2,
          color: i % 2 === 0 ? '#E8B84B' : accent,
          ageMs: 0,
          durationMs: 520 + Math.random() * 140
        });
      }
    }
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
  }

  togglePause() {
    this.paused = !this.paused;
    return this.paused;
  }

  _resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.floor(rect.width);
    this.height = Math.floor(rect.height);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    const cols = 3;
    const rows = 2;
    const pad = 22;
    const gap = 14;
    const availW = this.width - pad * 2;
    const availH = this.height - pad * 2;
    let cardW = (availW - gap * (cols - 1)) / cols;
    let cardH = cardW / 0.82;
    if (cardH * rows + gap * (rows - 1) > availH) {
      cardH = (availH - gap * (rows - 1)) / rows;
      cardW = cardH * 0.82;
    }
    const startX = (this.width - (cardW * cols + gap * (cols - 1))) / 2;
    const startY = (this.height - (cardH * rows + gap * (rows - 1))) / 2;

    this.rects = this.cards.map((_, i) => ({
      x: startX + (i % cols) * (cardW + gap),
      y: startY + Math.floor(i / cols) * (cardH + gap),
      w: cardW,
      h: cardH
    }));
  }

  _hit(cx, cy) {
    const r = this.canvas.getBoundingClientRect();
    const x = cx - r.left;
    const y = cy - r.top;
    return this.rects.findIndex((c) => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
  }

  _startLoop() {
    const steps = [
      () => this._setOpen([0, 4]),
      () => this._setOpen([1, 3]),
      () => this._setOpen([2, 5]),
      () => this._setOpen([0, 1, 2, 3, 4, 5])
    ];

    const loop = (now) => {
      const dt = Math.min(48, Math.max(1, now - this.lastTime));
      this.lastTime = now;

      if (!this.paused) {
        this.autoTimer += dt;
        if (this.autoTimer >= 2400) {
          this.autoTimer = 0;
          this.stepIdx = (this.stepIdx + 1) % steps.length;
          steps[this.stepIdx]();
          this._checkOpenPairs();
        }
      }

      for (let i = 0; i < this.cards.length; i += 1) {
        const c = this.cards[i];
        const target = c.open ? 1 : 0;
        if (this.reducedMotion) {
          c.flip = target;
          c.hover = this.hoverIdx === i ? 1 : 0;
        } else {
          if (c.flip < target) c.flip = Math.min(1, c.flip + dt / 250);
          else if (c.flip > target) c.flip = Math.max(0, c.flip - dt / 250);

          const targetHover = this.hoverIdx === i ? 1 : 0;
          if (c.hover < targetHover) c.hover = Math.min(1, c.hover + dt / 120);
          else if (c.hover > targetHover) c.hover = Math.max(0, c.hover - dt / 120);
        }
      }

      const dtSec = dt / 1000;
      this.rings = this.rings.filter((ring) => {
        ring.ageMs += dt;
        return ring.ageMs < ring.durationMs;
      });
      this.sparks = this.sparks.filter((s) => {
        s.ageMs += dt;
        s.x += s.vx * dtSec;
        s.y += s.vy * dtSec;
        s.vy += 120 * dtSec;
        return s.ageMs < s.durationMs;
      });

      this._render();
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  _setOpen(indices) {
    const set = new Set(indices);
    this.cards.forEach((c, idx) => {
      c.open = set.has(idx);
    });
  }

  _render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // Forest felt inlay inside warm oak tabletop frame
    ctx.fillStyle = '#1F4D36';
    drawRoundedRect(ctx, 0, 0, this.width, this.height, 10);
    ctx.fill();

    // Soft overhead lamp glow on tabletop felt
    const lampGrad = ctx.createRadialGradient(
      this.width * 0.5,
      this.height * 0.35,
      16,
      this.width * 0.5,
      this.height * 0.5,
      Math.max(this.width, this.height) * 0.65
    );
    lampGrad.addColorStop(0, 'rgba(255, 240, 200, 0.1)');
    lampGrad.addColorStop(1, 'rgba(12, 26, 18, 0.28)');
    ctx.fillStyle = lampGrad;
    drawRoundedRect(ctx, 0, 0, this.width, this.height, 10);
    ctx.fill();

    // Fine inner amber rule
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(245, 184, 61, 0.34)';
    drawRoundedRect(ctx, 7, 7, this.width - 14, this.height - 14, 7);
    ctx.stroke();

    // 4 Brass corner rivets
    const rivetInset = 14;
    const rivets = [
      [rivetInset, rivetInset],
      [this.width - rivetInset, rivetInset],
      [rivetInset, this.height - rivetInset],
      [this.width - rivetInset, this.height - rivetInset]
    ];
    ctx.fillStyle = 'rgba(245, 184, 61, 0.58)';
    for (const [rx, ry] of rivets) {
      ctx.beginPath();
      ctx.arc(rx, ry, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Expanding brass match rings underneath cards
    for (const ring of this.rings) {
      const t = Math.min(1, ring.ageMs / ring.durationMs);
      const radius = 14 + ring.maxRadius * (1 - Math.pow(1 - t, 3));
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.55;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2.4 - t * 1.4;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (let i = 0; i < this.cards.length; i += 1) {
      const c = this.cards[i];
      const r = this.rects[i];
      if (!r) continue;
      const scaleX = Math.max(0.03, Math.abs(Math.cos(c.flip * Math.PI)));
      const showFront = c.flip >= 0.5;
      const hoverScale = 1 + c.hover * 0.03;
      const lift = c.hover * 4.5 + Math.sin(c.flip * Math.PI) * 6;
      const baseTilt = this.reducedMotion ? 0 : (ORGANIC_TILTS[i % ORGANIC_TILTS.length] || 0);
      const tilt = baseTilt * (1 - c.hover * 0.85) * (1 - c.flip * 0.5);

      ctx.save();
      ctx.translate(r.x + r.w / 2, r.y + r.h / 2 - lift);
      ctx.rotate(tilt);
      ctx.scale(scaleX * hoverScale, hoverScale);

      ctx.fillStyle = 'rgba(12, 9, 7, 0.36)';
      drawRoundedRect(ctx, -r.w / 2 + 2, -r.h / 2 + 4 + lift * 0.3, r.w, r.h, 10);
      ctx.fill();

      if (!showFront) {
        ctx.fillStyle = '#263948';
        drawRoundedRect(ctx, -r.w / 2, -r.h / 2, r.w, r.h, 10);
        ctx.fill();
        ctx.lineWidth = c.hover > 0.2 ? 2 : 1.5;
        ctx.strokeStyle = c.hover > 0.2 ? '#E8B84B' : '#C99B3B';
        ctx.stroke();

        // Inner engraved rim
        ctx.strokeStyle = 'rgba(230, 218, 198, 0.28)';
        ctx.lineWidth = 1;
        drawRoundedRect(ctx, -r.w / 2 + 6, -r.h / 2 + 6, r.w - 12, r.h - 12, 6);
        ctx.stroke();

        const d = Math.min(r.w, r.h) * 0.22;
        ctx.fillStyle = 'rgba(229, 176, 77, 0.22)';
        ctx.strokeStyle = '#E5B04D';
        ctx.beginPath();
        ctx.moveTo(0, -d);
        ctx.lineTo(d * 0.78, 0);
        ctx.lineTo(0, d);
        ctx.lineTo(-d * 0.78, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(0, 0, Math.max(2, d * 0.16), 0, Math.PI * 2);
        ctx.fillStyle = '#E6DAC6';
        ctx.fill();
      } else {
        const meta = getSymbolMeta(c.symbolId);
        ctx.fillStyle = meta.tint;
        drawRoundedRect(ctx, -r.w / 2, -r.h / 2, r.w, r.h, 10);
        ctx.fill();

        ctx.save();
        drawRoundedRect(ctx, -r.w / 2, -r.h / 2, r.w, r.h, 10);
        ctx.clip();
        ctx.fillStyle = meta.band;
        ctx.fillRect(-r.w / 2, -r.h / 2, r.w, 5);

        // Specular sheen sweep while card lands face-up
        if (!this.reducedMotion && c.flip > 0.5 && c.flip < 0.94) {
          const sheenT = (c.flip - 0.5) / 0.44;
          const sx = -r.w * 0.9 + sheenT * (r.w * 1.8);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
          ctx.beginPath();
          ctx.moveTo(sx - 10, -r.h / 2);
          ctx.lineTo(sx + 10, -r.h / 2);
          ctx.lineTo(sx - 6, r.h / 2);
          ctx.lineTo(sx - 26, r.h / 2);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        ctx.lineWidth = c.hover > 0.2 ? 2 : 1.6;
        ctx.strokeStyle = c.hover > 0.2 ? '#D99B26' : '#D2C4AA';
        drawRoundedRect(ctx, -r.w / 2, -r.h / 2, r.w, r.h, 10);
        ctx.stroke();

        drawSymbol(ctx, c.symbolId, 0, 4, Math.min(r.w, r.h) * 0.64);

        const fontSize = Math.max(9, Math.min(12, Math.floor(Math.min(r.w, r.h) * 0.14)));
        ctx.font = `700 ${fontSize}px "Baloo 2", sans-serif`;
        ctx.fillStyle = meta.ink;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(String(meta.number), -r.w / 2 + 8, -r.h / 2 + 9);
      }
      ctx.restore();
    }

    // Matte celebration sparks
    for (const s of this.sparks) {
      const alpha = 1 - Math.min(1, s.ageMs / s.durationMs);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  destroy() {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this._resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointermove', this._onMove);
    this.canvas.removeEventListener('pointerleave', this._onLeave);
    this.canvas.removeEventListener('click', this._onClick);
  }
}
