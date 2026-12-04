import { drawUnoCardFace } from '../../games/uno-klasik/cards.js';
import { drawSymbol } from '../shared/symbols.js';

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
