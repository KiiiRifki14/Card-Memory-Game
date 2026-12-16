import { getCanvasPointerPos } from '../../js/shared/rules.js?v=39';
import { BOARD_THEMES, cellToTile, tileToCell } from './boards.js';

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function cubicPoint(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y
  };
}

export class SnakesCanvasBoard {
  constructor(canvas, { isReducedMotion, isGameplayMotionDisabled } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.isReducedMotion = isReducedMotion || (() => false);
    this.isGameplayMotionDisabled = isGameplayMotionDisabled || (() => false);

    this.state = null;
    this.hoverTile = null;
    this.anim = null; // 2-stage animation state
    this.particles = [];
    this.confetti = [];

    this.width = 560;
    this.height = 560;
    this.dpr = 1;
    this.originX = 16;
    this.originY = 16;
    this.cell = 52;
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

  setState(state) {
    this.state = state;
    if (state?.phase === 'GAME_OVER' && !this.isReducedMotion() && this.confetti.length === 0) {
      this._spawnConfetti();
    } else if (state?.phase !== 'GAME_OVER') {
      this.confetti = [];
    }
  }

  playResolutionAnimation(state, resolution, callbacks = {}) {
    this.state = state;
    if (this.isGameplayMotionDisabled() || !resolution || !resolution.stepPath || resolution.stepPath.length === 0) {
      callbacks.onComplete?.();
      return;
    }

    const mover = state.players.find((p) => p.id === resolution.playerId);
    if (!mover) {
      callbacks.onComplete?.();
      return;
    }

    this.anim = {
      playerId: mover.id,
      color: mover.color,
      gridSize: state.gridSize,
      boardSize: state.boardSize,
      tiles: [resolution.startPosition, ...resolution.stepPath],
      prevPositions: callbacks.prevPositions || null,
      jump: resolution.jump,
      shieldBlockedSnake: resolution.shieldBlockedSnake,
      triggeredSpecialTile: resolution.triggeredSpecialTile,
      kickedPlayerIds: resolution.kickedPlayerIds || [],
      stage: 'steps', // 'steps' -> 'pause' -> 'slide'
      stageStartMs: null,
      stepMs: 180,
      lastStepSpoken: -1,
      callbacks
    };
    if (!this.paused && !this.rafId) {
      this.lastFrame = performance.now();
      this.rafId = requestAnimationFrame((t) => this._loop(t));
    }
  }

  skipAnimation() {
    if (this.anim) {
      const cb = this.anim.callbacks?.onComplete;
      this.anim = null;
      cb?.();
    }
  }

  cancelAnimation() {
    this.anim = null;
  }

  _tileCenter(tile, gridSize = this.state?.gridSize || 10) {
    if (tile <= 0) {
      // Position inside Start tile (Tile 1, bottom-left) so pawns sit cleanly inside the board square
      const { row, col } = tileToCell(1, gridSize);
      return {
        cx: this.originX + (col + 0.5) * this.cell,
        cy: this.originY + (row + 0.55) * this.cell
      };
    }
    const { row, col } = tileToCell(tile, gridSize);
    return {
      cx: this.originX + (col + 0.5) * this.cell,
      cy: this.originY + (row + 0.5) * this.cell
    };
  }

  _snakeBezier(fromTile, toTile, gridSize) {
    const p0 = this._tileCenter(fromTile, gridSize);
    const p3 = this._tileCenter(toTile, gridSize);
    const dx = p3.cx - p0.cx;
    const dy = p3.cy - p0.cy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = -dy / len;
    const ny = dx / len;
    const amp = Math.min(this.cell * 1.35, len * 0.24);
    const sign = (fromTile + toTile) % 2 === 0 ? 1 : -1;
    return {
      p0: { x: p0.cx, y: p0.cy },
      p1: { x: p0.cx + dx * 0.33 + nx * amp * sign, y: p0.cy + dy * 0.33 + ny * amp * sign },
      p2: { x: p0.cx + dx * 0.66 - nx * amp * sign, y: p0.cy + dy * 0.66 - ny * amp * sign },
      p3: { x: p3.cx, y: p3.cy }
    };
  }

  _spawnBurst(cx, cy, color, count = 14) {
    for (let i = 0; i < count; i += 1) {
      const ang = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 40 + Math.random() * 100;
      this.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 2.2 + Math.random() * 2.5,
        color,
        life: 0,
        maxLife: 0.48 + Math.random() * 0.2
      });
    }
  }

  _spawnConfetti() {
    const colors = ['#F5B83D', '#C6422C', '#1F6844', '#275D85', '#FFF8EA'];
    for (let i = 0; i < 50; i += 1) {
      this.confetti.push({
        x: this.originX + Math.random() * this.cell * (this.state?.gridSize || 10),
        y: this.originY - 12 - Math.random() * 75,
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
      if (!this.state) return;
      const p = getCanvasPointerPos(this.canvas, e.clientX, e.clientY, this.width, this.height);
      const col = Math.floor((p.x - this.originX) / this.cell);
      const row = Math.floor((p.y - this.originY) / this.cell);
      const n = this.state.gridSize || 10;
      if (col >= 0 && col < n && row >= 0 && row < n) {
        this.hoverTile = cellToTile(row, col, n);
      } else {
        this.hoverTile = null;
      }
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.hoverTile = null;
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

    const n = this.state?.gridSize || 10;
    const pad = Math.max(14, Math.round(side * 0.035));
    this.originX = pad;
    this.originY = pad;
    this.cell = (side - pad * 2) / n;
  }

  _loop(now) {
    if (this.paused) {
      this.rafId = null;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this._update(dt, now);
    this._render(now);
    this.rafId = requestAnimationFrame((t) => this._loop(t));
  }

  _update(dt, now) {
    if (this.anim) {
      const a = this.anim;
      if (a.stageStartMs === null) a.stageStartMs = now;
      const elapsed = Math.max(0, now - a.stageStartMs);
      if (a.stage === 'steps') {
        const totalSegs = a.tiles.length - 1;
        const segIdx = Math.max(0, Math.floor(elapsed / a.stepMs));
        if (segIdx > a.lastStepSpoken && segIdx < totalSegs) {
          a.lastStepSpoken = segIdx;
          const tileVal = a.tiles[segIdx + 1];
          a.callbacks.onStep?.(segIdx, tileVal);
          const { cx, cy } = this._tileCenter(tileVal, a.gridSize);
          this._spawnBurst(cx, cy, a.color || '#F5B83D', 5);
          if (segIdx > 0 && tileVal === a.boardSize && segIdx + 1 < totalSegs) {
            a.callbacks.onBounce?.();
          }
        }
        if (elapsed >= totalSegs * a.stepMs) {
          if (a.jump) {
            a.stage = 'pause';
            a.stageStartMs = now;
          } else {
            this._finishAnim(a);
          }
        }
      } else if (a.stage === 'pause') {
        if (elapsed >= 230) {
          a.stage = 'slide';
          a.stageStartMs = now;
          a.callbacks.onJumpStart?.(a.jump);
        }
      } else if (a.stage === 'slide') {
        if (elapsed >= 600) {
          const { cx, cy } = this._tileCenter(a.jump.to, a.gridSize);
          this._spawnBurst(cx, cy, a.jump.type === 'LADDER' ? '#F5B83D' : '#C6422C', 16);
          this._finishAnim(a);
        }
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

  _finishAnim(a) {
    if (a.shieldBlockedSnake) {
      const { cx, cy } = this._tileCenter(a.tiles[a.tiles.length - 1], a.gridSize);
      this._spawnBurst(cx, cy, '#FFD067', 16);
    }
    const cb = a.callbacks?.onComplete;
    this.anim = null;
    cb?.();
  }

  _drawLadder(ctx, fromTile, toTile, theme, gridSize, highlighted = false) {
    const a = this._tileCenter(fromTile, gridSize);
    const b = this._tileCenter(toTile, gridSize);
    const dx = b.cx - a.cx;
    const dy = b.cy - a.cy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const nx = (-dy / len) * (this.cell * 0.2);
    const ny = (dx / len) * (this.cell * 0.2);

    ctx.save();
    ctx.globalAlpha = highlighted ? 0.96 : 0.78;
    ctx.lineCap = 'round';

    // Shadow
    ctx.strokeStyle = 'rgba(20, 10, 4, 0.25)';
    ctx.lineWidth = Math.max(4, this.cell * 0.11);
    ctx.beginPath();
    ctx.moveTo(a.cx + nx + 2, a.cy + ny + 3);
    ctx.lineTo(b.cx + nx + 2, b.cy + ny + 3);
    ctx.moveTo(a.cx - nx + 2, a.cy - ny + 3);
    ctx.lineTo(b.cx - nx + 2, b.cy - ny + 3);
    ctx.stroke();

    // Rungs
    const rungCount = Math.max(3, Math.floor(len / (this.cell * 0.42)));
    ctx.strokeStyle = highlighted ? '#F5B83D' : theme.ladderWood;
    ctx.lineWidth = Math.max(2.6, this.cell * 0.08);
    for (let i = 1; i < rungCount; i += 1) {
      const t = i / rungCount;
      const rx = a.cx + dx * t;
      const ry = a.cy + dy * t;
      ctx.beginPath();
      ctx.moveTo(rx + nx, ry + ny);
      ctx.lineTo(rx - nx, ry - ny);
      ctx.stroke();
    }

    // Twin rails
    ctx.strokeStyle = theme.ladderRim;
    ctx.lineWidth = Math.max(4, this.cell * 0.11);
    ctx.beginPath();
    ctx.moveTo(a.cx + nx, a.cy + ny);
    ctx.lineTo(b.cx + nx, b.cy + ny);
    ctx.moveTo(a.cx - nx, a.cy - ny);
    ctx.lineTo(b.cx - nx, b.cy - ny);
    ctx.stroke();

    ctx.strokeStyle = highlighted ? '#FFD067' : theme.ladderWood;
    ctx.lineWidth = Math.max(2.4, this.cell * 0.065);
    ctx.stroke();
    ctx.restore();
  }

  _drawSnake(ctx, fromTile, toTile, theme, gridSize, highlighted = false) {
    const { p0, p1, p2, p3 } = this._snakeBezier(fromTile, toTile, gridSize);
    ctx.save();
    ctx.globalAlpha = highlighted ? 0.96 : 0.82;
    ctx.lineCap = 'round';

    // Outer dark body outline
    ctx.strokeStyle = theme.snakeSpot;
    ctx.lineWidth = Math.max(6, this.cell * 0.22);
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y);
    ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
    ctx.stroke();

    // Inner body
    ctx.strokeStyle = highlighted ? '#D84B34' : theme.snakePrimary;
    ctx.lineWidth = Math.max(4.5, this.cell * 0.15);
    ctx.stroke();

    // Dashed belly pattern
    ctx.strokeStyle = theme.snakeBelly;
    ctx.lineWidth = Math.max(2, this.cell * 0.06);
    ctx.setLineDash([this.cell * 0.14, this.cell * 0.16]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Distinct Snake Head at `fromTile` (p0) with eyes & forked tongue!
    const headR = this.cell * 0.21;
    ctx.fillStyle = highlighted ? '#E55A40' : theme.snakePrimary;
    ctx.strokeStyle = theme.snakeSpot;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(p0.x, p0.y, headR * 1.15, headR * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Forked tongue
    ctx.strokeStyle = '#E03B30';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(p0.x, p0.y + headR * 0.7);
    ctx.lineTo(p0.x, p0.y + headR * 1.25);
    ctx.lineTo(p0.x - 3, p0.y + headR * 1.5);
    ctx.moveTo(p0.x, p0.y + headR * 1.25);
    ctx.lineTo(p0.x + 3, p0.y + headR * 1.5);
    ctx.stroke();

    // Eyes
    ctx.fillStyle = '#FFFDF7';
    ctx.beginPath();
    ctx.arc(p0.x - headR * 0.42, p0.y - headR * 0.2, headR * 0.24, 0, Math.PI * 2);
    ctx.arc(p0.x + headR * 0.42, p0.y - headR * 0.2, headR * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#180E08';
    ctx.beginPath();
    ctx.arc(p0.x - headR * 0.42, p0.y - headR * 0.2, headR * 0.12, 0, Math.PI * 2);
    ctx.arc(p0.x + headR * 0.42, p0.y - headR * 0.2, headR * 0.12, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  _drawPawn(ctx, cx, cy, r, player, hopLift = 0) {
    const y = cy - hopLift;
    ctx.save();
    // Shield aura
    if (player.hasShield) {
      ctx.strokeStyle = '#F5B83D';
      ctx.fillStyle = 'rgba(245, 184, 61, 0.18)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, y, r * 1.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    // Freeze ring
    if (player.skipNextTurn) {
      ctx.strokeStyle = '#6DC7E8';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.arc(cx, y, r * 1.26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Drop shadow (shrinks & softens as pawn hops into the air)
    const airFactor = Math.min(1, hopLift / Math.max(1, r * 2));
    const shadowScale = 1 - airFactor * 0.34;
    ctx.fillStyle = `rgba(18, 10, 4, ${(0.38 - airFactor * 0.16).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy + r * 0.36, r * 0.88 * shadowScale, r * 0.38 * shadowScale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle squash-and-stretch during hop arc
    const scaleX = 1 - airFactor * 0.08;
    const scaleY = 1 + airFactor * 0.1;
    ctx.translate(cx, y);
    ctx.scale(scaleX, scaleY);

    ctx.fillStyle = player.color || '#C6422C';
    ctx.strokeStyle = '#FFFDF7';
    ctx.lineWidth = Math.max(1.5, r * 0.18);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner highlight + initial
    ctx.fillStyle = '#FFFDF7';
    ctx.font = `800 ${Math.max(8, Math.round(r * 1.05))}px "Baloo 2", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((player.name || 'P')[0].toUpperCase(), 0, 0.5);
    ctx.restore();
  }

  _render(now) {
    const ctx = this.ctx;
    if (!ctx) return;
    const n = this.state?.gridSize || 10;
    const expectedCell = (this.width - this.originX * 2) / n;
    if (Math.abs(expectedCell - this.cell) > 0.5) {
      this.cell = expectedCell;
    }

    const c = this.cell;
    const ox = this.originX;
    const oy = this.originY;
    const theme = BOARD_THEMES[this.state?.boardTheme] || BOARD_THEMES['walnut-cream'];

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.width, this.height);

    // Outer Walnut Bezel
    ctx.fillStyle = '#3A2415';
    ctx.beginPath();
    ctx.roundRect(0, 0, this.width, this.height, 18);
    ctx.fill();
    ctx.strokeStyle = '#8A5A30';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(4, 4, this.width - 8, this.height - 8, 15);
    ctx.stroke();

    // Z-Layer 1: Grid Tiles & Numbers
    for (let row = 0; row < n; row += 1) {
      for (let col = 0; col < n; col += 1) {
        const tile = cellToTile(row, col, n);
        const x = ox + col * c;
        const y = oy + row * c;
        const isFinish = tile === n * n;
        const isStart = tile === 1;
        let fill = (row + col) % 2 === 0 ? theme.tileLight : theme.tileDark;
        if (isFinish) fill = '#F5B83D';
        else if (isStart) fill = '#D8ECD5';

        ctx.fillStyle = fill;
        ctx.fillRect(x, y, c + 0.4, c + 0.4);
        ctx.strokeStyle = 'rgba(74, 44, 22, 0.22)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, c, c);

        // Tile Number in top-left corner
        ctx.fillStyle = theme.ink;
        ctx.font = `700 ${Math.max(8, Math.round(c * 0.25))}px "Baloo 2", sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(String(tile), x + c * 0.08, y + c * 0.06);
      }
    }

    // Z-Layer 2: Special Tiles + Micro Jump Badges (↗ / ↘)
    if (this.state) {
      const specials = this.state.specialTiles || {};
      for (const [tStr, kind] of Object.entries(specials)) {
        const t = Number(tStr);
        const { cx, cy } = this._tileCenter(t, n);
        ctx.save();
        ctx.fillStyle =
          kind === 'EXTRA_ROLL' ? '#F5B83D' : kind === 'SKIP_TURN' ? '#4DA8CF' : '#276F4B';
        ctx.beginPath();
        ctx.arc(cx, cy + c * 0.1, c * 0.24, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#FFFDF7';
        ctx.font = `800 ${Math.max(8, Math.round(c * 0.24))}px Nunito, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(kind === 'EXTRA_ROLL' ? '+1' : kind === 'SKIP_TURN' ? '❄' : '🛡', cx, cy + c * 0.11);
        ctx.restore();
      }

      const drawMicroBadge = (tile, text, bg) => {
        const { row, col } = tileToCell(tile, n);
        const x = ox + col * c;
        const y = oy + row * c;
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.roundRect(x + c * 0.42, y + c * 0.64, c * 0.52, c * 0.3, 4);
        ctx.fill();
        ctx.fillStyle = '#FFFDF7';
        ctx.font = `800 ${Math.max(7, Math.round(c * 0.2))}px Nunito, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + c * 0.68, y + c * 0.79);
      };

      for (const l of this.state.laddersList || []) {
        drawMicroBadge(l.from, `↗${l.to}`, '#1F6844');
      }
      for (const s of this.state.snakesList || []) {
        drawMicroBadge(s.from, `↘${s.to}`, '#A83328');
      }
    }

    // Z-Layer 3: Ladders & Snakes
    if (this.state) {
      for (const l of this.state.laddersList || []) {
        const hi = this.hoverTile === l.from || this.hoverTile === l.to;
        this._drawLadder(ctx, l.from, l.to, theme, n, hi);
      }
      for (const s of this.state.snakesList || []) {
        const hi = this.hoverTile === s.from || this.hoverTile === s.to;
        this._drawSnake(ctx, s.from, s.to, theme, n, hi);
      }
    }

    // Z-Layer 4: Player Pawns (mini-grid stacking cleanly inside each board square)
    if (this.state?.players) {
      const groups = new Map();
      for (const p of this.state.players) {
        if (p.forfeited) continue;
        if (this.anim && this.anim.playerId === p.id) continue;
        const pos =
          this.anim?.prevPositions && p.id in this.anim.prevPositions
            ? this.anim.prevPositions[p.id]
            : p.position || 0;
        if (!groups.has(pos)) groups.set(pos, []);
        groups.get(pos).push(p);
      }
      for (const [tilePos, list] of groups.entries()) {
        const { cx, cy } = this._tileCenter(tilePos, n);
        const cnt = list.length;
        const offsets =
          cnt === 1
            ? [[0, 0]]
            : cnt === 2
              ? [[-0.17, 0.02], [0.17, 0.02]]
              : cnt <= 4
                ? [[-0.17, -0.15], [0.17, -0.15], [-0.17, 0.16], [0.17, 0.16]]
                : [[-0.22, -0.15], [0, -0.15], [0.22, -0.15], [-0.22, 0.16], [0, 0.16], [0.22, 0.16]];
        const rad = cnt === 1 ? c * 0.27 : cnt <= 4 ? c * 0.19 : c * 0.15;
        list.forEach((p, idx) => {
          const off = offsets[idx % offsets.length];
          this._drawPawn(ctx, cx + off[0] * c, cy + off[1] * c, rad, p);
        });
      }
    }

    // Animating Pawn
    if (this.anim) {
      const a = this.anim;
      const startMs = a.stageStartMs === null ? now : a.stageStartMs;
      const elapsed = Math.max(0, now - startMs);
      const mover = this.state?.players.find((p) => p.id === a.playerId) || { name: 'P', color: a.color };
      if (a.stage === 'steps') {
        const segFloat = elapsed / a.stepMs;
        const segIdx = Math.max(0, Math.min(a.tiles.length - 2, Math.floor(segFloat)));
        const t = clamp01(segFloat - segIdx);
        const p0 = this._tileCenter(a.tiles[segIdx], n);
        const p1 = this._tileCenter(a.tiles[segIdx + 1], n);
        const x = p0.cx + (p1.cx - p0.cx) * t;
        const y = p0.cy + (p1.cy - p0.cy) * t;
        const lift = Math.sin(t * Math.PI) * c * 0.54;
        this._drawPawn(ctx, x, y, c * 0.34, mover, lift);
      } else if (a.stage === 'pause') {
        const { cx, cy } = this._tileCenter(a.jump.from, n);
        this._drawPawn(ctx, cx, cy, c * 0.35, mover, 0);
      } else if (a.stage === 'slide') {
        const t = easeInOutCubic(clamp01(elapsed / 600));
        if (a.jump.type === 'LADDER') {
          const p0 = this._tileCenter(a.jump.from, n);
          const p1 = this._tileCenter(a.jump.to, n);
          this._drawPawn(ctx, p0.cx + (p1.cx - p0.cx) * t, p0.cy + (p1.cy - p0.cy) * t, c * 0.34, mover, c * 0.18);
        } else {
          const bez = this._snakeBezier(a.jump.from, a.jump.to, n);
          const pt = cubicPoint(bez.p0, bez.p1, bez.p2, bez.p3, t);
          this._drawPawn(ctx, pt.x, pt.y, c * 0.34, mover, 0);
        }
      }
    }

    // Particles & Confetti
    for (const pt of this.particles) {
      ctx.save();
      ctx.globalAlpha = 1 - pt.life / pt.maxLife;
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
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
