import { UNO_COLOR_LABELS } from './engine.js?v=38';

export const UNO_CARD_PALETTE = Object.freeze({
  red: { fill: '#C8362B', dark: '#8F2118', ink: '#FFF9EC', name: 'Merah' },
  yellow: { fill: '#E8A825', dark: '#B57B0D', ink: '#2B1A0F', name: 'Kuning' },
  green: { fill: '#1E7A46', dark: '#12522E', ink: '#FFF9EC', name: 'Hijau' },
  blue: { fill: '#225D94', dark: '#163E65', ink: '#FFF9EC', name: 'Biru' },
  wild: { fill: '#241D18', dark: '#140F0C', ink: '#FFF9EC', name: 'Liar' }
});

const spriteCache = new Map();
const MAX_CACHE_ENTRIES = 240;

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

export function drawColorShapeGlyph(ctx, color, cx, cy, r, ink = '#FFF9EC') {
  ctx.save();
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineWidth = Math.max(1.2, r * 0.24);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (color === 'red') {
    // Diamond
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.85, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r * 0.85, cy);
    ctx.closePath();
    ctx.fill();
  } else if (color === 'yellow') {
    // Circle sun emblem
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2);
    ctx.fill();
  } else if (color === 'green') {
    // Triangle leaf emblem
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.92);
    ctx.lineTo(cx + r * 0.9, cy + r * 0.72);
    ctx.lineTo(cx - r * 0.9, cy + r * 0.72);
    ctx.closePath();
    ctx.fill();
  } else if (color === 'blue') {
    // Rounded square / droplet shield
    drawRoundedRect(ctx, cx - r * 0.68, cy - r * 0.68, r * 1.36, r * 1.36, r * 0.3);
    ctx.fill();
  }
  ctx.restore();
}

function drawSkipEmblem(ctx, cx, cy, size, strokeColor) {
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(2.6, size * 0.22);
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.68, 0, Math.PI * 2);
  ctx.stroke();

  const d = size * 0.48;
  ctx.beginPath();
  ctx.moveTo(cx - d, cy - d);
  ctx.lineTo(cx + d, cy + d);
  ctx.stroke();
  ctx.restore();
}

function drawReverseEmblem(ctx, cx, cy, size, fillColor) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.42);
  ctx.fillStyle = fillColor;
  ctx.strokeStyle = 'rgba(255, 248, 234, 0.45)';
  ctx.lineWidth = Math.max(1, size * 0.04);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Sleek interlocking curved tabletop reverse ribbons (2 symmetrical arcs)
  const rOut = size * 0.62;
  const rIn = size * 0.36;
  const rMid = (rOut + rIn) / 2;
  const headSpread = size * 0.23;

  for (let k = 0; k < 2; k += 1) {
    ctx.save();
    ctx.rotate(k * Math.PI);
    const aStart = -0.25;
    const aEnd = Math.PI * 0.66;
    const aTip = Math.PI * 0.88;

    ctx.beginPath();
    ctx.arc(0, 0, rOut, aStart, aEnd, false);
    ctx.lineTo(Math.cos(aEnd) * (rMid + headSpread), Math.sin(aEnd) * (rMid + headSpread));
    ctx.lineTo(Math.cos(aTip) * rMid, Math.sin(aTip) * rMid);
    ctx.lineTo(Math.cos(aEnd) * Math.max(2, rMid - headSpread), Math.sin(aEnd) * Math.max(2, rMid - headSpread));
    ctx.arc(0, 0, rIn, aEnd, aStart, true);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function drawDrawTwoEmblem(ctx, cx, cy, size, fillColor, rimColor) {
  ctx.save();
  const cw = size * 0.66;
  const ch = size * 0.92;

  ctx.save();
  ctx.translate(cx - size * 0.18, cy + size * 0.12);
  ctx.rotate(-0.14);
  drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, size * 0.12);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.08);
  ctx.strokeStyle = rimColor;
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(cx + size * 0.18, cy - size * 0.1);
  ctx.rotate(0.12);
  drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, size * 0.12);
  ctx.fillStyle = fillColor;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.08);
  ctx.strokeStyle = rimColor;
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}

function drawDrawFourColoredEmblem(ctx, cx, cy, size, fillColor, rimColor) {
  const offsets = [
    [-0.3, 0.14, -0.14],
    [-0.1, -0.05, -0.04],
    [0.1, 0.1, 0.06],
    [0.3, -0.1, 0.15]
  ];
  const cw = size * 0.46;
  const ch = size * 0.66;
  for (let i = 0; i < 4; i += 1) {
    const [ox, oy, rot] = offsets[i];
    ctx.save();
    ctx.translate(cx + size * ox, cy + size * oy);
    ctx.rotate(rot);
    drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, size * 0.09);
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.lineWidth = Math.max(1.4, size * 0.07);
    ctx.strokeStyle = rimColor;
    ctx.stroke();
    ctx.restore();
  }
}

function drawSkipEveryoneEmblem(ctx, cx, cy, size, strokeColor) {
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(2.2, size * 0.17);
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.74, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = Math.max(2.0, size * 0.14);
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
  ctx.stroke();

  const d = size * 0.52;
  ctx.lineWidth = Math.max(2.4, size * 0.19);
  ctx.beginPath();
  ctx.moveTo(cx - d, cy - d);
  ctx.lineTo(cx + d, cy + d);
  ctx.stroke();
  ctx.restore();
}

function drawDiscardAllEmblem(ctx, cx, cy, size, fillColor, rimColor) {
  const offsets = [
    [-0.24, -0.14, -0.16],
    [0.02, -0.18, 0],
    [0.26, -0.1, 0.16]
  ];
  const cw = size * 0.44;
  const ch = size * 0.62;
  for (let i = 0; i < offsets.length; i += 1) {
    const [ox, oy, rot] = offsets[i];
    ctx.save();
    ctx.translate(cx + size * ox, cy + size * oy);
    ctx.rotate(rot);
    drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, size * 0.09);
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.lineWidth = Math.max(1.4, size * 0.07);
    ctx.strokeStyle = rimColor;
    ctx.stroke();
    ctx.restore();
  }
  // Downward sweep arrow indicating discard all
  ctx.save();
  ctx.strokeStyle = fillColor;
  ctx.lineWidth = Math.max(2.4, size * 0.16);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - size * 0.34, cy + size * 0.24);
  ctx.lineTo(cx, cy + size * 0.54);
  ctx.lineTo(cx + size * 0.34, cy + size * 0.24);
  ctx.stroke();
  ctx.restore();
}

function drawWildFourEmblem(ctx, cx, cy, size) {
  const colors = ['#C8362B', '#225D94', '#E8A825', '#1E7A46'];
  const offsets = [
    [-0.36, 0.14, -0.18],
    [-0.12, -0.06, -0.06],
    [0.12, 0.12, 0.08],
    [0.36, -0.12, 0.18]
  ];
  const cw = size * 0.52;
  const ch = size * 0.74;
  for (let i = 0; i < 4; i += 1) {
    const [ox, oy, rot] = offsets[i];
    ctx.save();
    ctx.translate(cx + size * ox, cy + size * oy);
    ctx.rotate(rot);
    drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, size * 0.1);
    ctx.fillStyle = colors[i];
    ctx.fill();
    ctx.lineWidth = Math.max(1.4, size * 0.07);
    ctx.strokeStyle = '#FFF9EC';
    ctx.stroke();
    ctx.restore();
  }
}

function drawWildOvalQuadrants(ctx, cx, cy, rx, ry) {
  const quads = [
    { start: Math.PI, end: Math.PI * 1.5, fill: '#C8362B' },
    { start: Math.PI * 1.5, end: Math.PI * 2, fill: '#225D94' },
    { start: 0, end: Math.PI * 0.5, fill: '#1E7A46' },
    { start: Math.PI * 0.5, end: Math.PI, fill: '#E8A825' }
  ];
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.34);
  for (const q of quads) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.ellipse(0, 0, rx, ry, 0, q.start, q.end);
    ctx.closePath();
    ctx.fillStyle = q.fill;
    ctx.fill();
  }
  ctx.lineWidth = Math.max(2, rx * 0.08);
  ctx.strokeStyle = '#FFF9EC';
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawWildMegaPlusEmblem(ctx, cx, cy, size, badgeText) {
  const colors = ['#C8362B', '#E8A825', '#1E7A46', '#225D94'];
  const fan = [
    [-0.44, 0.16, -0.32],
    [-0.16, -0.1, -0.11],
    [0.16, -0.08, 0.11],
    [0.44, 0.16, 0.32]
  ];
  const cw = size * 0.46;
  const ch = size * 0.66;
  for (let i = 0; i < fan.length; i += 1) {
    const [ox, oy, rot] = fan[i];
    ctx.save();
    ctx.translate(cx + size * ox, cy + size * oy);
    ctx.rotate(rot);
    drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, size * 0.09);
    ctx.fillStyle = colors[i];
    ctx.fill();
    ctx.lineWidth = Math.max(1.3, size * 0.065);
    ctx.strokeStyle = '#FFF9EC';
    ctx.stroke();
    ctx.restore();
  }

  // Bold center ember-gold medallion showing +6 / +8 / +10 / +15 / +25 cleanly
  const badgeR = size * 0.56;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy + size * 0.02, badgeR, 0, Math.PI * 2);
  ctx.fillStyle =
    badgeText === '+25' || badgeText === '+15'
      ? '#8B1410'
      : badgeText === '+10'
        ? '#A81F17'
        : badgeText === '+8'
          ? '#C8362B'
          : '#B55012';
  ctx.fill();
  ctx.lineWidth = Math.max(2, size * 0.09);
  ctx.strokeStyle = '#FFD067';
  ctx.stroke();

  const fontSize = Math.round(size * (badgeText.length >= 3 ? 0.52 : 0.66));
  ctx.font = `900 ${fontSize}px "Baloo 2", "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(26, 12, 6, 0.55)';
  ctx.fillText(badgeText, cx + 1.2, cy + size * 0.04 + 1.5);
  ctx.fillStyle = '#FFF9EC';
  ctx.fillText(badgeText, cx, cy + size * 0.04);
  ctx.restore();
}

function drawWildReverseFourEmblem(ctx, cx, cy, size) {
  drawWildFourEmblem(ctx, cx, cy, size * 0.84);
  ctx.save();
  ctx.strokeStyle = '#FFD067';
  ctx.lineWidth = Math.max(2.2, size * 0.13);
  ctx.lineCap = 'round';
  const r = size * 0.72;
  ctx.beginPath();
  ctx.arc(cx, cy, r, -Math.PI * 0.82, -Math.PI * 0.18);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r, Math.PI * 0.18, Math.PI * 0.82);
  ctx.stroke();
  ctx.restore();
}

function drawWildRouletteEmblem(ctx, cx, cy, size) {
  const quads = [
    { start: Math.PI, end: Math.PI * 1.5, fill: '#C8362B' },
    { start: Math.PI * 1.5, end: Math.PI * 2, fill: '#225D94' },
    { start: 0, end: Math.PI * 0.5, fill: '#1E7A46' },
    { start: Math.PI * 0.5, end: Math.PI, fill: '#E8A825' }
  ];
  const r = size * 0.74;
  ctx.save();
  for (const q of quads) {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, q.start, q.end);
    ctx.closePath();
    ctx.fillStyle = q.fill;
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(2, size * 0.09);
  ctx.strokeStyle = '#FFD067';
  ctx.stroke();

  // Center spindle + pointer needle
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.24, 0, Math.PI * 2);
  ctx.fillStyle = '#FFF8EA';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(cx, cy - r * 1.04);
  ctx.lineTo(cx - r * 0.18, cy - r * 0.64);
  ctx.lineTo(cx + r * 0.18, cy - r * 0.64);
  ctx.closePath();
  ctx.fillStyle = '#FFD067';
  ctx.fill();
  ctx.restore();
}

function drawWildGaliEmblem(ctx, cx, cy, size) {
  const cw = size * 0.64;
  const ch = size * 0.84;
  // Back dark deck silhouette
  ctx.save();
  ctx.translate(cx - size * 0.16, cy - size * 0.06);
  ctx.rotate(-0.14);
  drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, size * 0.1);
  ctx.fillStyle = '#3D2412';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, size * 0.075);
  ctx.strokeStyle = '#FFD067';
  ctx.stroke();
  ctx.restore();

  // Front pulled glowing card with 4-color stripe
  ctx.save();
  ctx.translate(cx + size * 0.18, cy + size * 0.06);
  ctx.rotate(0.12);
  drawRoundedRect(ctx, -cw / 2, -ch / 2, cw, ch, size * 0.1);
  ctx.fillStyle = '#FFF8EA';
  ctx.fill();
  ctx.lineWidth = Math.max(1.6, size * 0.08);
  ctx.strokeStyle = '#2B1A0F';
  ctx.stroke();

  const sw = cw * 0.28;
  const sh = ch * 0.28;
  const cols = ['#C8362B', '#E8A825', '#1E7A46', '#225D94'];
  cols.forEach((col, idx) => {
    const gx = idx % 2 === 0 ? -sw * 0.65 : sw * 0.65;
    const gy = idx < 2 ? -sh * 0.65 : sh * 0.65;
    drawRoundedRect(ctx, gx - sw * 0.45, gy - sh * 0.45, sw * 0.9, sh * 0.9, size * 0.04);
    ctx.fillStyle = col;
    ctx.fill();
  });
  ctx.restore();
}

function getCornerLabel(value) {
  switch (value) {
    case 'skip':
      return 'SKP';
    case 'skip_everyone':
      return 'SKP!';
    case 'reverse':
      return 'REV';
    case 'discard_all':
      return 'ALL';
    case 'draw2':
      return '+2';
    case 'draw4':
      return '+4';
    case 'wild':
      return 'W';
    case 'wild4':
      return '+4';
    case 'wild_reverse4':
      return 'R+4';
    case 'wild6':
      return '+6';
    case 'wild8':
      return '+8';
    case 'wild10':
      return '+10';
    case 'wild15':
      return '+15';
    case 'wild25':
      return '+25';
    case 'wild_roulette':
      return 'RLT';
    case 'wild_gali':
      return 'GALI';
    default:
      return String(value);
  }
}

function drawSevenSwapIcon(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  const hw = size * 0.72;
  const ah = size * 0.34;
  const barH = Math.max(1.4, size * 0.17);
  // Top arrow pointing right (->)
  const ty = cy - size * 0.24;
  ctx.beginPath();
  ctx.moveTo(cx - hw, ty - barH / 2);
  ctx.lineTo(cx + hw * 0.24, ty - barH / 2);
  ctx.lineTo(cx + hw * 0.24, ty - ah);
  ctx.lineTo(cx + hw, ty);
  ctx.lineTo(cx + hw * 0.24, ty + ah);
  ctx.lineTo(cx + hw * 0.24, ty + barH / 2);
  ctx.lineTo(cx - hw, ty + barH / 2);
  ctx.closePath();
  ctx.fill();

  // Bottom arrow pointing left (<-)
  const by = cy + size * 0.24;
  ctx.beginPath();
  ctx.moveTo(cx + hw, by - barH / 2);
  ctx.lineTo(cx - hw * 0.24, by - barH / 2);
  ctx.lineTo(cx - hw * 0.24, by - ah);
  ctx.lineTo(cx - hw, by);
  ctx.lineTo(cx - hw * 0.24, by + ah);
  ctx.lineTo(cx - hw * 0.24, by + barH / 2);
  ctx.lineTo(cx + hw, by + barH / 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawZeroPassIcon(ctx, cx, cy, size, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  const r = size * 0.56;
  ctx.lineWidth = Math.max(1.5, size * 0.18);
  ctx.lineCap = 'round';

  // Two opposing curved cycle arcs with arrowheads
  for (let i = 0; i < 2; i += 1) {
    const startA = i * Math.PI - 0.55;
    const endA = startA + Math.PI * 0.72;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startA, endA);
    ctx.stroke();

    const tipX = cx + Math.cos(endA) * r;
    const tipY = cy + Math.sin(endA) * r;
    const tangent = endA + Math.PI / 2;
    const head = Math.max(2.6, size * 0.28);
    ctx.save();
    ctx.translate(tipX, tipY);
    ctx.rotate(tangent);
    ctx.beginPath();
    ctx.moveTo(head * 0.55, 0);
    ctx.lineTo(-head * 0.65, -head * 0.62);
    ctx.lineTo(-head * 0.65, head * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

function renderCardSprite(card, w, h, dpr, { enable07Rules = false } = {}) {
  const pw = Math.max(8, Math.round(w * dpr));
  const ph = Math.max(12, Math.round(h * dpr));
  const off = document.createElement('canvas');
  off.width = pw;
  off.height = ph;
  const ctx = off.getContext('2d');
  ctx.scale(dpr, dpr);

  const pal = UNO_CARD_PALETTE[card.color] || UNO_CARD_PALETTE.wild;
  const radius = Math.max(6, Math.min(14, w * 0.13));
  const pad = Math.max(3, w * 0.075);

  // Outer ivory linen frame with dark walnut edge matching Meja Main cards
  drawRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, radius);
  ctx.fillStyle = '#FFF8EA';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, w * 0.025);
  ctx.strokeStyle = '#3D2412';
  ctx.stroke();

  // Inner colored face
  const ix = pad;
  const iy = pad;
  const iw = w - pad * 2;
  const ih = h - pad * 2;
  const innerRadius = Math.max(4, radius - pad * 0.6);

  drawRoundedRect(ctx, ix, iy, iw, ih, innerRadius);
  const grad = ctx.createLinearGradient(ix, iy, ix, iy + ih);
  grad.addColorStop(0, pal.fill);
  grad.addColorStop(1, pal.dark);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 249, 236, 0.3)';
  ctx.stroke();

  const cx = w / 2;
  const cy = h / 2;

  // Classic tilted UNO oval
  if (card.value === 'wild') {
    drawWildOvalQuadrants(ctx, cx, cy, iw * 0.36, ih * 0.34);
  } else {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.34);
    ctx.beginPath();
    ctx.ellipse(0, 0, iw * 0.38, ih * 0.34, 0, 0, Math.PI * 2);
    ctx.fillStyle = card.color === 'wild' ? '#FFF8EA' : 'rgba(255, 248, 234, 0.94)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.5, w * 0.025);
    ctx.strokeStyle = card.color === 'wild' ? '#F5B83D' : pal.dark;
    ctx.stroke();
    ctx.restore();
  }

  // Center symbol or number
  const centerColor = card.color === 'yellow' ? '#2B1A0F' : pal.fill;
  if (card.value === 'skip') {
    drawSkipEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.34, centerColor);
  } else if (card.value === 'skip_everyone') {
    drawSkipEveryoneEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.34, centerColor);
  } else if (card.value === 'reverse') {
    drawReverseEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.38, centerColor);
  } else if (card.value === 'discard_all') {
    drawDiscardAllEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.38, pal.fill, '#FFF8EA');
  } else if (card.value === 'draw2') {
    drawDrawTwoEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.36, pal.fill, '#FFF8EA');
  } else if (card.value === 'draw4') {
    drawDrawFourColoredEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.4, pal.fill, '#FFF8EA');
  } else if (card.value === 'wild4') {
    drawWildFourEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.42);
  } else if (card.value === 'wild_reverse4') {
    drawWildReverseFourEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.42);
  } else if (card.value === 'wild_roulette') {
    drawWildRouletteEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.42);
  } else if (card.value === 'wild_gali') {
    drawWildGaliEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.42);
  } else if (
    card.value === 'wild6' ||
    card.value === 'wild8' ||
    card.value === 'wild10' ||
    card.value === 'wild15' ||
    card.value === 'wild25'
  ) {
    drawWildMegaPlusEmblem(ctx, cx, cy, Math.min(iw, ih) * 0.44, getCornerLabel(card.value));
  } else if (card.value !== 'wild') {
    const isSpecial07 = enable07Rules && (card.value === '7' || card.value === '0');
    const fontSize = Math.round(h * (isSpecial07 ? 0.33 : 0.38));
    const numY = isSpecial07 ? cy - h * 0.065 : cy + 0.5;
    ctx.save();
    ctx.font = `800 ${fontSize}px "Baloo 2", "Trebuchet MS", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Subtle drop offset in cream/dark for punchy legibility
    ctx.fillStyle = 'rgba(43, 26, 15, 0.22)';
    ctx.fillText(card.value, cx + 1.4, numY + 1.8);

    ctx.fillStyle = centerColor;
    ctx.fillText(card.value, cx, numY);

    // Classic underline on 6 and 9
    if (card.value === '6' || card.value === '9') {
      const barW = fontSize * 0.42;
      const barY = numY + fontSize * 0.34;
      ctx.fillRect(cx - barW / 2, barY, barW, Math.max(2, fontSize * 0.08));
    }

    // Clear 0-Pass / 7-Swap badge inside oval when 0/7 rule is active
    if (isSpecial07) {
      const badgeW = Math.max(18, w * 0.34);
      const badgeH = Math.max(12, h * 0.145);
      const badgeY = cy + h * 0.175;
      drawRoundedRect(ctx, cx - badgeW / 2, badgeY - badgeH / 2, badgeW, badgeH, badgeH / 2);
      ctx.fillStyle = card.color === 'yellow' ? '#2B1A0F' : pal.dark;
      ctx.fill();
      ctx.lineWidth = Math.max(1, w * 0.018);
      ctx.strokeStyle = '#FFD067';
      ctx.stroke();

      const iconSize = badgeH * 0.56;
      if (card.value === '7') {
        drawSevenSwapIcon(ctx, cx, badgeY, iconSize, '#FFD067');
      } else {
        drawZeroPassIcon(ctx, cx, badgeY, iconSize, '#FFD067');
      }
    }
    ctx.restore();
  }

  // Corner indices + accessibility shape dot
  const cornerLabel = getCornerLabel(card.value);
  const cornerSize = Math.max(8, Math.round(w * (cornerLabel.length >= 4 ? 0.145 : cornerLabel.length >= 3 ? 0.165 : 0.19)));
  const cOffX = ix + Math.max(4, w * 0.065);
  const cOffY = iy + Math.max(4, h * 0.055);
  const cornerInk =
    ['wild_reverse4', 'wild6', 'wild8', 'wild10', 'wild15', 'wild25', 'wild_roulette', 'wild_gali'].includes(card.value)
      ? '#FFD067'
      : pal.ink;

  ctx.save();
  ctx.fillStyle = cornerInk;
  ctx.font = `800 ${cornerSize}px "Baloo 2", "Trebuchet MS", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(cornerLabel, cOffX, cOffY);

  // Corner mini swap/pass cue on 7 and 0 so fanned hand cards show their power immediately
  const isCorner07 = enable07Rules && (card.value === '7' || card.value === '0') && w >= 44;
  if (isCorner07) {
    const miniCx = cOffX + cornerSize * 0.34;
    const miniCy = cOffY + cornerSize * 1.18;
    const miniSize = Math.max(4.5, cornerSize * 0.42);
    if (card.value === '7') {
      drawSevenSwapIcon(ctx, miniCx, miniCy, miniSize, cornerInk);
    } else {
      drawZeroPassIcon(ctx, miniCx, miniCy, miniSize, cornerInk);
    }
  }

  if (card.color !== 'wild' && w >= 46) {
    drawColorShapeGlyph(ctx, card.color, ix + iw - cornerSize * 0.55, cOffY + cornerSize * 0.45, cornerSize * 0.34, cornerInk);
  }

  ctx.translate(w, h);
  ctx.rotate(Math.PI);
  ctx.fillStyle = cornerInk;
  ctx.fillText(cornerLabel, cOffX, cOffY);
  if (isCorner07) {
    const miniCx = cOffX + cornerSize * 0.34;
    const miniCy = cOffY + cornerSize * 1.18;
    const miniSize = Math.max(4.5, cornerSize * 0.42);
    if (card.value === '7') {
      drawSevenSwapIcon(ctx, miniCx, miniCy, miniSize, cornerInk);
    } else {
      drawZeroPassIcon(ctx, miniCx, miniCy, miniSize, cornerInk);
    }
  }
  ctx.restore();

  return off;
}

function renderCardBackSprite(w, h, dpr) {
  const pw = Math.max(8, Math.round(w * dpr));
  const ph = Math.max(12, Math.round(h * dpr));
  const off = document.createElement('canvas');
  off.width = pw;
  off.height = ph;
  const ctx = off.getContext('2d');
  ctx.scale(dpr, dpr);

  const radius = Math.max(5, Math.min(14, w * 0.13));
  const pad = Math.max(2.5, w * 0.075);

  drawRoundedRect(ctx, 0.5, 0.5, w - 1, h - 1, radius);
  ctx.fillStyle = '#FFF6E3';
  ctx.fill();
  ctx.lineWidth = Math.max(1.4, w * 0.025);
  ctx.strokeStyle = '#3D2412';
  ctx.stroke();

  const ix = pad;
  const iy = pad;
  const iw = w - pad * 2;
  const ih = h - pad * 2;
  drawRoundedRect(ctx, ix, iy, iw, ih, Math.max(3, radius - pad * 0.6));
  const grad = ctx.createLinearGradient(ix, iy, ix, iy + ih);
  grad.addColorStop(0, '#4C2E1B');
  grad.addColorStop(1, '#2D1A0E');
  ctx.fillStyle = grad;
  ctx.fill();

  if (iw > 24) {
    drawRoundedRect(ctx, ix + 2.5, iy + 2.5, iw - 5, ih - 5, Math.max(2, radius - pad));
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(245, 184, 61, 0.55)';
    ctx.stroke();

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(-0.34);
    ctx.beginPath();
    ctx.ellipse(0, 0, iw * 0.4, ih * 0.32, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#B83328';
    ctx.fill();
    ctx.lineWidth = Math.max(1.4, w * 0.025);
    ctx.strokeStyle = '#F5B83D';
    ctx.stroke();

    const logoFont = Math.max(8, Math.round(w * 0.25));
    ctx.font = `800 ${logoFont}px "Baloo 2", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#2B1A0F';
    ctx.fillText('UNO', 1, 1.5);
    ctx.fillStyle = '#FFD067';
    ctx.fillText('UNO', 0, 0);
    ctx.restore();
  }

  return off;
}

function getCachedSprite(key, builder) {
  if (spriteCache.has(key)) return spriteCache.get(key);
  if (spriteCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = spriteCache.keys().next().value;
    spriteCache.delete(oldest);
  }
  const sprite = builder();
  spriteCache.set(key, sprite);
  return sprite;
}

export function drawUnoCardFace(
  ctx,
  card,
  x,
  y,
  w,
  h,
  { playable = true, isViewerTurn = false, selected = false, dimmed = false, enable07Rules = false, dpr = 1 } = {}
) {
  const key = `f_${card.color}_${card.value}_${enable07Rules ? 1 : 0}_${Math.round(w)}_${Math.round(h)}_${dpr}`;
  const sprite = getCachedSprite(key, () => renderCardSprite(card, w, h, dpr, { enable07Rules }));
  const r = Math.max(6, Math.min(14, w * 0.13));

  ctx.save();
  ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
  drawRoundedRect(ctx, x + 2, y + 4, w, h, r);
  ctx.fill();

  ctx.drawImage(sprite, x, y, w, h);

  // Clearly sink unplayable cards into shadow while keeping corner symbols legible; brighten playable cards
  const unplayableOnTurn = isViewerTurn && !playable;
  const shouldDim = dimmed || unplayableOnTurn;
  if (unplayableOnTurn) {
    drawRoundedRect(ctx, x, y, w, h, r);
    ctx.fillStyle = 'rgba(10, 8, 7, 0.62)';
    ctx.fill();
    ctx.lineWidth = Math.max(1.2, w * 0.02);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.stroke();
  } else if (dimmed) {
    drawRoundedRect(ctx, x, y, w, h, r);
    ctx.fillStyle = 'rgba(14, 10, 8, 0.26)';
    ctx.fill();
  }

  if ((selected && !shouldDim) || (isViewerTurn && playable)) {
    ctx.save();
    ctx.shadowColor = selected ? 'rgba(255, 214, 96, 0.72)' : 'rgba(255, 214, 96, 0.48)';
    ctx.shadowBlur = selected ? 14 : 9;
    drawRoundedRect(ctx, x - 1, y - 1, w + 2, h + 2, Math.max(7, Math.min(15, w * 0.14)));
    ctx.lineWidth = selected ? 3.4 : 2.6;
    ctx.strokeStyle = selected ? '#FFE68A' : 'rgba(255, 226, 132, 0.94)';
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

export function drawUnoCardBack(ctx, x, y, w, h, { dpr = 1, shadow = true } = {}) {
  const key = `b_${Math.round(w)}_${Math.round(h)}_${dpr}`;
  const sprite = getCachedSprite(key, () => renderCardBackSprite(w, h, dpr));

  ctx.save();
  if (shadow) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    drawRoundedRect(ctx, x + 2, y + 3.5, w, h, Math.max(5, Math.min(14, w * 0.13)));
    ctx.fill();
  }
  ctx.drawImage(sprite, x, y, w, h);
  ctx.restore();
}

export function getActiveColorDisplay(color) {
  if (!color || !UNO_CARD_PALETTE[color]) {
    return { label: 'Menunggu Warna', fill: '#6E492B', ink: '#FFF9EC', color: 'wild' };
  }
  const pal = UNO_CARD_PALETTE[color];
  return {
    label: UNO_COLOR_LABELS[color] || pal.name,
    fill: pal.fill,
    ink: pal.ink,
    color
  };
}
