// 10 geometric symbols x 10 heritage ink colors = 100 unique pairs (200 cards)
export const CARD_COLORS = [
  '#1F7A4C', // 0: Hijau Hutan (Wajik maskot)
  '#C83E37', // 1: Merah Bata (Matahari di meja)
  '#7A3E9D', // 2: Ungu Royal (Mahkota di meja)
  '#2563A6', // 3: Biru Laut
  '#D96B27', // 4: Oranye Hangat
  '#B8326A', // 5: Magenta Tua
  '#137A7F', // 6: Toska Gelap
  '#7C4A2D', // 7: Cokelat Kopi
  '#B5841B', // 8: Emas Oker
  '#334155'  // 9: Abu Slate
];

export const COLOR_LABELS = [
  'Hijau Hutan',
  'Merah Bata',
  'Ungu Royal',
  'Biru Laut',
  'Oranye Hangat',
  'Magenta Tua',
  'Toska Gelap',
  'Cokelat Kopi',
  'Emas Oker',
  'Abu Slate'
];

export const CARD_SYMBOLS = [
  'diamond',   // 0: Wajik berlubang
  'sun',       // 1: Matahari
  'crown',     // 2: Mahkota
  'star',      // 3: Bintang 4 sudut
  'moon',      // 4: Bulan sabit
  'heart',     // 5: Hati
  'leaf',      // 6: Daun
  'shield',    // 7: Perisai
  'hourglass', // 8: Jam pasir
  'bolt'       // 9: Petir
];

export const SYMBOL_LABELS = {
  diamond: 'Wajik',
  sun: 'Matahari',
  crown: 'Mahkota',
  star: 'Bintang',
  moon: 'Bulan Sabit',
  heart: 'Hati',
  leaf: 'Daun',
  shield: 'Perisai',
  hourglass: 'Jam Pasir',
  bolt: 'Petir'
};

export const SUIT_PALETTES = CARD_COLORS.map((hex, idx) => ({
  code: String(idx + 1),
  label: COLOR_LABELS[idx],
  ink: hex,
  band: hex,
  tint: '#FAF5E8'
}));

export const EMBLEM_NAMES = CARD_SYMBOLS.map((key) => SYMBOL_LABELS[key]);

function traceRoundedRect(ctx, x, y, w, h, r) {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    return;
  }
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

/**
 * Mengubah pairId (1..100) menjadi kombinasi unik ID + simbol + warna.
 * Rumus geser diagonal memastikan 100 pasang 100% unik sekaligus
 * tetap warna-warni meski hanya main 12 atau 16 kartu.
 */
export function getCardSpec(pairId) {
  const safePair = Math.max(1, Math.floor(Number(pairId) || 1));
  const index = (safePair - 1) % 100;
  const emblemIndex = index % 10;
  const suitIndex = (index + Math.floor(index / 10)) % 10;
  return {
    pairId: index + 1,
    index,
    emblemIndex,
    suitIndex,
    label: String(index + 1).padStart(2, '0'),
    symbol: CARD_SYMBOLS[emblemIndex],
    color: CARD_COLORS[suitIndex]
  };
}

export function getSymbolMeta(symbolId) {
  const safeId = Math.max(0, Math.floor(Number(symbolId) || 0)) % 100;
  const spec = getCardSpec(safeId + 1);
  return {
    id: safeId,
    pairId: spec.pairId,
    number: spec.pairId,
    label: spec.label,
    emblemIndex: spec.emblemIndex,
    suitIndex: spec.suitIndex,
    symbol: spec.symbol,
    color: spec.color,
    name: `${SYMBOL_LABELS[spec.symbol]} (${COLOR_LABELS[spec.suitIndex]})`,
    ink: spec.color,
    band: spec.color,
    tint: '#FAF5E8',
    suitCode: String(spec.suitIndex + 1)
  };
}

export function getSymbolName(symbolId) {
  return getSymbolMeta(symbolId).name;
}

export function drawGeometricSymbol(ctx, symbol, r, color) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, r * 0.16);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (symbol) {
    case 'diamond':
      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.lineTo(r * 0.78, 0);
      ctx.lineTo(0, r);
      ctx.lineTo(-r * 0.78, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#FAF5E8';
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.45);
      ctx.lineTo(r * 0.35, 0);
      ctx.lineTo(0, r * 0.45);
      ctx.lineTo(-r * 0.35, 0);
      ctx.closePath();
      ctx.fill();
      break;

    case 'sun':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.46, 0, Math.PI * 2);
      ctx.fill();
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62);
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        ctx.stroke();
      }
      break;

    case 'crown':
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, r * 0.55);
      ctx.lineTo(-r * 0.9, -r * 0.45);
      ctx.lineTo(-r * 0.35, r * 0.05);
      ctx.lineTo(0, -r * 0.65);
      ctx.lineTo(r * 0.35, r * 0.05);
      ctx.lineTo(r * 0.9, -r * 0.45);
      ctx.lineTo(r * 0.85, r * 0.55);
      ctx.closePath();
      ctx.fill();
      break;

    case 'star':
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4 - Math.PI / 2;
        const rad = k % 2 === 0 ? r : r * 0.32;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      break;

    case 'moon':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.85, 0.35 * Math.PI, 1.65 * Math.PI, false);
      ctx.arc(r * 0.35, 0, r * 0.68, 1.48 * Math.PI, 0.52 * Math.PI, true);
      ctx.closePath();
      ctx.fill();
      break;

    case 'heart':
      ctx.beginPath();
      ctx.moveTo(0, r * 0.85);
      ctx.bezierCurveTo(-r * 1.1, r * 0.15, -r * 0.95, -r * 0.9, 0, -r * 0.3);
      ctx.bezierCurveTo(r * 0.95, -r * 0.9, r * 1.1, r * 0.15, 0, r * 0.85);
      ctx.fill();
      break;

    case 'leaf':
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95);
      ctx.quadraticCurveTo(r * 0.95, -r * 0.2, 0, r * 0.85);
      ctx.quadraticCurveTo(-r * 0.95, -r * 0.2, 0, -r * 0.95);
      ctx.fill();
      ctx.strokeStyle = '#FAF5E8';
      ctx.lineWidth = Math.max(1.5, r * 0.1);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.55);
      ctx.lineTo(0, r * 0.75);
      ctx.stroke();
      break;

    case 'shield':
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.9);
      ctx.lineTo(r * 0.78, -r * 0.55);
      ctx.lineTo(r * 0.7, r * 0.15);
      ctx.quadraticCurveTo(r * 0.45, r * 0.7, 0, r * 0.95);
      ctx.quadraticCurveTo(-r * 0.45, r * 0.7, -r * 0.7, r * 0.15);
      ctx.lineTo(-r * 0.78, -r * 0.55);
      ctx.closePath();
      ctx.fill();
      break;

    case 'hourglass':
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, -r * 0.82);
      ctx.lineTo(r * 0.72, -r * 0.82);
      ctx.lineTo(0, 0);
      ctx.lineTo(r * 0.72, r * 0.82);
      ctx.lineTo(-r * 0.72, r * 0.82);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      break;

    case 'bolt':
      ctx.beginPath();
      ctx.moveTo(r * 0.15, -r * 0.95);
      ctx.lineTo(-r * 0.65, r * 0.08);
      ctx.lineTo(-r * 0.05, r * 0.08);
      ctx.lineTo(-r * 0.25, r * 0.95);
      ctx.lineTo(r * 0.65, -r * 0.12);
      ctx.lineTo(r * 0.05, -r * 0.12);
      ctx.closePath();
      ctx.fill();
      break;
  }

  ctx.restore();
}

export function drawSymbol(ctx, symbolId, cx, cy, size) {
  const meta = getSymbolMeta(symbolId);
  ctx.save();
  ctx.translate(cx, cy);
  drawGeometricSymbol(ctx, meta.symbol, Math.max(6, size * 0.42), meta.color);
  ctx.restore();
}

export function drawCardFront(ctx, x, y, w, h, pairId, options = {}) {
  const { label, symbol, color } = getCardSpec(pairId);
  const { isMatched = false, borderColor = null, fillColor = null } = options;
  const radius = Math.min(w, h) * 0.1;
  const pad = Math.min(w, h) * 0.08;

  ctx.save();
  if (isMatched) ctx.globalAlpha = 0.72;

  // Dasar kartu krem hangat
  traceRoundedRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = fillColor || '#FAF5E8';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, w * 0.022);
  ctx.strokeStyle = borderColor || (isMatched ? '#E6B44C' : '#D8CCB2');
  ctx.stroke();

  // Bingkai dalam tipis mengikuti warna kartu
  traceRoundedRect(ctx, x + pad, y + pad, w - pad * 2, h - pad * 2, radius * 0.6);
  ctx.lineWidth = Math.max(1, w * 0.015);
  ctx.strokeStyle = `${color}55`;
  ctx.stroke();

  // Nomor ID di pojok kiri atas
  const fontSize = Math.max(9, Math.floor(Math.min(w, h) * 0.15));
  ctx.fillStyle = color;
  ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(label, x + pad * 1.45, y + pad * 1.3);

  // Nomor ID di pojok kanan bawah (diputar 180 derajat ala kartu remi)
  if (w >= 46) {
    ctx.save();
    ctx.translate(x + w - pad * 1.45, y + h - pad * 1.3);
    ctx.rotate(Math.PI);
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }

  // Simbol utama di tengah kartu
  ctx.translate(x + w / 2, y + h / 2);
  drawGeometricSymbol(ctx, symbol, Math.min(w, h) * 0.24, color);
  ctx.restore();
}

export function drawCardBack(ctx, x, y, w, h, options = {}) {
  const { isHovered = false } = options;
  const radius = Math.min(w, h) * 0.1;
  const pad = Math.min(w, h) * 0.1;

  ctx.save();

  // Dasar hijau felt tua + bingkai luar krem
  traceRoundedRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = isHovered ? '#235A46' : '#1D4B3A';
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, w * 0.025);
  ctx.strokeStyle = isHovered ? '#FFD067' : '#FAF5E8';
  ctx.stroke();

  // Bingkai dalam garis emas
  traceRoundedRect(ctx, x + pad, y + pad, w - pad * 2, h - pad * 2, radius * 0.55);
  ctx.lineWidth = Math.max(1, w * 0.018);
  ctx.strokeStyle = '#E6B44C';
  ctx.stroke();

  // Emblem bintang 4 sudut warna emas di tengah (senada dengan hoodie maskot)
  ctx.translate(x + w / 2, y + h / 2);
  drawGeometricSymbol(ctx, 'star', Math.min(w, h) * 0.21, '#E6B44C');
  ctx.restore();
}
