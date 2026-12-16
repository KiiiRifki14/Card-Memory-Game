import { getCanvasPointerPos } from '../../js/shared/rules.js?v=39';
import {
  BASE_SLOTS,
  FINISH_CELLS,
  HOME_COLUMN,
  MAIN_TRACK,
  SAFE_GLOBAL_INDICES,
  getGlobalTrackIndex,
  getTokenTargetProgress
} from './domain.js?v=37';

export const LUDO_THEME_COLORS = Object.freeze({
  RED: { fill: '#C6422C', light: '#FCECE8', dark: '#8C2D1D', rim: '#F2A393', shape: 'crown' },
  GREEN: { fill: '#1F6844', light: '#E4F3EB', dark: '#14472E', rim: '#8AD0AA', shape: 'leaf' },
  YELLOW: { fill: '#D99B26', light: '#FDF3D7', dark: '#9B6C10', rim: '#FFE08A', shape: 'star' },
  BLUE: { fill: '#275D85', light: '#E7F1F8', dark: '#183E5A', rim: '#8FC2E8', shape: 'diamond' }
});

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function drawStar(ctx, cx, cy, outerR, innerR, points = 5) {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = (Math.PI / points) * i - Math.PI / 2;
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

export function drawDiceCanvas(ctx, size, value = 1, { rolling = false, angle = 0, bounce = 0 } = {}) {
  const s = size * 0.72;
  const cx = size / 2;
  const cy = size / 2 - bounce * size * 0.14;
  ctx.save();
  ctx.clearRect(0, 0, size, size);
  ctx.translate(cx, cy);
  if (rolling) {
    const pop = 1 + Math.max(0, bounce) * 0.14;
    ctx.scale(pop, pop);
    ctx.rotate(angle);
  }

  // Drop shadow
  ctx.fillStyle = 'rgba(20, 10, 4, 0.34)';
  ctx.beginPath();
  ctx.roundRect(-s / 2 + 2, -s / 2 + 4, s, s, s * 0.22);
  ctx.fill();

  // Warm ivory wooden die
  const grad = ctx.createLinearGradient(-s / 2, -s / 2, s / 2, s / 2);
  grad.addColorStop(0, '#FFFDF7');
  grad.addColorStop(1, '#EAD6B3');
  ctx.fillStyle = grad;
  ctx.strokeStyle = '#5A3A21';
  ctx.lineWidth = Math.max(2, size * 0.04);
  ctx.beginPath();
  ctx.roundRect(-s / 2, -s / 2, s, s, s * 0.22);
  ctx.fill();
  ctx.stroke();

  const pipMap = {
    1: [[0, 0]],
    2: [[-0.25, -0.25], [0.25, 0.25]],
    3: [[-0.25, -0.25], [0, 0], [0.25, 0.25]],
    4: [[-0.25, -0.25], [0.25, -0.25], [-0.25, 0.25], [0.25, 0.25]],
    5: [[-0.25, -0.25], [0.25, -0.25], [0, 0], [-0.25, 0.25], [0.25, 0.25]],
    6: [[-0.25, -0.27], [0.25, -0.27], [-0.25, 0], [0.25, 0], [-0.25, 0.27], [0.25, 0.27]]
  };

  const pips = pipMap[value] || pipMap[1];
  ctx.fillStyle = value === 1 || value === 6 ? '#B63327' : '#2B1A0F';
  const r = value === 1 ? s * 0.11 : s * 0.082;
  for (const [px, py] of pips) {
    ctx.beginPath();
    ctx.arc(px * s, py * s, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export class LudoCanvasBoard {
  constructor(canvas, { onTokenSelect, isReducedMotion, isGameplayMotionDisabled } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onTokenSelect = onTokenSelect;
    this.isReducedMotion = isReducedMotion || (() => false);
    this.isGameplayMotionDisabled = isGameplayMotionDisabled || (() => false);

    this.state = null;
    this.canSelect = false;
    this.hoverTokenId = null;
    this.hitTargets = []; // { tokenId, x, y, r }
    this.animatingMove = null; // { tokenId, color, startOffset, cells, startMs, stepMs, onComplete }
    this.particles = [];
    this.shockwaves = [];
    this.confetti = [];

    this.width = 560;
    this.height = 560;
    this.dpr = 1;
    this.originX = 16;
    this.originY = 16;
    this.cell = 34;
    this.paused = true;
    this.rafId = null;
    this.lastFrame = performance.now();

    this._bindEvents();
    this._resize();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (!this.paused) {
      this._resize();
      if (!this.rafId) {
        this.lastFrame = performance.now();
        this.rafId = requestAnimationFrame((t) => this._loop(t));
      }
    } else if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  setState(state, { canSelect = false } = {}) {
    this.state = state;
    this.canSelect = Boolean(canSelect && state?.phase === 'SELECTING_TOKEN');
    if (state?.phase === 'GAME_OVER' && !this.isReducedMotion() && this.confetti.length === 0) {
      this._spawnConfetti();
    } else if (state?.phase !== 'GAME_OVER') {
      this.confetti = [];
    }
  }

  playStepAnimation({ player, tokenId, fromProgress, stepPath, capturedTokens }, onComplete) {
    if (this.isGameplayMotionDisabled() || !stepPath || stepPath.length === 0) {
      onComplete?.();
      return;
    }
    const tokenIdx = Math.max(0, player.tokens.findIndex((t) => t.id === tokenId));
    const cellFor = (prog) => {
      if (prog === -1) return BASE_SLOTS[player.color][tokenIdx];
      if (prog >= 0 && prog <= 50) return MAIN_TRACK[(player.startOffset + prog) % 52];
      if (prog >= 51 && prog <= 55) return HOME_COLUMN[player.color][prog - 51];
      return FINISH_CELLS[player.color];
    };

    const cells = [cellFor(fromProgress), ...stepPath.map(cellFor)].filter(Boolean);
    if (cells.length < 2) {
      onComplete?.();
      return;
    }
    this.animatingMove = {
      tokenId,
      color: player.color,
      cells,
      startMs: null,
      stepMs: 155,
      lastStepSpoken: -1,
      capturedTokens: capturedTokens || [],
      onComplete
    };
    if (!this.paused && !this.rafId) {
      this.lastFrame = performance.now();
      this.rafId = requestAnimationFrame((t) => this._loop(t));
    }
  }

  skipAnimation() {
    if (this.animatingMove) {
      const cb = this.animatingMove.onComplete;
      this.animatingMove = null;
      cb?.();
    }
  }

  _cellCenter(rowCol) {
    return {
      cx: this.originX + (rowCol[1] + 0.5) * this.cell,
      cy: this.originY + (rowCol[0] + 0.5) * this.cell
    };
  }

  _spawnBurst(cx, cy, color, count = 14) {
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 40 + Math.random() * 95;
      this.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 2.2 + Math.random() * 2.5,
        color,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.2
      });
    }
    this.shockwaves.push({ x: cx, y: cy, color, life: 0, maxLife: 0.42 });
  }

  _spawnConfetti() {
    const colors = ['#C6422C', '#1F6844', '#D99B26', '#275D85', '#FFF8EA'];
    for (let i = 0; i < 48; i += 1) {
      this.confetti.push({
        x: this.originX + Math.random() * this.cell * 15,
        y: this.originY - 10 - Math.random() * 70,
        vx: (Math.random() - 0.5) * 90,
        vy: 85 + Math.random() * 140,
        w: 6 + Math.random() * 5,
        h: 4 + Math.random() * 4,
        rot: Math.random() * Math.PI,
        vRot: (Math.random() - 0.5) * 6,
        color: colors[i % colors.length],
        life: 0,
        maxLife: 2.8 + Math.random()
      });
    }
  }

  _bindEvents() {
    this._ro = new ResizeObserver(() => this._resize());
    if (this.canvas.parentElement) this._ro.observe(this.canvas.parentElement);

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.canSelect) {
        this.hoverTokenId = null;
        this.canvas.style.cursor = 'default';
        return;
      }
      const p = getCanvasPointerPos(this.canvas, e.clientX, e.clientY, this.width, this.height);
      let found = null;
      for (let i = this.hitTargets.length - 1; i >= 0; i -= 1) {
        const h = this.hitTargets[i];
        if (Math.hypot(p.x - h.x, p.y - h.y) <= h.r * 1.2) {
          found = h.tokenId;
          break;
        }
      }
      this.hoverTokenId = found;
      this.canvas.style.cursor = found ? 'pointer' : 'default';
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.canSelect || this.animatingMove) return;
      const p = getCanvasPointerPos(this.canvas, e.clientX, e.clientY, this.width, this.height);
      for (let i = this.hitTargets.length - 1; i >= 0; i -= 1) {
        const h = this.hitTargets[i];
        if (Math.hypot(p.x - h.x, p.y - h.y) <= h.r * 1.28) {
          this.onTokenSelect?.(h.tokenId);
          return;
        }
      }
    });
  }

  _resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const side = Math.max(280, Math.floor(Math.min(rect.width || 560, rect.height || 560)));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = side;
    this.height = side;
    this.canvas.width = Math.round(side * this.dpr);
    this.canvas.height = Math.round(side * this.dpr);
    this.canvas.style.width = `${side}px`;
    this.canvas.style.height = `${side}px`;

    const pad = Math.max(12, Math.round(side * 0.032));
    this.originX = pad;
    this.originY = pad;
    this.cell = (side - pad * 2) / 15;
  }

  _loop(now) {
    if (this.paused) {
      this.rafId = null;
      return;
    }
    this.rafId = requestAnimationFrame((t) => this._loop(t));
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this._update(dt, now);
    this._render(now);
  }

  _update(dt, now) {
    if (this.animatingMove) {
      const a = this.animatingMove;
      if (a.startMs === null) a.startMs = now;
      const totalSegments = a.cells.length - 1;
      const elapsed = Math.max(0, now - a.startMs);
      const segIdx = Math.max(0, Math.floor(elapsed / a.stepMs));
      if (segIdx > a.lastStepSpoken && segIdx < totalSegments) {
        a.lastStepSpoken = segIdx;
        a.onStepTick?.(segIdx);
      }
      if (elapsed >= totalSegments * a.stepMs) {
        const lastCell = a.cells[a.cells.length - 1];
        const { cx, cy } = this._cellCenter(lastCell);
        if (a.capturedTokens.length > 0) {
          this._spawnBurst(cx, cy, '#F5B83D', 18);
        } else {
          this._spawnBurst(cx, cy, LUDO_THEME_COLORS[a.color]?.fill || '#F5B83D', 8);
        }
        const cb = a.onComplete;
        this.animatingMove = null;
        cb?.();
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
      this.shockwaves[i].life += dt;
      if (this.shockwaves[i].life >= this.shockwaves[i].maxLife) {
        this.shockwaves.splice(i, 1);
      }
    }
    for (let i = this.confetti.length - 1; i >= 0; i -= 1) {
      const c = this.confetti[i];
      c.life += dt;
      if (c.life >= c.maxLife) {
        this.confetti.splice(i, 1);
        continue;
      }
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.vRot * dt;
    }
  }

  _drawToken(ctx, cx, cy, r, colorKey, { isValid = false, isHovered = false, hopLift = 0, stackCount = 1, now = 0 } = {}) {
    const theme = LUDO_THEME_COLORS[colorKey] || LUDO_THEME_COLORS.RED;
    const y = cy - hopLift;

    ctx.save();
    if (isValid) {
      const pulse = this.isReducedMotion() ? 1 : 0.72 + 0.28 * Math.sin(now * 0.008);
      ctx.strokeStyle = isHovered ? '#FFFFFF' : '#FFD067';
      ctx.lineWidth = Math.max(2.5, r * 0.24);
      ctx.globalAlpha = pulse;
      ctx.beginPath();
      ctx.arc(cx, y, r * 1.28, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Shadow
    ctx.fillStyle = 'rgba(18, 10, 4, 0.35)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.35, r * 0.85, r * 0.4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Base rim
    ctx.fillStyle = theme.dark;
    ctx.beginPath();
    ctx.arc(cx, y + r * 0.12, r, 0, Math.PI * 2);
    ctx.fill();

    // Main wooden pawn cap
    const g = ctx.createRadialGradient(cx - r * 0.3, y - r * 0.3, r * 0.1, cx, y, r);
    g.addColorStop(0, theme.rim);
    g.addColorStop(0.55, theme.fill);
    g.addColorStop(1, theme.dark);
    ctx.fillStyle = g;
    ctx.strokeStyle = '#FFF8EA';
    ctx.lineWidth = Math.max(1.4, r * 0.14);
    ctx.beginPath();
    ctx.arc(cx, y, r * 0.94, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Colorblind-safe inner symbol
    ctx.fillStyle = '#FFFDF7';
    if (stackCount > 1) {
      ctx.font = `800 ${Math.max(9, Math.round(r * 0.95))}px "Baloo 2", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`x${stackCount}`, cx, y + 0.5);
    } else if (theme.shape === 'star') {
      drawStar(ctx, cx, y, r * 0.46, r * 0.22, 5);
      ctx.fill();
    } else if (theme.shape === 'diamond') {
      ctx.beginPath();
      ctx.moveTo(cx, y - r * 0.44);
      ctx.lineTo(cx + r * 0.38, y);
      ctx.lineTo(cx, y + r * 0.44);
      ctx.lineTo(cx - r * 0.38, y);
      ctx.closePath();
      ctx.fill();
    } else if (theme.shape === 'crown') {
      ctx.beginPath();
      ctx.arc(cx, y, r * 0.34, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.moveTo(cx, y - r * 0.4);
      ctx.lineTo(cx + r * 0.38, y + r * 0.28);
      ctx.lineTo(cx - r * 0.38, y + r * 0.28);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  _render(now) {
    const ctx = this.ctx;
    if (!ctx) return;
    const c = this.cell;
    const ox = this.originX;
    const oy = this.originY;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.width, this.height);

    // Outer Carved Walnut Board Frame
    ctx.fillStyle = '#3A2415';
    ctx.beginPath();
    ctx.roundRect(0, 0, this.width, this.height, 18);
    ctx.fill();
    ctx.strokeStyle = '#8A5A30';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(4, 4, this.width - 8, this.height - 8, 15);
    ctx.stroke();

    // Inner Linen Board Surface
    ctx.fillStyle = '#FBF1DE';
    ctx.fillRect(ox, oy, c * 15, c * 15);

    // Draw all 52 main track cells
    for (let i = 0; i < MAIN_TRACK.length; i += 1) {
      const [r, col] = MAIN_TRACK[i];
      const x = ox + col * c;
      const y = oy + r * c;
      let fill = '#FFFAF0';
      if (i === 0) fill = LUDO_THEME_COLORS.RED.fill;
      else if (i === 13) fill = LUDO_THEME_COLORS.GREEN.fill;
      else if (i === 26) fill = LUDO_THEME_COLORS.YELLOW.fill;
      else if (i === 39) fill = LUDO_THEME_COLORS.BLUE.fill;
      else if (SAFE_GLOBAL_INDICES.includes(i)) fill = '#EFE0BE';

      ctx.fillStyle = fill;
      ctx.fillRect(x, y, c, c);
      ctx.strokeStyle = '#C9B182';
      ctx.lineWidth = 1;
      ctx.strokeRect(x, y, c, c);

      if (SAFE_GLOBAL_INDICES.includes(i)) {
        const isStart = i === 0 || i === 13 || i === 26 || i === 39;
        ctx.fillStyle = isStart ? 'rgba(255, 250, 240, 0.88)' : '#B88422';
        drawStar(ctx, x + c / 2, y + c / 2, c * 0.34, c * 0.16, 5);
        ctx.fill();
      }
    }

    // Draw Home Columns
    for (const [colorKey, cells] of Object.entries(HOME_COLUMN)) {
      const theme = LUDO_THEME_COLORS[colorKey];
      for (const [r, col] of cells) {
        const x = ox + col * c;
        const y = oy + r * c;
        ctx.fillStyle = theme.fill;
        ctx.fillRect(x, y, c, c);
        ctx.strokeStyle = '#FFF4DC';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, c, c);
      }
    }

    // Draw 4 Bases (6x6 each)
    const bases = [
      { key: 'RED', r: 0, col: 0 },
      { key: 'GREEN', r: 0, col: 9 },
      { key: 'YELLOW', r: 9, col: 9 },
      { key: 'BLUE', r: 9, col: 0 }
    ];
    for (const b of bases) {
      const theme = LUDO_THEME_COLORS[b.key];
      const bx = ox + b.col * c;
      const by = oy + b.r * c;
      const bw = c * 6;
      ctx.fillStyle = theme.fill;
      ctx.fillRect(bx, by, bw, bw);
      ctx.strokeStyle = '#4A2C16';
      ctx.lineWidth = 2;
      ctx.strokeRect(bx, by, bw, bw);

      // Inner warm linen yard mat
      ctx.fillStyle = '#FFFAF0';
      ctx.beginPath();
      ctx.roundRect(bx + c * 0.78, by + c * 0.78, c * 4.44, c * 4.44, c * 0.45);
      ctx.fill();
      ctx.strokeStyle = theme.dark;
      ctx.lineWidth = 2;
      ctx.stroke();

      // 4 yard pin sockets
      for (const slot of BASE_SLOTS[b.key]) {
        const { cx, cy } = this._cellCenter(slot);
        ctx.fillStyle = theme.light;
        ctx.strokeStyle = theme.fill;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, c * 0.44, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Draw Center Finish Pinwheel (3x3 at row 6..8, col 6..8)
    const fx = ox + c * 6;
    const fy = oy + c * 6;
    const fw = c * 3;
    const fcx = fx + fw / 2;
    const fcy = fy + fw / 2;
    const triangles = [
      { color: LUDO_THEME_COLORS.RED.fill, pts: [[fx, fy], [fcx, fcy], [fx, fy + fw]] },
      { color: LUDO_THEME_COLORS.GREEN.fill, pts: [[fx, fy], [fx + fw, fy], [fcx, fcy]] },
      { color: LUDO_THEME_COLORS.YELLOW.fill, pts: [[fx + fw, fy], [fx + fw, fy + fw], [fcx, fcy]] },
      { color: LUDO_THEME_COLORS.BLUE.fill, pts: [[fx, fy + fw], [fcx, fcy], [fx + fw, fy + fw]] }
    ];
    for (const tri of triangles) {
      ctx.fillStyle = tri.color;
      ctx.beginPath();
      ctx.moveTo(tri.pts[0][0], tri.pts[0][1]);
      ctx.lineTo(tri.pts[1][0], tri.pts[1][1]);
      ctx.lineTo(tri.pts[2][0], tri.pts[2][1]);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#3A2415';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.fillStyle = '#FFF9E8';
    ctx.beginPath();
    ctx.arc(fcx, fcy, c * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#3A2415';
    ctx.stroke();
    ctx.fillStyle = '#C68A14';
    drawStar(ctx, fcx, fcy, c * 0.36, c * 0.16, 5);
    ctx.fill();

    // Hover Ghost Destination Preview
    if (this.hoverTokenId && this.state && this.state.diceValue) {
      const player = this.state.players[this.state.currentPlayerIndex];
      const tok = player?.tokens.find((t) => t.id === this.hoverTokenId);
      if (tok) {
        const target = getTokenTargetProgress(this.state, player, tok, this.state.diceValue);
        if (target !== null) {
          let cellCoord;
          if (target >= 0 && target <= 50) cellCoord = MAIN_TRACK[getGlobalTrackIndex(player, target)];
          else if (target >= 51 && target <= 55) cellCoord = HOME_COLUMN[player.color][target - 51];
          else cellCoord = FINISH_CELLS[player.color];
          const { cx, cy } = this._cellCenter(cellCoord);
          ctx.save();
          ctx.strokeStyle = '#F5B83D';
          ctx.fillStyle = 'rgba(245, 184, 61, 0.28)';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.arc(cx, cy, c * 0.42, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // Group tokens by cell so stacked tokens arrange in a crisp mini-grid & remain clickable!
    this.hitTargets = [];
    if (this.state?.players) {
      const cellGroups = new Map();
      for (const p of this.state.players) {
        p.tokens.forEach((tok, idx) => {
          if (this.animatingMove && this.animatingMove.tokenId === tok.id) return;
          let coord;
          let key;
          if (tok.stepProgress === -1) {
            coord = BASE_SLOTS[p.color][idx];
            key = `base_${p.color}_${idx}`;
          } else if (tok.stepProgress >= 0 && tok.stepProgress <= 50) {
            const gIdx = getGlobalTrackIndex(p, tok.stepProgress);
            coord = MAIN_TRACK[gIdx];
            key = `track_${gIdx}`;
          } else if (tok.stepProgress >= 51 && tok.stepProgress <= 55) {
            coord = HOME_COLUMN[p.color][tok.stepProgress - 51];
            key = `home_${p.color}_${tok.stepProgress}`;
          } else {
            coord = FINISH_CELLS[p.color];
            key = `fin_${p.color}`;
          }
          if (!cellGroups.has(key)) cellGroups.set(key, { coord, items: [] });
          cellGroups.get(key).items.push({ player: p, tok });
        });
      }

      const validSet = new Set(this.canSelect ? this.state.validTokenIds || [] : []);

      for (const group of cellGroups.values()) {
        const { cx, cy } = this._cellCenter(group.coord);
        const count = group.items.length;
        const offsets =
          count === 1
            ? [[0, 0]]
            : count === 2
              ? [[-0.2, -0.08], [0.2, 0.08]]
              : count === 3
                ? [[-0.2, -0.18], [0.2, -0.18], [0, 0.2]]
                : [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]];
        const baseR = count === 1 ? c * 0.36 : c * 0.26;

        group.items.forEach((item, i) => {
          const off = offsets[i % offsets.length];
          const px = cx + off[0] * c;
          const py = cy + off[1] * c;
          const isValid = validSet.has(item.tok.id);
          this._drawToken(ctx, px, py, baseR, item.player.color, {
            isValid,
            isHovered: this.hoverTokenId === item.tok.id,
            now
          });
          if (isValid) {
            this.hitTargets.push({ tokenId: item.tok.id, x: px, y: py, r: baseR });
          }
        });
      }
    }

    // Animating token hopping step-by-step with parabolic arc
    if (this.animatingMove) {
      const a = this.animatingMove;
      const startMs = a.startMs === null ? now : a.startMs;
      const elapsed = Math.max(0, now - startMs);
      const segFloat = elapsed / a.stepMs;
      const segIdx = Math.max(0, Math.min(a.cells.length - 2, Math.floor(segFloat)));
      const t = clamp01(segFloat - segIdx);
      const c0 = a.cells[segIdx];
      const c1 = a.cells[segIdx + 1];
      if (c0 && c1) {
        const p0 = this._cellCenter(c0);
        const p1 = this._cellCenter(c1);
        const x = p0.cx + (p1.cx - p0.cx) * t;
        const y = p0.cy + (p1.cy - p0.cy) * t;
        const hopLift = Math.sin(t * Math.PI) * c * 0.45;
        this._drawToken(ctx, x, y, c * 0.38, a.color, { hopLift, now });
      }
    }

    // Shockwaves & Particles
    for (const sw of this.shockwaves) {
      const t = sw.life / sw.maxLife;
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = 3 * (1 - t);
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, c * (0.3 + t * 1.1), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = 1 - p.life / p.maxLife;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    for (const cf of this.confetti) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - cf.life / cf.maxLife) * 1.4);
      ctx.translate(cf.x, cf.y);
      ctx.rotate(cf.rot);
      ctx.fillStyle = cf.color;
      ctx.fillRect(-cf.w / 2, -cf.h / 2, cf.w, cf.h);
      ctx.restore();
    }

    ctx.restore();
  }
}
