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

    const cssW = Number(canvas.dataset.baseW || (canvas.dataset.baseW = canvas.getAttribute('width') || '66')) || 66;
    const cssH = Number(canvas.dataset.baseH || (canvas.dataset.baseH = canvas.getAttribute('height') || '96')) || 96;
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

function drawMiniDie(ctx, cx, cy, size, pips = 5, angle = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  ctx.fillStyle = 'rgba(20, 10, 4, 0.45)';
  drawRoundedRect(ctx, -size / 2 + 1.5, -size / 2 + 3.2, size, size, 5);
  ctx.fill();

  const grad = ctx.createLinearGradient(-size / 2, -size / 2, size / 2, size / 2);
  grad.addColorStop(0, '#FFFDF7');
  grad.addColorStop(1, '#E9D3AD');
  ctx.fillStyle = grad;
  drawRoundedRect(ctx, -size / 2, -size / 2, size, size, 5);
  ctx.fill();

  ctx.strokeStyle = '#6A4122';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  const d = size * 0.27;
  const coords = {
    1: [[0, 0]],
    5: [[-d, -d], [d, -d], [0, 0], [-d, d], [d, d]],
    6: [[-d, -d], [d, -d], [-d, 0], [d, 0], [-d, d], [d, d]]
  }[pips] || [[0, 0]];

  coords.forEach(([px, py], i) => {
    ctx.fillStyle = pips === 1 || (pips === 5 && i === 2) ? '#B93524' : '#3A2415';
    ctx.beginPath();
    ctx.arc(px, py, size * 0.095, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.restore();
}

function drawCaturFanVisual(ctx, cssW, cssH) {
  const boardSize = Math.min(76, cssH - 16);
  const x0 = (cssW - boardSize) / 2 - 10;
  const y0 = (cssH - boardSize) / 2 - 1;
  const sq = boardSize / 4;

  ctx.save();
  // Drop shadow + outer walnut bezel + brass hairline
  ctx.fillStyle = 'rgba(18, 9, 4, 0.56)';
  drawRoundedRect(ctx, x0 - 5, y0 - 2, boardSize + 10, boardSize + 11, 10);
  ctx.fill();

  ctx.fillStyle = '#4B2D19';
  drawRoundedRect(ctx, x0 - 5, y0 - 5, boardSize + 10, boardSize + 10, 9);
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 184, 61, 0.55)';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  for (let r = 0; r < 4; r += 1) {
    for (let c = 0; c < 4; c += 1) {
      const isHighlight = (r === 1 && c === 1) || (r === 2 && c === 2);
      ctx.fillStyle = isHighlight
        ? (r + c) % 2 === 0
          ? '#F6D98B'
          : '#A9783E'
        : (r + c) % 2 === 0
          ? '#F7E7C8'
          : '#84522A';
      ctx.fillRect(x0 + c * sq, y0 + r * sq, sq, sq);
    }
  }

  // Vector White King on (1, 1)
  const kx = x0 + sq * 1.5;
  const ky = y0 + sq * 1.55;
  ctx.save();
  ctx.fillStyle = 'rgba(30, 16, 8, 0.35)';
  ctx.beginPath();
  ctx.ellipse(kx, ky + 7, 6.5, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  const wkGrad = ctx.createLinearGradient(kx - 6, ky - 10, kx + 6, ky + 7);
  wkGrad.addColorStop(0, '#FFFDF9');
  wkGrad.addColorStop(1, '#DEC79D');
  ctx.fillStyle = wkGrad;
  ctx.strokeStyle = '#3A2415';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(kx - 5.5, ky + 6.5);
  ctx.lineTo(kx + 5.5, ky + 6.5);
  ctx.lineTo(kx + 3.5, ky - 2.5);
  ctx.lineTo(kx + 5.5, ky - 7.5);
  ctx.lineTo(kx + 2, ky - 5);
  ctx.lineTo(kx, ky - 9);
  ctx.lineTo(kx - 2, ky - 5);
  ctx.lineTo(kx - 5.5, ky - 7.5);
  ctx.lineTo(kx - 3.5, ky - 2.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Vector Black Knight on (2, 2)
  const nx = x0 + sq * 2.5;
  const ny = y0 + sq * 2.55;
  ctx.save();
  ctx.fillStyle = 'rgba(18, 9, 4, 0.42)';
  ctx.beginPath();
  ctx.ellipse(nx, ny + 7, 6.5, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  const bkGrad = ctx.createLinearGradient(nx - 5, ny - 9, nx + 5, ny + 7);
  bkGrad.addColorStop(0, '#4E372A');
  bkGrad.addColorStop(1, '#24160F');
  ctx.fillStyle = bkGrad;
  ctx.strokeStyle = '#F5B83D';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(nx - 5.5, ny + 6.5);
  ctx.lineTo(nx + 5.5, ny + 6.5);
  ctx.quadraticCurveTo(nx + 6, ny - 3, nx + 2, ny - 8.5);
  ctx.lineTo(nx - 0.5, ny - 6.5);
  ctx.lineTo(nx - 5.5, ny - 3.5);
  ctx.quadraticCurveTo(nx - 4.5, ny - 1, nx - 1.5, ny - 0.8);
  ctx.lineTo(nx - 3.8, ny + 3.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Side accent: golden pawn silhouette + wooden clock badge
  const px = x0 + boardSize + 19;
  const py = y0 + boardSize * 0.52;
  ctx.fillStyle = '#3D2412';
  drawRoundedRect(ctx, px - 12, py - 15, 24, 30, 7);
  ctx.fill();
  ctx.strokeStyle = '#F5B83D';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = '#FFF3D4';
  ctx.beginPath();
  ctx.arc(px, py - 4, 5.5, 0, Math.PI * 2);
  ctx.fill();
  drawRoundedRect(ctx, px - 6, py + 4, 12, 6, 3);
  ctx.fillStyle = '#F5B83D';
  ctx.fill();

  ctx.restore();
}

function drawLudoFanVisual(ctx, cssW, cssH) {
  const s = Math.min(76, cssH - 16);
  const x0 = (cssW - s) / 2 - 11;
  const y0 = (cssH - s) / 2 - 1;
  const q = s * 0.39;
  const cMid = s - q * 2;

  ctx.save();
  // Board tray shadow & frame
  ctx.fillStyle = 'rgba(18, 9, 4, 0.54)';
  drawRoundedRect(ctx, x0 - 5, y0 - 2, s + 10, s + 11, 11);
  ctx.fill();
  ctx.fillStyle = '#4B2D19';
  drawRoundedRect(ctx, x0 - 5, y0 - 5, s + 10, s + 10, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 184, 61, 0.52)';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Cream board base
  ctx.fillStyle = '#FBF1DE';
  drawRoundedRect(ctx, x0, y0, s, s, 6);
  ctx.fill();

  // Center track grid hints
  ctx.strokeStyle = 'rgba(90, 58, 33, 0.25)';
  ctx.lineWidth = 0.8;
  for (let i = 1; i < 6; i += 1) {
    const pos = i * (s / 6);
    ctx.beginPath();
    ctx.moveTo(x0 + pos, y0);
    ctx.lineTo(x0 + pos, y0 + s);
    ctx.moveTo(x0, y0 + pos);
    ctx.lineTo(x0 + s, y0 + pos);
    ctx.stroke();
  }

  // Colored home stretches
  ctx.fillStyle = '#D94B38';
  ctx.fillRect(x0 + s / 6, y0 + q, q - s / 6, cMid);
  ctx.fillStyle = '#257B4F';
  ctx.fillRect(x0 + q, y0 + s / 6, cMid, q - s / 6);
  ctx.fillStyle = '#E0A32A';
  ctx.fillRect(x0 + q + cMid, y0 + q, q - s / 6, cMid);
  ctx.fillStyle = '#2D6C9E';
  ctx.fillRect(x0 + q, y0 + q + cMid, cMid, q - s / 6);

  // 4 Corner bases with 2x2 tokens
  const bases = [
    { x: x0, y: y0, fill: '#C83B2B' },
    { x: x0 + q + cMid, y: y0, fill: '#1F6E47' },
    { x: x0, y: y0 + q + cMid, fill: '#276494' },
    { x: x0 + q + cMid, y: y0 + q + cMid, fill: '#D99B26' }
  ];
  bases.forEach((b) => {
    ctx.fillStyle = b.fill;
    drawRoundedRect(ctx, b.x + 1, b.y + 1, q - 2, q - 2, 4);
    ctx.fill();
    ctx.fillStyle = '#FFF9EE';
    drawRoundedRect(ctx, b.x + 4.5, b.y + 4.5, q - 9, q - 9, 3);
    ctx.fill();
    const pad = q * 0.34;
    const step = q * 0.32;
    [
      [b.x + pad, b.y + pad],
      [b.x + pad + step, b.y + pad],
      [b.x + pad, b.y + pad + step],
      [b.x + pad + step, b.y + pad + step]
    ].forEach(([tx, ty]) => {
      ctx.fillStyle = b.fill;
      ctx.beginPath();
      ctx.arc(tx, ty, 3, 0, Math.PI * 2);
      ctx.fill();
    });
  });

  // Center colorful finish triangles
  const cx = x0 + s / 2;
  const cy = y0 + s / 2;
  const tris = [
    { p1: [x0 + q, y0 + q], p2: [x0 + q, y0 + q + cMid], c: '#C83B2B' },
    { p1: [x0 + q, y0 + q], p2: [x0 + q + cMid, y0 + q], c: '#1F6E47' },
    { p1: [x0 + q + cMid, y0 + q], p2: [x0 + q + cMid, y0 + q + cMid], c: '#D99B26' },
    { p1: [x0 + q, y0 + q + cMid], p2: [x0 + q + cMid, y0 + q + cMid], c: '#276494' }
  ];
  tris.forEach((t) => {
    ctx.fillStyle = t.c;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(t.p1[0], t.p1[1]);
    ctx.lineTo(t.p2[0], t.p2[1]);
    ctx.closePath();
    ctx.fill();
  });

  // 3D Die alongside the Ludo board
  drawMiniDie(ctx, x0 + s + 19, y0 + s * 0.56, 22, 6, 0.16);
  ctx.restore();
}

function drawSnakesFanVisual(ctx, cssW, cssH) {
  const s = Math.min(76, cssH - 16);
  const x0 = (cssW - s) / 2 - 12;
  const y0 = (cssH - s) / 2 - 1;
  const tile = s / 3;

  ctx.save();
  // Board tray drop shadow + mahogany frame + golden bezel
  ctx.fillStyle = 'rgba(18, 9, 4, 0.56)';
  drawRoundedRect(ctx, x0 - 5, y0 - 2, s + 10, s + 11, 10);
  ctx.fill();

  ctx.fillStyle = '#4B2D19';
  drawRoundedRect(ctx, x0 - 5, y0 - 5, s + 10, s + 10, 9);
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 184, 61, 0.55)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 3x3 numbered mini game board grid
  const nums = [
    ['100', '99', '98'],
    ['95', '96', '97'],
    ['94', '93', '92']
  ];
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      const tx = x0 + c * tile;
      const ty = y0 + r * tile;
      if (r === 0 && c === 0) {
        ctx.fillStyle = '#F7D271'; // Finish 100 gold tile
      } else {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#FBF1DE' : '#E7CCA1';
      }
      ctx.fillRect(tx, ty, tile, tile);
      ctx.strokeStyle = 'rgba(90, 58, 33, 0.35)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(tx, ty, tile, tile);

      ctx.fillStyle = r === 0 && c === 0 ? '#6E3F0E' : 'rgba(61, 36, 18, 0.55)';
      ctx.font = '800 6.5px Nunito, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(nums[r][c], tx + 2.5, ty + 2);
    }
  }

  // Real wooden ladder with rails AND rungs (bottom-left to top-center)
  const bx1 = x0 + 11;
  const by1 = y0 + s - 9;
  const tx1 = x0 + 27;
  const ty1 = y0 + 11;
  const dx = tx1 - bx1;
  const dy = ty1 - by1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 6;
  const ny = (dx / len) * 6;

  // Ladder shadow
  ctx.save();
  ctx.strokeStyle = 'rgba(30, 14, 5, 0.32)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(bx1 + nx + 1.5, by1 + ny + 2);
  ctx.lineTo(tx1 + nx + 1.5, ty1 + ny + 2);
  ctx.moveTo(bx1 - nx + 1.5, by1 - ny + 2);
  ctx.lineTo(tx1 - nx + 1.5, ty1 - ny + 2);
  ctx.stroke();
  ctx.restore();

  // Rungs first so rails overlap cleanly
  for (let i = 1; i <= 4; i += 1) {
    const t = i / 5;
    const rx = bx1 + dx * t;
    const ry = by1 + dy * t;
    ctx.strokeStyle = '#6B3E1B';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(rx - nx, ry - ny);
    ctx.lineTo(rx + nx, ry + ny);
    ctx.stroke();
    ctx.strokeStyle = '#DFAA63';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(rx - nx, ry - ny);
    ctx.lineTo(rx + nx, ry + ny);
    ctx.stroke();
  }

  // Ladder rails
  [1, -1].forEach((side) => {
    ctx.strokeStyle = '#5B3314';
    ctx.lineWidth = 3.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx1 + nx * side, by1 + ny * side);
    ctx.lineTo(tx1 + nx * side, ty1 + ny * side);
    ctx.stroke();
    ctx.strokeStyle = '#C98945';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(bx1 + nx * side, by1 + ny * side);
    ctx.lineTo(tx1 + nx * side, ty1 + ny * side);
    ctx.stroke();
  });

  // Stylized cute Emerald Snake (top-right curving down-right)
  const sx0 = x0 + s - 16;
  const sy0 = y0 + 18;
  const c1x = x0 + s - 32;
  const c1y = y0 + 34;
  const c2x = x0 + s - 6;
  const c2y = y0 + 46;
  const sx1 = x0 + s - 22;
  const sy1 = y0 + s - 9;

  // Snake shadow
  ctx.strokeStyle = 'rgba(18, 9, 4, 0.34)';
  ctx.lineWidth = 9;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(sx0 + 1.5, sy0 + 2);
  ctx.bezierCurveTo(c1x + 1.5, c1y + 2, c2x + 1.5, c2y + 2, sx1 + 1.5, sy1 + 2);
  ctx.stroke();

  // Outer dark green body outline
  ctx.strokeStyle = '#0F4528';
  ctx.lineWidth = 8.4;
  ctx.beginPath();
  ctx.moveTo(sx0, sy0);
  ctx.bezierCurveTo(c1x, c1y, c2x, c2y, sx1, sy1);
  ctx.stroke();

  // Inner vivid green body
  ctx.strokeStyle = '#259958';
  ctx.lineWidth = 5.6;
  ctx.beginPath();
  ctx.moveTo(sx0, sy0);
  ctx.bezierCurveTo(c1x, c1y, c2x, c2y, sx1, sy1);
  ctx.stroke();

  // Golden belly spots along snake curve
  ctx.strokeStyle = '#F5C452';
  ctx.lineWidth = 2.2;
  ctx.setLineDash([2, 5.5]);
  ctx.beginPath();
  ctx.moveTo(sx0, sy0 + 3);
  ctx.bezierCurveTo(c1x, c1y, c2x, c2y, sx1, sy1 - 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Snake cute forked tongue + head + eyes
  ctx.strokeStyle = '#D6382E';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(sx0 - 5, sy0 - 2);
  ctx.lineTo(sx0 - 11, sy0 - 5);
  ctx.moveTo(sx0 - 9, sy0 - 4);
  ctx.lineTo(sx0 - 11, sy0 - 1.5);
  ctx.stroke();

  ctx.fillStyle = '#1E824B';
  ctx.strokeStyle = '#0F4528';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(sx0, sy0, 6.8, 5.2, -0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Snake eyes
  [[-2.2, -2], [1.8, -2.8]].forEach(([ex, ey]) => {
    ctx.fillStyle = '#FFFDF5';
    ctx.beginPath();
    ctx.arc(sx0 + ex, sy0 + ey, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1B110A';
    ctx.beginPath();
    ctx.arc(sx0 + ex - 0.3, sy0 + ey, 1, 0, Math.PI * 2);
    ctx.fill();
  });

  // Die + wooden pawn next to board
  drawMiniDie(ctx, x0 + s + 19, y0 + s * 0.42, 22, 5, -0.14);
  const px = x0 + s + 19;
  const py = y0 + s - 8;
  ctx.fillStyle = 'rgba(18, 9, 4, 0.42)';
  ctx.beginPath();
  ctx.ellipse(px, py + 4, 6.5, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#C83B2B';
  ctx.strokeStyle = '#3D2412';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(px - 5, py + 3);
  ctx.lineTo(px + 5, py + 3);
  ctx.lineTo(px + 2.5, py - 6);
  ctx.lineTo(px - 2.5, py - 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(px, py - 8.5, 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.restore();
}

function drawSambungKataFanVisual(ctx, w, h) {
  ctx.save();
  // Wooden tray backdrop with subtle drop shadow, wood frame, gold trim, and green felt
  const stageX = 10;
  const stageY = 8;
  const stageW = w - 20;
  const stageH = h - 16;
  const stageR = 10;

  ctx.fillStyle = 'rgba(18, 9, 4, 0.48)';
  drawRoundedRect(ctx, stageX - 2, stageY + 1, stageW + 4, stageH + 4, stageR + 2);
  ctx.fill();

  ctx.fillStyle = '#4B2D19';
  drawRoundedRect(ctx, stageX - 2, stageY - 2, stageW + 4, stageH + 4, stageR + 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 184, 61, 0.5)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#1E5C3A';
  drawRoundedRect(ctx, stageX, stageY, stageW, stageH, stageR);
  ctx.fill();

  const gap = Math.max(3, Math.min(5, Math.floor(stageW * 0.03)));
  const tileW = Math.min(24, Math.floor((stageW - 22) / 4));
  const tileH = Math.min(28, Math.floor(stageH * 0.34));
  const fontSize = Math.max(11, Math.min(14, Math.floor(tileW * 0.6)));
  const row1 = ['M', 'E', 'J', 'A'];
  const row2 = ['A', 'P', 'E', 'L'];

  const drawRow = (letters, y, highlightIdx, baseX) => {
    letters.forEach((ch, idx) => {
      const x = baseX + idx * (tileW + gap);
      const isHighlight = idx === highlightIdx;
      ctx.save();
      ctx.translate(x + tileW / 2, y + tileH / 2);
      ctx.rotate((idx - 1.5) * 0.03);
      ctx.fillStyle = isHighlight ? '#F5C452' : '#FBF1DE';
      ctx.strokeStyle = isHighlight ? '#1E5C3A' : '#6E492B';
      ctx.lineWidth = isHighlight ? 2 : 1.4;
      drawRoundedRect(ctx, -tileW / 2, -tileH / 2, tileW, tileH, Math.max(4, Math.floor(tileW * 0.25)));
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isHighlight ? '#1B3A24' : '#2E2013';
      ctx.font = `800 ${fontSize}px Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(ch, 0, 1);
      ctx.restore();
    });
  };

  const totalW = 4 * tileW + 3 * gap;
  const row1X = stageX + (stageW - totalW) * 0.38;
  const row2X = stageX + (stageW - totalW) * 0.62;
  const row1Y = stageY + stageH * 0.14;
  const row2Y = stageY + stageH * 0.56;

  drawRow(row1, row1Y, 3, row1X);
  drawRow(row2, row2Y, 0, row2X);

  // Connecting curve between A -> A
  const startX = row1X + 3 * (tileW + gap) + tileW * 0.48;
  const startY = row1Y + tileH + 1;
  const endX = row2X + tileW * 0.52;
  const endY = row2Y - 1;
  ctx.strokeStyle = '#F5C452';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.quadraticCurveTo((startX + endX) / 2, (startY + endY) / 2 + 2, endX, endY);
  ctx.stroke();

  ctx.restore();
}

function drawPropertyVisual(ctx, w, h) {
  const s = Math.min(82, h - 10);
  const x0 = (w - s) / 2 - 12;
  const y0 = (h - s) / 2 - 1;
  const cell = s / 6.5;

  ctx.save();
  // Board tray shadow + mahogany frame + golden trim
  ctx.fillStyle = 'rgba(18, 9, 4, 0.54)';
  drawRoundedRect(ctx, x0 - 4, y0 - 1, s + 8, s + 9, 10);
  ctx.fill();

  ctx.fillStyle = '#4B2D19';
  drawRoundedRect(ctx, x0 - 4, y0 - 4, s + 8, s + 8, 9);
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 184, 61, 0.62)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Emerald felt center
  ctx.fillStyle = '#1D593A';
  ctx.fillRect(x0 + 1, y0 + 1, s - 2, s - 2);

  // Subtle compass ring in felt center
  const cx = x0 + s / 2;
  const cy = y0 + s / 2;
  ctx.strokeStyle = 'rgba(245, 184, 61, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.22, 0, Math.PI * 2);
  ctx.stroke();

  // Tilted Kesempatan & Dana Warga mini card stacks
  [
    { x: cx - 10, y: cy - 8, ang: -0.32, bg: '#C65E18', edge: '#F5B83D' },
    { x: cx + 10, y: cy + 8, ang: -0.32, bg: '#1B6B44', edge: '#E2CCA4' }
  ].forEach((dk) => {
    ctx.save();
    ctx.translate(dk.x, dk.y);
    ctx.rotate(dk.ang);
    ctx.fillStyle = dk.bg;
    ctx.strokeStyle = dk.edge;
    ctx.lineWidth = 1;
    drawRoundedRect(ctx, -8, -5.5, 16, 11, 2.5);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  });

  // Perimeter property tiles around the board
  const stripColors = ['#A84231', '#4D92B0', '#C98924', '#2F7D55', '#6E4C9A', '#C84B3C', '#2E7C7B'];
  const n = 5;
  const sideLen = (s - 2 * cell) / (n - 2);
  const drawPerimTile = (tx, ty, tw, th, bandSide, colorIdx, hasHouse = false) => {
    ctx.fillStyle = '#FBF1DE';
    ctx.fillRect(tx, ty, tw, th);
    ctx.strokeStyle = '#6E492B';
    ctx.lineWidth = 0.7;
    ctx.strokeRect(tx, ty, tw, th);
    if (bandSide !== 'none') {
      ctx.fillStyle = stripColors[colorIdx % stripColors.length];
      const bh = Math.max(3.4, Math.min(tw, th) * 0.34);
      if (bandSide === 'top') ctx.fillRect(tx + 0.6, ty + 0.6, tw - 1.2, bh);
      else if (bandSide === 'bottom') ctx.fillRect(tx + 0.6, ty + th - bh - 0.6, tw - 1.2, bh);
      else if (bandSide === 'left') ctx.fillRect(tx + 0.6, ty + 0.6, bh, th - 1.2);
      else if (bandSide === 'right') ctx.fillRect(tx + tw - bh - 0.6, ty + 0.6, bh, th - 1.2);
      if (hasHouse) {
        ctx.fillStyle = '#33B254';
        ctx.fillRect(tx + tw * 0.36, ty + 1.2, tw * 0.28, 2.8);
      }
    }
  };

  // Corners
  drawPerimTile(x0, y0, cell, cell, 'none', 0);
  drawPerimTile(x0 + s - cell, y0, cell, cell, 'none', 0);
  drawPerimTile(x0, y0 + s - cell, cell, cell, 'none', 0);
  // Bottom-right START corner highlighted
  ctx.fillStyle = '#1F6844';
  ctx.fillRect(x0 + s - cell, y0 + s - cell, cell, cell);
  ctx.strokeStyle = '#F5B83D';
  ctx.lineWidth = 0.9;
  ctx.strokeRect(x0 + s - cell, y0 + s - cell, cell, cell);
  ctx.fillStyle = '#FFFDF8';
  ctx.font = '800 5.5px Nunito, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GO', x0 + s - cell / 2, y0 + s - cell / 2 + 0.5);

  for (let i = 0; i < n - 2; i += 1) {
    const offset = x0 + cell + i * sideLen;
    drawPerimTile(offset, y0, sideLen, cell, 'bottom', i, i === 1);
    drawPerimTile(offset, y0 + s - cell, sideLen, cell, 'top', i + 2, i === 0);
    const vOffset = y0 + cell + i * sideLen;
    drawPerimTile(x0, vOffset, cell, sideLen, 'right', i + 4, i === 2);
    drawPerimTile(x0 + s - cell, vOffset, cell, sideLen, 'left', i + 5, i === 1);
  }

  // Mini 3D die + bright pawn to the right of the board (like Ular Tangga / Ludo)
  drawMiniDie(ctx, x0 + s + 18, y0 + s * 0.36, 22, 6, -0.15);

  // Cute green house silhouette above the pawn
  const hx = x0 + s + 19;
  const hy = y0 + 12;
  ctx.fillStyle = '#2CA44E';
  ctx.strokeStyle = '#123A1C';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(hx, hy - 8);
  ctx.lineTo(hx + 8, hy - 1);
  ctx.lineTo(hx + 6, hy - 1);
  ctx.lineTo(hx + 6, hy + 6);
  ctx.lineTo(hx - 6, hy + 6);
  ctx.lineTo(hx - 6, hy - 1);
  ctx.lineTo(hx - 8, hy - 1);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Golden-rimmed pawn bottom-right
  const px = x0 + s + 18;
  const py = y0 + s - 8;
  ctx.fillStyle = 'rgba(18, 9, 4, 0.42)';
  ctx.beginPath();
  ctx.ellipse(px, py + 4, 6.5, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#C83B2B';
  ctx.strokeStyle = '#3D2412';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(px - 5, py + 3);
  ctx.lineTo(px + 5, py + 3);
  ctx.lineTo(px + 2.5, py - 6);
  ctx.lineTo(px - 2.5, py - 6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(px, py - 8.5, 3.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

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

    const cssW = Number(canvas.dataset.baseW || (canvas.dataset.baseW = canvas.getAttribute('width') || '176')) || 176;
    const cssH = Number(canvas.dataset.baseH || (canvas.dataset.baseH = canvas.getAttribute('height') || '96')) || 96;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    if (typeof ctx.setTransform === 'function') {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ctx.clearRect(0, 0, cssW, cssH);

    const kind = canvas.dataset.landingVisual;
    if (kind === 'property-board') {
      drawPropertyVisual(ctx, cssW, cssH);
    } else if (kind === 'uno-spotlight') {
      drawUnoSpotlightVisual(ctx, cssW, cssH, dpr);
    } else if (kind === 'memory-fan') {
      drawMemoryFanVisual(ctx, cssW, cssH);
    } else if (kind === 'uno-mercy-fan') {
      drawUnoMercyFanVisual(ctx, cssW, cssH, dpr);
    } else if (kind === 'sequence-fan') {
      drawSequenceFanVisual(ctx, cssW, cssH);
    } else if (kind === 'catur-fan') {
      drawCaturFanVisual(ctx, cssW, cssH);
    } else if (kind === 'ludo-fan') {
      drawLudoFanVisual(ctx, cssW, cssH);
    } else if (kind === 'snakes-fan') {
      drawSnakesFanVisual(ctx, cssW, cssH);
    } else if (kind === 'sambung-kata-fan') {
      drawSambungKataFanVisual(ctx, cssW, cssH);
    }
  });
}
