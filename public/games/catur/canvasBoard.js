import { getCanvasPointerPos } from '../../js/shared/rules.js?v=39';
import { generateLegalMoves } from './domain.js?v=37';

export const CHESS_THEMES = Object.freeze({
  walnut: {
    id: 'walnut',
    name: 'Kayu Walnut & Krem',
    light: '#F0D9B5',
    dark: '#946239',
    frameOuter: '#452815',
    frameInner: '#7B4F2B',
    coordInk: '#E8D5B7',
    lastMove: 'rgba(245, 184, 61, 0.42)',
    select: 'rgba(245, 184, 61, 0.58)',
    hintDot: 'rgba(43, 26, 15, 0.28)',
    hintCapture: 'rgba(182, 46, 36, 0.52)'
  },
  felt: {
    id: 'felt',
    name: 'Hijau Felt Turnamen',
    light: '#EEEED2',
    dark: '#3D7A56',
    frameOuter: '#2F1D11',
    frameInner: '#5E3E24',
    coordInk: '#E6DEC8',
    lastMove: 'rgba(245, 198, 68, 0.45)',
    select: 'rgba(255, 208, 103, 0.6)',
    hintDot: 'rgba(24, 48, 34, 0.3)',
    hintCapture: 'rgba(198, 66, 44, 0.58)'
  },
  slate: {
    id: 'slate',
    name: 'Slate Klasik',
    light: '#DDE4EC',
    dark: '#4D657E',
    frameOuter: '#2B1F19',
    frameInner: '#594232',
    coordInk: '#DDE4EC',
    lastMove: 'rgba(245, 184, 61, 0.44)',
    select: 'rgba(245, 184, 61, 0.56)',
    hintDot: 'rgba(28, 38, 52, 0.28)',
    hintCapture: 'rgba(198, 66, 44, 0.58)'
  }
});

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

/**
 * Draws a sculpted Staunton-inspired vector chess piece centered at (cx, cy) with cell size `sq`.
 */
export function drawChessPiece(ctx, piece, cx, cy, sq, { lifted = false, scale = 1 } = {}) {
  const isWhite = piece.color === 'w';
  const fillTop = isWhite ? '#FFFBF0' : '#3C322C';
  const fillBot = isWhite ? '#DEC9A4' : '#191310';
  const stroke = isWhite ? '#4A2C16' : '#E2C692';
  const detail = isWhite ? '#7A5433' : '#C9A86A';

  ctx.save();
  ctx.translate(cx, cy - (lifted ? sq * 0.08 : 0));
  ctx.scale(scale * (lifted ? 1.12 : 1), scale * (lifted ? 1.12 : 1));

  // Drop shadow
  ctx.save();
  ctx.fillStyle = lifted ? 'rgba(18, 10, 4, 0.42)' : 'rgba(18, 10, 4, 0.28)';
  ctx.beginPath();
  ctx.ellipse(0, sq * (lifted ? 0.39 : 0.33), sq * 0.3, sq * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const grad = ctx.createLinearGradient(0, -sq * 0.38, 0, sq * 0.34);
  grad.addColorStop(0, fillTop);
  grad.addColorStop(1, fillBot);
  ctx.fillStyle = grad;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = Math.max(1.5, sq * 0.032);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const drawBase = (widthFrac = 0.56) => {
    const w = sq * widthFrac;
    const h = sq * 0.11;
    ctx.beginPath();
    ctx.roundRect(-w / 2, sq * 0.21, w, h, sq * 0.04);
    ctx.fill();
    ctx.stroke();
  };

  const s = sq;
  if (piece.type === 'p') {
    drawBase(0.46);
    ctx.beginPath();
    ctx.moveTo(-s * 0.16, s * 0.21);
    ctx.quadraticCurveTo(-s * 0.09, 0, -s * 0.07, -s * 0.08);
    ctx.lineTo(s * 0.07, -s * 0.08);
    ctx.quadraticCurveTo(s * 0.09, 0, s * 0.16, s * 0.21);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -s * 0.19, s * 0.13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (piece.type === 'r') {
    drawBase(0.56);
    ctx.beginPath();
    ctx.moveTo(-s * 0.18, s * 0.21);
    ctx.lineTo(-s * 0.15, -s * 0.12);
    ctx.lineTo(-s * 0.21, -s * 0.17);
    ctx.lineTo(-s * 0.21, -s * 0.33);
    ctx.lineTo(-s * 0.11, -s * 0.33);
    ctx.lineTo(-s * 0.11, -s * 0.25);
    ctx.lineTo(-s * 0.04, -s * 0.25);
    ctx.lineTo(-s * 0.04, -s * 0.33);
    ctx.lineTo(s * 0.04, -s * 0.33);
    ctx.lineTo(s * 0.04, -s * 0.25);
    ctx.lineTo(s * 0.11, -s * 0.25);
    ctx.lineTo(s * 0.11, -s * 0.33);
    ctx.lineTo(s * 0.21, -s * 0.33);
    ctx.lineTo(s * 0.21, -s * 0.17);
    ctx.lineTo(s * 0.15, -s * 0.12);
    ctx.lineTo(s * 0.18, s * 0.21);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (piece.type === 'n') {
    drawBase(0.56);
    ctx.beginPath();
    ctx.moveTo(-s * 0.19, s * 0.21);
    ctx.quadraticCurveTo(-s * 0.2, 0, -s * 0.06, -s * 0.06);
    ctx.quadraticCurveTo(-s * 0.18, -s * 0.02, -s * 0.24, -s * 0.1);
    ctx.quadraticCurveTo(-s * 0.18, -s * 0.24, -s * 0.04, -s * 0.31);
    ctx.lineTo(-s * 0.06, -s * 0.39);
    ctx.lineTo(s * 0.05, -s * 0.32);
    ctx.quadraticCurveTo(s * 0.22, -s * 0.25, s * 0.22, -s * 0.04);
    ctx.quadraticCurveTo(s * 0.22, s * 0.1, s * 0.18, s * 0.21);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = detail;
    ctx.beginPath();
    ctx.arc(-s * 0.06, -s * 0.22, s * 0.028, 0, Math.PI * 2);
    ctx.fill();
  } else if (piece.type === 'b') {
    drawBase(0.54);
    ctx.beginPath();
    ctx.moveTo(-s * 0.17, s * 0.21);
    ctx.quadraticCurveTo(-s * 0.13, 0, -s * 0.13, -s * 0.08);
    ctx.quadraticCurveTo(-s * 0.16, -s * 0.25, 0, -s * 0.34);
    ctx.quadraticCurveTo(s * 0.16, -s * 0.25, s * 0.13, -s * 0.08);
    ctx.quadraticCurveTo(s * 0.13, 0, s * 0.17, s * 0.21);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -s * 0.38, s * 0.045, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = detail;
    ctx.beginPath();
    ctx.moveTo(-s * 0.06, -s * 0.22);
    ctx.lineTo(s * 0.06, -s * 0.12);
    ctx.stroke();
  } else if (piece.type === 'q') {
    drawBase(0.6);
    ctx.beginPath();
    ctx.moveTo(-s * 0.2, s * 0.21);
    ctx.lineTo(-s * 0.27, -s * 0.18);
    ctx.lineTo(-s * 0.13, -s * 0.03);
    ctx.lineTo(-s * 0.09, -s * 0.26);
    ctx.lineTo(0, -s * 0.06);
    ctx.lineTo(s * 0.09, -s * 0.26);
    ctx.lineTo(s * 0.13, -s * 0.03);
    ctx.lineTo(s * 0.27, -s * 0.18);
    ctx.lineTo(s * 0.2, s * 0.21);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    for (const [px, py] of [
      [-0.27, -0.22],
      [-0.09, -0.31],
      [0.09, -0.31],
      [0.27, -0.22],
      [0, -0.35]
    ]) {
      ctx.beginPath();
      ctx.arc(s * px, s * py, s * 0.04, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  } else if (piece.type === 'k') {
    drawBase(0.6);
    ctx.beginPath();
    ctx.moveTo(-s * 0.19, s * 0.21);
    ctx.quadraticCurveTo(-s * 0.22, -s * 0.02, -s * 0.18, -s * 0.15);
    ctx.quadraticCurveTo(-s * 0.08, -s * 0.22, 0, -s * 0.13);
    ctx.quadraticCurveTo(s * 0.08, -s * 0.22, s * 0.18, -s * 0.15);
    ctx.quadraticCurveTo(s * 0.22, -s * 0.02, s * 0.19, s * 0.21);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Crown cross
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(2, s * 0.045);
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.16);
    ctx.lineTo(0, -s * 0.37);
    ctx.moveTo(-s * 0.08, -s * 0.29);
    ctx.lineTo(s * 0.08, -s * 0.29);
    ctx.stroke();
  }

  ctx.restore();
}

export class ChessCanvasBoard {
  constructor(canvas, { onMoveIntent, isReducedMotion } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onMoveIntent = onMoveIntent;
    this.isReducedMotion = isReducedMotion || (() => false);

    this.state = null;
    this.legalMoves = [];
    this.selectedPos = null;
    this.validTargetsForSelection = [];
    this.isFlipped = false;
    this.canInteract = false;
    this.allowedColor = null; // null = both (local 2p), 'w' or 'b'
    this.showLegalHints = true;
    this.themeId = 'walnut';

    this.dragState = null; // { from, piece, x, y }
    this.activeAnims = []; // { from, to, piece, startMs, durationMs }
    this.particles = [];
    this.confetti = [];

    this.width = 560;
    this.height = 560;
    this.dpr = window.devicePixelRatio || 1;
    this.boardOriginX = 24;
    this.boardOriginY = 24;
    this.sqSize = 64;
    this.paused = true;
    this.rafId = null;
    this.lastFrameTime = performance.now();

    this._bindEvents();
    this._resize();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (!this.paused) {
      this._resize();
      if (!this.rafId) {
        this.lastFrameTime = performance.now();
        this.rafId = requestAnimationFrame((t) => this._loop(t));
      }
    } else if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  setTheme(themeId) {
    this.themeId = CHESS_THEMES[themeId] ? themeId : 'walnut';
  }

  setFlipped(flipped) {
    this.isFlipped = Boolean(flipped);
  }

  setState(state, { canInteract = true, allowedColor = null, showLegalHints = true, animateLastMove = true } = {}) {
    const prevLast = this.state?.lastMove;
    const prevMoveCount = this.state?.moveHistory?.length || 0;
    this.state = state;
    this.canInteract = canInteract && state?.status === 'PLAYING';
    this.allowedColor = allowedColor;
    this.showLegalHints = showLegalHints;
    this.legalMoves = state && state.status === 'PLAYING' ? generateLegalMoves(state, state.turn) : [];

    // Keep selection only if still valid
    if (this.selectedPos) {
      const stillValid = this.legalMoves.some(
        (m) => m.from.row === this.selectedPos.row && m.from.col === this.selectedPos.col
      );
      if (!stillValid) {
        this.selectedPos = null;
        this.validTargetsForSelection = [];
      } else {
        this.validTargetsForSelection = this.legalMoves.filter(
          (m) => m.from.row === this.selectedPos.row && m.from.col === this.selectedPos.col
        );
      }
    }

    const nextMoveCount = state?.moveHistory?.length || 0;
    const latestMove = state?.moveHistory?.[nextMoveCount - 1];
    const movedChanged =
      latestMove &&
      nextMoveCount > prevMoveCount &&
      (!prevLast ||
        prevLast.from.row !== latestMove.from.row ||
        prevLast.from.col !== latestMove.from.col ||
        prevLast.to.row !== latestMove.to.row ||
        prevLast.to.col !== latestMove.to.col);

    if (animateLastMove && movedChanged && !this.isReducedMotion()) {
      const now = performance.now();
      this.activeAnims = [
        {
          from: latestMove.from,
          to: latestMove.to,
          piece: { color: latestMove.color, type: latestMove.promotion || latestMove.piece },
          startMs: now,
          durationMs: 210
        }
      ];
      if (latestMove.isCastle === 'K' || latestMove.isCastle === 'Q') {
        const r = latestMove.from.row;
        const rookFromCol = latestMove.isCastle === 'K' ? 7 : 0;
        const rookToCol = latestMove.isCastle === 'K' ? 5 : 3;
        this.activeAnims.push({
          from: { row: r, col: rookFromCol },
          to: { row: r, col: rookToCol },
          piece: { color: latestMove.color, type: 'r' },
          startMs: now,
          durationMs: 220
        });
      }
      if (latestMove.captured || latestMove.isEnPassant) {
        this._spawnSquareBurst(latestMove.to, '#E6A628', 14);
      }
      if (latestMove.promotion) {
        this._spawnSquareBurst(latestMove.to, '#FFD067', 20);
      }
    }

    if (state?.status === 'CHECKMATE' && !this.isReducedMotion() && this.confetti.length === 0) {
      this._spawnConfetti();
    } else if (state?.status === 'PLAYING') {
      this.confetti = [];
    }
  }

  clearSelection() {
    this.selectedPos = null;
    this.validTargetsForSelection = [];
    this.dragState = null;
  }

  _spawnSquareBurst(pos, color, count = 12) {
    const { cx, cy } = this._boardToCanvas(pos.row, pos.col);
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const speed = 45 + Math.random() * 110;
      this.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 20,
        r: 2.2 + Math.random() * 2.8,
        color,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.2
      });
    }
  }

  _spawnConfetti() {
    const colors = ['#F5B83D', '#C6422C', '#1F6844', '#275D85', '#FFF8EA'];
    for (let i = 0; i < 48; i += 1) {
      this.confetti.push({
        x: this.boardOriginX + Math.random() * this.sqSize * 8,
        y: this.boardOriginY - 10 - Math.random() * 80,
        vx: (Math.random() - 0.5) * 90,
        vy: 80 + Math.random() * 140,
        w: 6 + Math.random() * 5,
        h: 4 + Math.random() * 4,
        rot: Math.random() * Math.PI,
        vRot: (Math.random() - 0.5) * 6,
        color: colors[i % colors.length],
        life: 0,
        maxLife: 2.8 + Math.random() * 1.2
      });
    }
  }

  _boardToCanvas(row, col) {
    const dr = this.isFlipped ? 7 - row : row;
    const dc = this.isFlipped ? 7 - col : col;
    return {
      x: this.boardOriginX + dc * this.sqSize,
      y: this.boardOriginY + dr * this.sqSize,
      cx: this.boardOriginX + (dc + 0.5) * this.sqSize,
      cy: this.boardOriginY + (dr + 0.5) * this.sqSize
    };
  }

  _canvasToBoard(px, py) {
    const dc = Math.floor((px - this.boardOriginX) / this.sqSize);
    const dr = Math.floor((py - this.boardOriginY) / this.sqSize);
    if (dc < 0 || dc >= 8 || dr < 0 || dr >= 8) return null;
    return {
      row: this.isFlipped ? 7 - dr : dr,
      col: this.isFlipped ? 7 - dc : dc
    };
  }

  _bindEvents() {
    this._ro = new ResizeObserver(() => this._resize());
    if (this.canvas.parentElement) {
      this._ro.observe(this.canvas.parentElement);
    }

    let pointerDownPos = null;
    let pointerDownSq = null;

    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.canInteract || !this.state) return;
      if (this.allowedColor && this.state.turn !== this.allowedColor) return;
      const p = getCanvasPointerPos(this.canvas, e.clientX, e.clientY, this.width, this.height);
      const sq = this._canvasToBoard(p.x, p.y);
      if (!sq) return;

      pointerDownPos = p;
      pointerDownSq = sq;

      const piece = this.state.board[sq.row][sq.col];
      // Check if clicking a valid destination for current selection first
      if (this.selectedPos) {
        const hitMove = this.validTargetsForSelection.find(
          (m) => m.to.row === sq.row && m.to.col === sq.col
        );
        if (hitMove) {
          this.onMoveIntent?.({ from: this.selectedPos, to: sq });
          this.clearSelection();
          pointerDownSq = null;
          return;
        }
      }

      if (piece && piece.color === this.state.turn) {
        const movesFrom = this.legalMoves.filter(
          (m) => m.from.row === sq.row && m.from.col === sq.col
        );
        this.selectedPos = sq;
        this.validTargetsForSelection = movesFrom;
        this.dragState = {
          from: sq,
          piece,
          x: p.x,
          y: p.y,
          dragging: false
        };
        this.canvas.setPointerCapture?.(e.pointerId);
      } else {
        this.clearSelection();
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.dragState) return;
      const p = getCanvasPointerPos(this.canvas, e.clientX, e.clientY, this.width, this.height);
      const dist = Math.hypot(p.x - pointerDownPos.x, p.y - pointerDownPos.y);
      if (dist > 6) {
        this.dragState.dragging = true;
      }
      this.dragState.x = p.x;
      this.dragState.y = p.y;
    });

    const finishDrag = (e) => {
      if (!this.dragState) return;
      const p = getCanvasPointerPos(this.canvas, e.clientX, e.clientY, this.width, this.height);
      const targetSq = this._canvasToBoard(p.x, p.y);
      const wasDragging = this.dragState.dragging;
      const fromSq = this.dragState.from;
      this.dragState = null;

      if (wasDragging && targetSq && (targetSq.row !== fromSq.row || targetSq.col !== fromSq.col)) {
        const valid = this.legalMoves.some(
          (m) =>
            m.from.row === fromSq.row &&
            m.from.col === fromSq.col &&
            m.to.row === targetSq.row &&
            m.to.col === targetSq.col
        );
        if (valid) {
          this.onMoveIntent?.({ from: fromSq, to: targetSq });
          this.clearSelection();
        }
      } else if (!wasDragging && pointerDownSq) {
        // Keep selected for click-to-move
      }
    };

    this.canvas.addEventListener('pointerup', finishDrag);
    this.canvas.addEventListener('pointercancel', () => {
      this.dragState = null;
    });
  }

  _resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const side = Math.max(260, Math.floor(Math.min(rect.width || 560, rect.height || 560)));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = side;
    this.height = side;
    this.canvas.width = Math.round(side * this.dpr);
    this.canvas.height = Math.round(side * this.dpr);
    this.canvas.style.width = `${side}px`;
    this.canvas.style.height = `${side}px`;

    const pad = Math.max(18, Math.round(side * 0.045));
    this.boardOriginX = pad;
    this.boardOriginY = pad;
    this.sqSize = (side - pad * 2) / 8;
  }

  _loop(now) {
    if (this.paused) {
      this.rafId = null;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this._update(dt, now);
    this._render(now);
    this.rafId = requestAnimationFrame((t) => this._loop(t));
  }

  _update(dt, now) {
    this.activeAnims = this.activeAnims.filter((a) => now - a.startMs < a.durationMs);
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 180 * dt;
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

  _render(now) {
    const ctx = this.ctx;
    if (!ctx) return;
    const theme = CHESS_THEMES[this.themeId] || CHESS_THEMES.walnut;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.width, this.height);

    // Outer Walnut Bezel Frame
    ctx.fillStyle = theme.frameOuter;
    ctx.beginPath();
    ctx.roundRect(0, 0, this.width, this.height, 16);
    ctx.fill();

    ctx.strokeStyle = theme.frameInner;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(4, 4, this.width - 8, this.height - 8, 13);
    ctx.stroke();

    // Inner rim shadow
    const boardTotal = this.sqSize * 8;
    ctx.fillStyle = '#1E1108';
    ctx.fillRect(this.boardOriginX - 2, this.boardOriginY - 2, boardTotal + 4, boardTotal + 4);

    // Coordinate labels along bottom & left rim
    ctx.fillStyle = theme.coordInk;
    ctx.font = `700 ${Math.max(10, Math.round(this.boardOriginX * 0.56))}px Nunito, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 8; i += 1) {
      const fileIdx = this.isFlipped ? 7 - i : i;
      const rankNum = this.isFlipped ? i + 1 : 8 - i;
      ctx.fillText(
        FILES[fileIdx],
        this.boardOriginX + (i + 0.5) * this.sqSize,
        this.boardOriginY + boardTotal + this.boardOriginX * 0.52
      );
      ctx.fillText(
        String(rankNum),
        this.boardOriginX * 0.48,
        this.boardOriginY + (i + 0.5) * this.sqSize
      );
    }

    // Squares
    for (let r = 0; r < 8; r += 1) {
      for (let c = 0; c < 8; c += 1) {
        const isLight = (r + c) % 2 === 0;
        const { x, y } = this._boardToCanvas(r, c);
        ctx.fillStyle = isLight ? theme.light : theme.dark;
        ctx.fillRect(x, y, this.sqSize + 0.4, this.sqSize + 0.4);

        if (
          this.state?.lastMove &&
          ((this.state.lastMove.from.row === r && this.state.lastMove.from.col === c) ||
            (this.state.lastMove.to.row === r && this.state.lastMove.to.col === c))
        ) {
          ctx.fillStyle = theme.lastMove;
          ctx.fillRect(x, y, this.sqSize, this.sqSize);
        }

        if (this.selectedPos && this.selectedPos.row === r && this.selectedPos.col === c) {
          ctx.fillStyle = theme.select;
          ctx.fillRect(x, y, this.sqSize, this.sqSize);
        }
      }
    }

    // King in check radial crimson glow
    if (this.state?.isCheck) {
      for (let r = 0; r < 8; r += 1) {
        for (let c = 0; c < 8; c += 1) {
          const p = this.state.board[r][c];
          if (p && p.type === 'k' && p.color === this.state.turn) {
            const { cx, cy } = this._boardToCanvas(r, c);
            const pulse = this.isReducedMotion() ? 0.85 : 0.72 + 0.28 * Math.sin(now * 0.008);
            const rg = ctx.createRadialGradient(cx, cy, this.sqSize * 0.08, cx, cy, this.sqSize * 0.56);
            rg.addColorStop(0, `rgba(218, 42, 34, ${0.88 * pulse})`);
            rg.addColorStop(0.65, `rgba(198, 42, 34, ${0.42 * pulse})`);
            rg.addColorStop(1, 'rgba(198, 42, 34, 0)');
            ctx.fillStyle = rg;
            const { x, y } = this._boardToCanvas(r, c);
            ctx.fillRect(x, y, this.sqSize, this.sqSize);
          }
        }
      }
    }

    // Legal move hints
    if (this.showLegalHints && this.selectedPos && this.validTargetsForSelection.length > 0) {
      const seenTargets = new Set();
      for (const mv of this.validTargetsForSelection) {
        const key = `${mv.to.row},${mv.to.col}`;
        if (seenTargets.has(key)) continue;
        seenTargets.add(key);
        const { cx, cy } = this._boardToCanvas(mv.to.row, mv.to.col);
        const targetPiece = this.state.board[mv.to.row][mv.to.col];
        if (targetPiece || mv.isEnPassant) {
          ctx.strokeStyle = theme.hintCapture;
          ctx.lineWidth = Math.max(3, this.sqSize * 0.08);
          ctx.beginPath();
          ctx.arc(cx, cy, this.sqSize * 0.42, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.fillStyle = theme.hintDot;
          ctx.beginPath();
          ctx.arc(cx, cy, this.sqSize * 0.16, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Pieces (skip animated destinations & dragged source)
    if (this.state?.board) {
      const hiddenDest = new Set(this.activeAnims.map((a) => `${a.to.row},${a.to.col}`));
      for (let r = 0; r < 8; r += 1) {
        for (let c = 0; c < 8; c += 1) {
          const piece = this.state.board[r][c];
          if (!piece) continue;
          if (hiddenDest.has(`${r},${c}`)) continue;
          if (
            this.dragState?.dragging &&
            this.dragState.from.row === r &&
            this.dragState.from.col === c
          ) {
            continue;
          }
          const { cx, cy } = this._boardToCanvas(r, c);
          const isSelected =
            this.selectedPos && this.selectedPos.row === r && this.selectedPos.col === c;
          drawChessPiece(ctx, piece, cx, cy, this.sqSize, { lifted: Boolean(isSelected) });
        }
      }
    }

    // Sliding animations
    for (const anim of this.activeAnims) {
      const t = clamp01((now - anim.startMs) / anim.durationMs);
      const eased = easeOutCubic(t);
      const fromC = this._boardToCanvas(anim.from.row, anim.from.col);
      const toC = this._boardToCanvas(anim.to.row, anim.to.col);
      const cx = fromC.cx + (toC.cx - fromC.cx) * eased;
      const cy = fromC.cy + (toC.cy - fromC.cy) * eased;
      drawChessPiece(ctx, anim.piece, cx, cy, this.sqSize, { lifted: true });
    }

    // Dragged piece on top
    if (this.dragState?.dragging) {
      drawChessPiece(ctx, this.dragState.piece, this.dragState.x, this.dragState.y, this.sqSize, {
        lifted: true
      });
    }

    // Spark particles
    for (const p of this.particles) {
      const alpha = 1 - p.life / p.maxLife;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Victory confetti
    for (const c of this.confetti) {
      const alpha = Math.min(1, (1 - c.life / c.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
      ctx.restore();
    }

    ctx.restore();
  }
}
