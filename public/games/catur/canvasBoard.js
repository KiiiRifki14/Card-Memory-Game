import { getCanvasPointerPos } from '../../js/shared/rules.js?v=39';
import { generateLegalMoves } from './domain.js?v=39';
import { generatePremoveCandidates } from './premove.js?v=1';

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
 * Each piece has a distinct silhouette, height hierarchy, and signature detail so King, Queen,
 * Bishop, Knight, Rook, and Pawn are immediately distinguishable at any board size.
 */
export function drawChessPiece(ctx, piece, cx, cy, sq, { lifted = false, scale = 1 } = {}) {
  const isWhite = piece.color === 'w';
  const fillTop = isWhite ? '#FFFDF7' : '#52453E';
  const fillMid = isWhite ? '#F3E3C6' : '#2E2520';
  const fillBot = isWhite ? '#D6BC90' : '#140F0C';
  const stroke = isWhite ? '#3A2110' : '#E9CFA0';
  const detail = isWhite ? '#7A502C' : '#D9B97E';
  const accentFill = isWhite ? '#EBD5AE' : '#3E322B';

  ctx.save();
  ctx.translate(cx, cy - (lifted ? sq * 0.08 : 0));
  ctx.scale(scale * (lifted ? 1.12 : 1), scale * (lifted ? 1.12 : 1));

  // Ground shadow
  ctx.save();
  ctx.fillStyle = lifted ? 'rgba(18, 10, 4, 0.44)' : 'rgba(18, 10, 4, 0.30)';
  ctx.beginPath();
  ctx.ellipse(0, sq * (lifted ? 0.41 : 0.35), sq * 0.32, sq * 0.075, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const grad = ctx.createLinearGradient(-sq * 0.14, -sq * 0.42, sq * 0.18, sq * 0.35);
  grad.addColorStop(0, fillTop);
  grad.addColorStop(0.55, fillMid);
  grad.addColorStop(1, fillBot);

  const s = sq;
  const mainLine = Math.max(1.6, s * 0.032);
  const detailLine = Math.max(1.2, s * 0.024);

  ctx.fillStyle = grad;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = mainLine;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const drawPedestal = (widthFrac = 0.56, tiered = false) => {
    const w = s * widthFrac;
    const h = s * 0.095;
    // Lower rim
    ctx.beginPath();
    ctx.roundRect(-w / 2, s * 0.245, w, h, s * 0.038);
    ctx.fill();
    ctx.stroke();
    if (tiered) {
      const w2 = w * 0.84;
      ctx.beginPath();
      ctx.roundRect(-w2 / 2, s * 0.185, w2, s * 0.068, s * 0.03);
      ctx.fill();
      ctx.stroke();
    }
  };

  const drawCollar = (y, widthFrac, heightFrac = 0.055) => {
    const w = s * widthFrac;
    const h = s * heightFrac;
    ctx.beginPath();
    ctx.roundRect(-w / 2, y - h / 2, w, h, h * 0.5);
    ctx.fill();
    ctx.stroke();
  };

  if (piece.type === 'p') {
    // PAWN (Pion): compact, shortest piece with round head + collar ring
    drawPedestal(0.48, false);
    ctx.beginPath();
    ctx.moveTo(-s * 0.17, s * 0.245);
    ctx.quadraticCurveTo(-s * 0.11, s * 0.08, -s * 0.075, -s * 0.03);
    ctx.lineTo(s * 0.075, -s * 0.03);
    ctx.quadraticCurveTo(s * 0.11, s * 0.08, s * 0.17, s * 0.245);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    drawCollar(-s * 0.045, 0.24, 0.05);

    ctx.beginPath();
    ctx.arc(0, -s * 0.17, s * 0.125, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Subtle specular highlight on head
    ctx.fillStyle = isWhite ? 'rgba(255,255,255,0.75)' : 'rgba(255,244,218,0.22)';
    ctx.beginPath();
    ctx.arc(-s * 0.04, -s * 0.205, s * 0.035, 0, Math.PI * 2);
    ctx.fill();
  } else if (piece.type === 'r') {
    // ROOK (Benteng): bold castle tower with 3 deep battlements & masonry lines
    drawPedestal(0.58, true);
    // Tower shaft + flared turret crown with 3 merlons
    ctx.beginPath();
    ctx.moveTo(-s * 0.19, s * 0.185);
    ctx.lineTo(-s * 0.155, -s * 0.13);
    ctx.lineTo(-s * 0.23, -s * 0.18);
    ctx.lineTo(-s * 0.23, -s * 0.34);
    ctx.lineTo(-s * 0.125, -s * 0.34);
    ctx.lineTo(-s * 0.125, -s * 0.245);
    ctx.lineTo(-s * 0.05, -s * 0.245);
    ctx.lineTo(-s * 0.05, -s * 0.34);
    ctx.lineTo(s * 0.05, -s * 0.34);
    ctx.lineTo(s * 0.05, -s * 0.245);
    ctx.lineTo(s * 0.125, -s * 0.245);
    ctx.lineTo(s * 0.125, -s * 0.34);
    ctx.lineTo(s * 0.23, -s * 0.34);
    ctx.lineTo(s * 0.23, -s * 0.18);
    ctx.lineTo(s * 0.155, -s * 0.13);
    ctx.lineTo(s * 0.19, s * 0.185);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Turret collar & stone masonry lines
    ctx.strokeStyle = detail;
    ctx.lineWidth = detailLine;
    ctx.beginPath();
    ctx.moveTo(-s * 0.195, -s * 0.165);
    ctx.lineTo(s * 0.195, -s * 0.165);
    ctx.moveTo(-s * 0.15, -s * 0.02);
    ctx.lineTo(s * 0.15, -s * 0.02);
    ctx.moveTo(-s * 0.165, s * 0.085);
    ctx.lineTo(s * 0.165, s * 0.085);
    ctx.stroke();
  } else if (piece.type === 'n') {
    // KNIGHT (Kuda): sculpted Staunton horse head with clear snout, ear, eye, and mane
    drawPedestal(0.58, true);
    ctx.beginPath();
    ctx.moveTo(-s * 0.18, s * 0.185);
    // Chest curve up to throat
    ctx.quadraticCurveTo(-s * 0.17, s * 0.04, -s * 0.04, -s * 0.03);
    // Jaw tuck & chin
    ctx.quadraticCurveTo(-s * 0.14, -s * 0.01, -s * 0.22, -s * 0.045);
    // Snout tip & muzzle
    ctx.quadraticCurveTo(-s * 0.295, -s * 0.075, -s * 0.28, -s * 0.145);
    // Bridge of nose up to brow
    ctx.quadraticCurveTo(-s * 0.21, -s * 0.24, -s * 0.08, -s * 0.305);
    // Pointed upright ear
    ctx.lineTo(-s * 0.095, -s * 0.39);
    ctx.lineTo(s * 0.015, -s * 0.325);
    // Arched crest & flowing mane down right side
    ctx.bezierCurveTo(s * 0.21, -s * 0.31, s * 0.27, -s * 0.12, s * 0.21, s * 0.07);
    ctx.quadraticCurveTo(s * 0.195, s * 0.13, s * 0.20, s * 0.185);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Mane ridge detail
    ctx.strokeStyle = detail;
    ctx.lineWidth = detailLine;
    ctx.beginPath();
    ctx.moveTo(s * 0.03, -s * 0.265);
    ctx.bezierCurveTo(s * 0.15, -s * 0.23, s * 0.18, -s * 0.07, s * 0.12, s * 0.12);
    ctx.stroke();

    // Mouth / jaw line
    ctx.beginPath();
    ctx.moveTo(-s * 0.26, -s * 0.09);
    ctx.lineTo(-s * 0.165, -s * 0.08);
    ctx.stroke();

    // Eye & nostril
    ctx.fillStyle = detail;
    ctx.beginPath();
    ctx.ellipse(-s * 0.11, -s * 0.215, s * 0.032, s * 0.022, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(-s * 0.235, -s * 0.125, s * 0.018, 0, Math.PI * 2);
    ctx.fill();
  } else if (piece.type === 'b') {
    // BISHOP (Peluncur / Gajah): slender pointed mitre with unmistakable diagonal notch & top finial
    drawPedestal(0.56, true);
    // Slender pedestal neck
    ctx.beginPath();
    ctx.moveTo(-s * 0.165, s * 0.185);
    ctx.quadraticCurveTo(-s * 0.11, s * 0.06, -s * 0.095, -s * 0.02);
    ctx.lineTo(s * 0.095, -s * 0.02);
    ctx.quadraticCurveTo(s * 0.11, s * 0.06, s * 0.165, s * 0.185);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Pointed mitre dome
    ctx.beginPath();
    ctx.moveTo(-s * 0.11, -s * 0.02);
    ctx.bezierCurveTo(-s * 0.19, -s * 0.13, -s * 0.15, -s * 0.27, 0, -s * 0.345);
    ctx.bezierCurveTo(s * 0.15, -s * 0.27, s * 0.19, -s * 0.13, s * 0.11, -s * 0.02);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Collar band
    drawCollar(-s * 0.015, 0.29, 0.052);

    // Finial orb on pointed tip
    ctx.beginPath();
    ctx.arc(0, -s * 0.38, s * 0.048, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Bold diagonal mitre cleft (signature Bishop cut) + small inner cross accent
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(2, s * 0.038);
    ctx.beginPath();
    ctx.moveTo(s * 0.095, -s * 0.265);
    ctx.lineTo(-s * 0.01, -s * 0.16);
    ctx.stroke();

    ctx.strokeStyle = detail;
    ctx.lineWidth = detailLine;
    ctx.beginPath();
    ctx.moveTo(-s * 0.05, -s * 0.13);
    ctx.lineTo(s * 0.05, -s * 0.13);
    ctx.moveTo(0, -s * 0.18);
    ctx.lineTo(0, -s * 0.08);
    ctx.stroke();
  } else if (piece.type === 'q') {
    // QUEEN (Ratu / Menteri): tall regal flared 5-point tiara coronet with pearl atop EVERY spike
    drawPedestal(0.62, true);

    // Waist & flared gown
    ctx.beginPath();
    ctx.moveTo(-s * 0.20, s * 0.185);
    ctx.quadraticCurveTo(-s * 0.16, s * 0.05, -s * 0.175, -s * 0.02);
    ctx.lineTo(s * 0.175, -s * 0.02);
    ctx.quadraticCurveTo(s * 0.16, s * 0.05, s * 0.20, s * 0.185);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 5-pointed flared royal crown (each spike holds its own pearl)
    const tips = [
      [-0.29, -0.25],
      [-0.155, -0.32],
      [0, -0.365],
      [0.155, -0.32],
      [0.29, -0.25]
    ];
    ctx.beginPath();
    ctx.moveTo(-s * 0.185, -s * 0.01);
    ctx.lineTo(s * tips[0][0], s * tips[0][1]);
    ctx.lineTo(-s * 0.155, -s * 0.12);
    ctx.lineTo(s * tips[1][0], s * tips[1][1]);
    ctx.lineTo(-s * 0.065, -s * 0.145);
    ctx.lineTo(s * tips[2][0], s * tips[2][1]);
    ctx.lineTo(s * 0.065, -s * 0.145);
    ctx.lineTo(s * tips[3][0], s * tips[3][1]);
    ctx.lineTo(s * 0.155, -s * 0.12);
    ctx.lineTo(s * tips[4][0], s * tips[4][1]);
    ctx.lineTo(s * 0.185, -s * 0.01);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Coronet headband across brow
    ctx.fillStyle = accentFill;
    ctx.beginPath();
    ctx.roundRect(-s * 0.20, -s * 0.045, s * 0.40, s * 0.065, s * 0.03);
    ctx.fill();
    ctx.stroke();

    // Pearls directly atop each of the 5 crown spikes
    ctx.fillStyle = grad;
    for (let i = 0; i < tips.length; i += 1) {
      const [px, py] = tips[i];
      const r = i === 2 ? s * 0.044 : s * 0.037;
      ctx.beginPath();
      ctx.arc(s * px, s * py - r * 0.65, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Center gem accent on headband
    ctx.fillStyle = detail;
    ctx.beginPath();
    ctx.arc(0, -s * 0.012, s * 0.022, 0, Math.PI * 2);
    ctx.fill();
  } else if (piece.type === 'k') {
    // KING (Raja): tallest & widest piece — imperial closed arched crown + bold filled Cross on top
    drawPedestal(0.64, true);

    // Broad royal body
    ctx.beginPath();
    ctx.moveTo(-s * 0.215, s * 0.185);
    ctx.quadraticCurveTo(-s * 0.175, s * 0.05, -s * 0.19, -s * 0.03);
    ctx.lineTo(s * 0.19, -s * 0.03);
    ctx.quadraticCurveTo(s * 0.175, s * 0.05, s * 0.215, s * 0.185);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Imperial closed crown (rounded royal lobes flanking central dome)
    ctx.beginPath();
    ctx.moveTo(-s * 0.195, -s * 0.02);
    ctx.bezierCurveTo(-s * 0.30, -s * 0.12, -s * 0.24, -s * 0.275, -s * 0.07, -s * 0.245);
    ctx.quadraticCurveTo(0, -s * 0.285, s * 0.07, -s * 0.245);
    ctx.bezierCurveTo(s * 0.24, -s * 0.275, s * 0.30, -s * 0.12, s * 0.195, -s * 0.02);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Central vertical crown rib & royal brow band
    ctx.strokeStyle = detail;
    ctx.lineWidth = detailLine;
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.255);
    ctx.lineTo(0, -s * 0.02);
    ctx.stroke();

    ctx.strokeStyle = stroke;
    ctx.lineWidth = mainLine;
    ctx.fillStyle = accentFill;
    ctx.beginPath();
    ctx.roundRect(-s * 0.215, -s * 0.05, s * 0.43, s * 0.068, s * 0.03);
    ctx.fill();
    ctx.stroke();

    // Bold solid filled Cross (Salib) unmistakably crowning the King
    const cw = s * 0.038; // half-thickness of cross bar
    const crossTop = -s * 0.435;
    const crossBot = -s * 0.245;
    const armY = -s * 0.355;
    const armW = s * 0.105;
    ctx.fillStyle = isWhite ? '#FFFDF7' : '#E9CFA0';
    ctx.strokeStyle = isWhite ? '#3A2110' : '#140F0C';
    ctx.lineWidth = Math.max(1.4, s * 0.026);
    ctx.beginPath();
    ctx.moveTo(-cw, crossBot);
    ctx.lineTo(-cw, armY + cw);
    ctx.lineTo(-armW, armY + cw);
    ctx.lineTo(-armW, armY - cw);
    ctx.lineTo(-cw, armY - cw);
    ctx.lineTo(-cw, crossTop);
    ctx.lineTo(cw, crossTop);
    ctx.lineTo(cw, armY - cw);
    ctx.lineTo(armW, armY - cw);
    ctx.lineTo(armW, armY + cw);
    ctx.lineTo(cw, armY + cw);
    ctx.lineTo(cw, crossBot);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

export class ChessCanvasBoard {
  constructor(canvas, { onMoveIntent, onPieceSelect, isReducedMotion, isGameplayMotionDisabled } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onMoveIntent = onMoveIntent;
    this.onPieceSelect = onPieceSelect;
    this.isReducedMotion = isReducedMotion || (() => false);
    this.isGameplayMotionDisabled = isGameplayMotionDisabled || (() => false);

    this.state = null;
    this.legalMoves = [];
    this.selectedPos = null;
    this.validTargetsForSelection = [];
    this.isFlipped = false;
    this.canInteract = false;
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

  setState(state, { canInteract = true, allowedColor = null, premoveColor = null, showLegalHints = true, animateLastMove = true } = {}) {
    const prevMatchId = this.state?.matchId;
    const prevLast = this.state?.lastMove;
    const prevMoveCount = this.state?.moveHistory?.length || 0;
    this.state = state;
    this.canInteract = (canInteract || premoveColor) && state?.status === 'PLAYING';
    const inputColor = premoveColor || state?.turn;
    if (inputColor !== this.inputColor || state?.matchId !== prevMatchId) this.clearSelection();
    this.inputColor = inputColor;
    this.showLegalHints = showLegalHints && !premoveColor;
    this.legalMoves = !this.canInteract ? [] : premoveColor
      ? generatePremoveCandidates(state, premoveColor)
      : !allowedColor || allowedColor === state.turn ? generateLegalMoves(state, state.turn) : [];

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

    if (animateLastMove && movedChanged && !this.isGameplayMotionDisabled()) {
      this.activeAnims = [
        {
          from: latestMove.from,
          to: latestMove.to,
          piece: { color: latestMove.color, type: latestMove.promotion || latestMove.piece },
          startMs: null,
          durationMs: 220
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
          startMs: null,
          durationMs: 230
        });
      }
      if (latestMove.captured || latestMove.isEnPassant) {
        this._spawnSquareBurst(latestMove.to, '#E6A628', 14);
      }
      if (latestMove.promotion) {
        this._spawnSquareBurst(latestMove.to, '#FFD067', 20);
      }
      if (!this.paused && !this.rafId) {
        this.lastFrameTime = performance.now();
        this.rafId = requestAnimationFrame((t) => this._loop(t));
      }
    }

    if (state?.status === 'CHECKMATE' && !this.isReducedMotion() && this.confetti.length === 0) {
      this._spawnConfetti();
    } else if (state?.status === 'PLAYING') {
      this.confetti = [];
    }
  }

  setPremove(move) {
    this.premove = move;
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

  _resolveCastleIntent(fromSq, targetSq, { allowRookToKing = false } = {}) {
    if (!fromSq || !targetSq || !this.state?.board) return null;
    if (fromSq.row !== targetSq.row) return null;
    const fromPiece = this.state.board[fromSq.row]?.[fromSq.col];
    const targetPiece = this.state.board[targetSq.row]?.[targetSq.col];
    if (!fromPiece || !targetPiece || fromPiece.color !== this.inputColor || targetPiece.color !== this.inputColor) {
      return null;
    }

    // King -> partner Rook (click or drag)
    if (fromPiece.type === 'k' && targetPiece.type === 'r' && fromSq.col === 4 && (targetSq.col === 7 || targetSq.col === 0)) {
      const side = targetSq.col === 7 ? 'K' : 'Q';
      return this.legalMoves.find(
        (m) => m.from.row === fromSq.row && m.from.col === fromSq.col && m.isCastle === side
      ) || null;
    }

    // Drag partner Rook -> King
    if (allowRookToKing && fromPiece.type === 'r' && targetPiece.type === 'k' && targetSq.col === 4 && (fromSq.col === 7 || fromSq.col === 0)) {
      const side = fromSq.col === 7 ? 'K' : 'Q';
      return this.legalMoves.find(
        (m) => m.from.row === targetSq.row && m.from.col === targetSq.col && m.isCastle === side
      ) || null;
    }

    return null;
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
      const p = getCanvasPointerPos(this.canvas, e.clientX, e.clientY, this.width, this.height);
      const sq = this._canvasToBoard(p.x, p.y);
      if (!sq) return;

      pointerDownPos = p;
      pointerDownSq = sq;

      const piece = this.state.board[sq.row][sq.col];
      // Check if clicking a valid destination (or partner Rook for castling) for current selection first
      if (this.selectedPos) {
        const hitMove =
          this.validTargetsForSelection.find((m) => m.to.row === sq.row && m.to.col === sq.col) ||
          this._resolveCastleIntent(this.selectedPos, sq, { allowRookToKing: false });
        if (hitMove) {
          this.onMoveIntent?.({ from: hitMove.from, to: hitMove.to });
          this.clearSelection();
          pointerDownSq = null;
          return;
        }
      }

      if (piece && piece.color === this.inputColor) {
        const movesFrom = this.legalMoves.filter(
          (m) => m.from.row === sq.row && m.from.col === sq.col
        );
        const changedSelection =
          !this.selectedPos ||
          this.selectedPos.row !== sq.row ||
          this.selectedPos.col !== sq.col;
        this.selectedPos = sq;
        this.validTargetsForSelection = movesFrom;
        if (changedSelection) {
          this.onPieceSelect?.(piece, sq);
        }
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
        const directMove = this.legalMoves.find(
          (m) =>
            m.from.row === fromSq.row &&
            m.from.col === fromSq.col &&
            m.to.row === targetSq.row &&
            m.to.col === targetSq.col
        );
        const resolvedMove =
          directMove || this._resolveCastleIntent(fromSq, targetSq, { allowRookToKing: true });
        if (resolvedMove) {
          this.onMoveIntent?.({ from: resolvedMove.from, to: resolvedMove.to });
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
    for (const a of this.activeAnims) {
      if (a.startMs === null) a.startMs = now;
    }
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
        if ([this.premove?.from, this.premove?.to].some((square) => square?.row === r && square?.col === c)) {
          ctx.strokeStyle = '#166d8a';
          ctx.lineWidth = 4;
          ctx.strokeRect(x + 2, y + 2, this.sqSize - 4, this.sqSize - 4);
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
        if (mv.isCastle) {
          // Castling target square: golden ring + dot
          ctx.strokeStyle = 'rgba(245, 184, 61, 0.92)';
          ctx.lineWidth = Math.max(2.6, this.sqSize * 0.06);
          ctx.beginPath();
          ctx.arc(cx, cy, this.sqSize * 0.25, 0, Math.PI * 2);
          ctx.stroke();
          ctx.fillStyle = 'rgba(245, 184, 61, 0.78)';
          ctx.beginPath();
          ctx.arc(cx, cy, this.sqSize * 0.11, 0, Math.PI * 2);
          ctx.fill();

          // Partner Rook square: subtle dashed golden ring showing click-to-castle affordance
          const rookCol = mv.isCastle === 'K' ? 7 : 0;
          const rookPos = this._boardToCanvas(mv.from.row, rookCol);
          ctx.save();
          ctx.strokeStyle = 'rgba(245, 184, 61, 0.85)';
          ctx.lineWidth = Math.max(2.6, this.sqSize * 0.065);
          ctx.setLineDash([this.sqSize * 0.12, this.sqSize * 0.08]);
          ctx.beginPath();
          ctx.arc(rookPos.cx, rookPos.cy, this.sqSize * 0.42, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else if (targetPiece || mv.isEnPassant) {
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
      const startMs = anim.startMs === null ? now : anim.startMs;
      const t = clamp01(Math.max(0, now - startMs) / anim.durationMs);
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
