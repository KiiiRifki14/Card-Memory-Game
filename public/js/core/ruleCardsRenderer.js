import { drawUnoCardFace } from '../../games/uno-klasik/cards.js?v=36';
import { drawCardBack, drawCardFront, drawSymbol } from '../shared/symbols.js';

const MEMORY_TONES = {
  green: { accent: '#1F7A4C', ink: '#FFF9EC', bg: '#EDF7F0' },
  blue: { accent: '#225D94', ink: '#FFF9EC', bg: '#EEF4FA' },
  yellow: { accent: '#D4901E', ink: '#2B1A0F', bg: '#FFF7E4' },
  red: { accent: '#C8362B', ink: '#FFF9EC', bg: '#FDF0EE' }
};

const SEQ_TILE_SPECS = [
  { symbolId: 0, fill: '#C88920', lit: '#E8B84B', ink: '#241A14', label: '1' },
  { symbolId: 2, fill: '#265E49', lit: '#428C6F', ink: '#FAF3E3', label: '2' },
  { symbolId: 1, fill: '#295375', lit: '#487EA8', ink: '#FAF3E3', label: '3' },
  { symbolId: 6, fill: '#B34932', lit: '#DB6F56', ink: '#FAF3E3', label: '4' }
];

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawMemoryRuleCard(ctx, canvas, cssW, cssH) {
  const symbolId = Number(canvas.dataset.symbolId) || 0;
  const tag = (canvas.dataset.badgeTag || 'SKILL').toUpperCase();
  const toneKey = canvas.dataset.badgeTone || 'green';
  const tone = MEMORY_TONES[toneKey] || MEMORY_TONES.green;

  const padX = 4;
  const padY = 4;
  const w = cssW - padX * 2;
  const h = cssH - padY * 2;
  const r = 9;

  ctx.save();
  ctx.fillStyle = 'rgba(20, 10, 4, 0.24)';
  drawRoundedRect(ctx, padX + 1.5, padY + 3, w, h, r);
  ctx.fill();

  const cardGrad = ctx.createLinearGradient(padX, padY, padX, padY + h);
  cardGrad.addColorStop(0, '#FFFDF7');
  cardGrad.addColorStop(1, '#F3E7CC');
  ctx.fillStyle = cardGrad;
  drawRoundedRect(ctx, padX, padY, w, h, r);
  ctx.fill();

  ctx.lineWidth = 1.6;
  ctx.strokeStyle = '#C9B182';
  ctx.stroke();

  // Inner subtle frame
  ctx.fillStyle = tone.bg;
  drawRoundedRect(ctx, padX + 5, padY + 5, w - 10, h - 25, 6);
  ctx.fill();

  // Top corner micro badge
  ctx.fillStyle = tone.accent;
  drawRoundedRect(ctx, padX + 7, padY + 7, w - 14, 13, 4);
  ctx.fill();
  ctx.fillStyle = tone.ink;
  ctx.font = '800 8px Nunito, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(tag, padX + w / 2, padY + 13.8);

  // Authentic in-game Meja Memori vector symbol
  drawSymbol(ctx, symbolId, padX + w / 2, padY + h * 0.56, Math.min(w, h) * 0.52);

  // Bottom warm wood accent bar
  ctx.fillStyle = tone.accent;
  drawRoundedRect(ctx, padX + 11, padY + h - 12, w - 22, 4.5, 2.25);
  ctx.fill();
  ctx.restore();
}

function drawSequenceRuleTile(ctx, canvas, cssW, cssH) {
  const specIdx = Math.max(0, Math.min(SEQ_TILE_SPECS.length - 1, Number(canvas.dataset.tileIndex) || 0));
  const spec = SEQ_TILE_SPECS[specIdx];
  const size = Math.min(cssW - 8, cssH - 20);
  const x = (cssW - size) / 2;
  const y = (cssH - size) / 2 - 2;
  const r = 11;

  ctx.save();
  // Dark wood tray backing behind tile (just like Urut Kilat canvas)
  ctx.fillStyle = '#2B1B10';
  drawRoundedRect(ctx, x - 3, y - 3, size + 6, size + 10, r + 3);
  ctx.fill();
  ctx.strokeStyle = '#6A4728';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 3D beveled tile drop edge
  ctx.fillStyle = '#18100A';
  drawRoundedRect(ctx, x, y + 4, size, size, r);
  ctx.fill();

  // Illuminated wooden tile body
  const tileGrad = ctx.createRadialGradient(
    x + size * 0.35,
    y + size * 0.3,
    size * 0.08,
    x + size / 2,
    y + size / 2,
    size * 0.72
  );
  tileGrad.addColorStop(0, spec.lit);
  tileGrad.addColorStop(1, spec.fill);
  ctx.fillStyle = tileGrad;
  drawRoundedRect(ctx, x, y, size, size, r);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 245, 220, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Centered symbol & corner index matching SequenceCanvasGame
  drawSymbol(ctx, spec.symbolId, x + size / 2, y + size * 0.52, size * 0.54);

  ctx.fillStyle = spec.ink;
  ctx.font = '800 10px Nunito, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(spec.label, x + 6, y + 5);
  ctx.restore();
}

export function renderAllRuleVisuals(containerEl, { force = false } = {}) {
  if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return;
  const canvases = containerEl.querySelectorAll('canvas[data-rule-visual]');
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);

  canvases.forEach((canvas) => {
    if (!force && canvas.dataset.rendered === '1') return;
    if (typeof canvas.getContext !== 'function') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssW = Number(canvas.getAttribute('width')) || 66;
    const cssH = Number(canvas.getAttribute('height')) || 96;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ctx.clearRect(0, 0, cssW, cssH);

    const kind = canvas.dataset.ruleVisual;
    if (kind === 'uno') {
      const color = canvas.dataset.color || 'red';
      const value = canvas.dataset.value || '5';
      const enable07Rules = canvas.dataset.mercy === '1';
      drawUnoCardFace(
        ctx,
        { color, value },
        3,
        3,
        cssW - 6,
        cssH - 6,
        { playable: true, isViewerTurn: false, enable07Rules, dpr }
      );
    } else if (kind === 'memory') {
      drawMemoryRuleCard(ctx, canvas, cssW, cssH);
    } else if (kind === 'sequence') {
      drawSequenceRuleTile(ctx, canvas, cssW, cssH);
    }

    canvas.dataset.rendered = '1';
  });
}

function drawUnoSpotlightVisual(ctx, cssW, cssH, dpr) {
  const glow = ctx.createRadialGradient(cssW * 0.5, cssH * 0.52, 12, cssW * 0.5, cssH * 0.52, cssW * 0.48);
  glow.addColorStop(0, 'rgba(255, 214, 110, 0.34)');
  glow.addColorStop(1, 'rgba(255, 214, 110, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, cssW, cssH);

  const cardW = Math.round(cssW * 0.435);
  const cardH = Math.round(cardW * 1.46);
  const cy = cssH * 0.52;

  const cards = [
    { color: 'red', value: 'draw2', x: cssW * 0.37, y: cy + 3, angle: -0.17 },
    { color: 'wild', value: 'wild4', x: cssW * 0.64, y: cy - 2, angle: 0.14 }
  ];

  cards.forEach((item) => {
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(item.angle);
    drawUnoCardFace(ctx, { color: item.color, value: item.value }, -cardW / 2, -cardH / 2, cardW, cardH, {
      playable: true,
      isViewerTurn: false,
      dpr
    });
    ctx.restore();
  });
}

function drawMemoryFanVisual(ctx, cssW, cssH) {
  const cardW = 46;
  const cardH = 68;
  const cy = cssH * 0.53;

  const specs = [
    { kind: 'back', x: cssW * 0.31, y: cy + 4, angle: -0.22 },
    { kind: 'front', pairId: 2, x: cssW * 0.5, y: cy - 2, angle: -0.02 },
    { kind: 'front', pairId: 1, x: cssW * 0.69, y: cy + 4, angle: 0.2 }
  ];

  specs.forEach((item) => {
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(item.angle);
    if (item.kind === 'back') {
      drawCardBack(ctx, -cardW / 2, -cardH / 2, cardW, cardH, { isHovered: false });
    } else {
      drawCardFront(ctx, -cardW / 2, -cardH / 2, cardW, cardH, item.pairId, { isMatched: false });
    }
    ctx.restore();
  });
}

function drawUnoMercyFanVisual(ctx, cssW, cssH, dpr) {
  const cardW = 46;
  const cardH = 68;
  const cy = cssH * 0.53;

  const cards = [
    { color: 'red', value: 'draw4', x: cssW * 0.31, y: cy + 4, angle: -0.22 },
    { color: 'wild', value: 'wild_roulette', x: cssW * 0.5, y: cy - 2, angle: 0 },
    { color: 'wild', value: 'wild25', x: cssW * 0.69, y: cy + 4, angle: 0.22 }
  ];

  cards.forEach((item) => {
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.rotate(item.angle);
    drawUnoCardFace(ctx, { color: item.color, value: item.value }, -cardW / 2, -cardH / 2, cardW, cardH, {
      playable: true,
      isViewerTurn: false,
      enable07Rules: true,
      dpr
    });
    ctx.restore();
  });
}

function drawSequenceFanVisual(ctx, cssW, cssH) {
  const trayW = 152;
  const trayH = 54;
  const trayX = (cssW - trayW) / 2;
  const trayY = (cssH - trayH) / 2;

  ctx.save();
  ctx.fillStyle = 'rgba(20, 10, 4, 0.58)';
  drawRoundedRect(ctx, trayX, trayY + 2, trayW, trayH, 12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 184, 61, 0.42)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const size = 32;
  const gap = 5;
  const startX = (cssW - (size * 4 + gap * 3)) / 2;
  const tileY = (cssH - size) / 2 - 1;

  SEQ_TILE_SPECS.forEach((spec, idx) => {
    const x = startX + idx * (size + gap);
    const y = tileY;
    const r = 8;

    ctx.save();
    if (idx === 1) {
      ctx.shadowColor = 'rgba(245, 184, 61, 0.65)';
      ctx.shadowBlur = 10;
    }
    ctx.fillStyle = '#18100A';
    drawRoundedRect(ctx, x, y + 3, size, size, r);
    ctx.fill();

    const grad = ctx.createRadialGradient(x + size * 0.35, y + size * 0.28, 2, x + size / 2, y + size / 2, size * 0.72);
    grad.addColorStop(0, spec.lit);
    grad.addColorStop(1, spec.fill);
    ctx.fillStyle = grad;
    drawRoundedRect(ctx, x, y, size, size, r);
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.strokeStyle = idx === 1 ? '#FFE599' : 'rgba(255, 245, 220, 0.55)';
    ctx.lineWidth = idx === 1 ? 1.8 : 1.2;
    ctx.stroke();

    drawSymbol(ctx, spec.symbolId, x + size / 2, y + size * 0.54, size * 0.52);

    ctx.fillStyle = spec.ink;
    ctx.font = '800 8px Nunito, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(spec.label, x + 4.5, y + 3.5);
    ctx.restore();
  });

  ctx.restore();
}

export function renderLandingCardVisuals(containerEl = typeof document !== 'undefined' ? document : null) {
  if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return;
  const canvases = containerEl.querySelectorAll('canvas[data-landing-visual]');
  const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);

  canvases.forEach((canvas) => {
    if (typeof canvas.getContext !== 'function') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssW = Number(canvas.getAttribute('width')) || 176;
    const cssH = Number(canvas.getAttribute('height')) || 96;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ctx.clearRect(0, 0, cssW, cssH);

    const kind = canvas.dataset.landingVisual;
    if (kind === 'uno-spotlight') {
      drawUnoSpotlightVisual(ctx, cssW, cssH, dpr);
    } else if (kind === 'memory-fan') {
      drawMemoryFanVisual(ctx, cssW, cssH);
    } else if (kind === 'uno-mercy-fan') {
      drawUnoMercyFanVisual(ctx, cssW, cssH, dpr);
    } else if (kind === 'sequence-fan') {
      drawSequenceFanVisual(ctx, cssW, cssH);
    }
  });
}
