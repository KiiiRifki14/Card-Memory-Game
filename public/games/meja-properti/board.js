export const SEAT_COLORS = ['#c14d38', '#2b75a0', '#c29625', '#6d5291', '#2e805d', '#a85d81'];

const names = [
  'START', 'Gang Kenanga', 'Dana Warga', 'Gang Melati', 'Pajak Penghasilan',
  'Stasiun Barat', 'Jalan Cemara', 'Kesempatan', 'Jalan Pinus', 'Jalan Akasia',
  'Penjara / Berkunjung', 'Taman Nusa', 'Perusahaan Listrik', 'Taman Ria', 'Taman Puspa',
  'Stasiun Utara', 'Pasar Sore', 'Dana Warga', 'Pasar Pagi', 'Pasar Raya',
  'Parkir Bebas', 'Bukit Surya', 'Kesempatan', 'Bukit Angin', 'Bukit Bintang',
  'Stasiun Timur', 'Teluk Mutiara', 'Teluk Karang', 'Perusahaan Air', 'Teluk Emas',
  'Masuk Penjara', 'Kawasan Rimba', 'Kawasan Danau', 'Dana Warga', 'Kawasan Puncak',
  'Stasiun Selatan', 'Kesempatan', 'Boulevard Safir', 'Pajak Kemewahan', 'Boulevard Mahkota'
];

const prices = [
  0, 60, 0, 60, 0, 200, 100, 0, 100, 120,
  0, 140, 150, 140, 160, 200, 180, 0, 180, 200,
  0, 220, 0, 220, 240, 200, 260, 260, 150, 280,
  0, 300, 300, 0, 320, 200, 0, 350, 0, 400
];

const groups = [[1, 3], [6, 8, 9], [11, 13, 14], [16, 18, 19], [21, 23, 24], [26, 27, 29], [31, 32, 34], [37, 39]];
const colors = ['#815531', '#5497AE', '#B65880', '#C9752C', '#BF3F34', '#C6A120', '#2E7752', '#334E84'];

function detectKind(id, group) {
  if (id === 0) return 'start';
  if (id === 10) return 'jail';
  if (id === 20) return 'parking';
  if (id === 30) return 'go_jail';
  if ([5, 15, 25, 35].includes(id)) return 'station';
  if (id === 12 || id === 28) return 'utility';
  if (id === 4 || id === 38) return 'tax';
  if ([7, 22, 36].includes(id)) return 'chance';
  if ([2, 17, 33].includes(id)) return 'chest';
  return group >= 0 ? 'property' : 'special';
}

export const BOARD = names.map((name, id) => {
  const group = groups.findIndex((g) => g.includes(id));
  return {
    id,
    name,
    price: prices[id],
    group,
    kind: detectKind(id, group),
    color: colors[group] || '#6b624f',
    buildCost: id < 10 ? 50 : id < 20 ? 100 : id < 30 ? 150 : 200
  };
});

export function tileRect(id, size = 880) {
  const u = size / 11;
  if (id <= 10) return { x: (10 - id) * u, y: 10 * u, w: u, h: u };
  if (id <= 20) return { x: 0, y: (20 - id) * u, w: u, h: u };
  if (id <= 30) return { x: (id - 20) * u, y: 0, w: u, h: u };
  return { x: 10 * u, y: (id - 30) * u, w: u, h: u };
}

export function tileAt(x, y, size = 880) {
  return BOARD.find((t) => {
    const r = tileRect(t.id, size);
    return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  })?.id ?? null;
}

export function money(value) {
  return new Intl.NumberFormat('id-ID').format(value ?? 0);
}

const chanceEffects = [
  'Maju ke START. Terima gaji lintasan.',
  'Maju ke Boulevard Mahkota.',
  'Maju ke Bukit Bintang.',
  'Maju ke Taman Nusa.',
  'Maju ke stasiun terdekat. Sewa dua kali lipat.',
  'Maju ke stasiun terdekat. Sewa dua kali lipat.',
  'Maju ke utilitas terdekat. Lempar dadu sewa baru dengan pengali 10.',
  'Terima 50 dari bank.',
  'Simpan kartu bebas penjara.',
  'Mundur tiga petak.',
  'Masuk penjara tanpa melewati START.',
  'Bayar perbaikan: 25 setiap rumah dan 100 setiap hotel.',
  'Bayar denda 15.',
  'Maju ke Stasiun Barat.',
  'Bayar 50 kepada setiap pemain lain yang masih aktif.',
  'Terima 150 dari bank.'
];

const communityEffects = [
  'Maju ke START. Terima gaji lintasan.',
  'Terima 200 dari bank.',
  'Bayar 50 kepada bank.',
  'Terima 50 dari bank.',
  'Simpan kartu bebas penjara.',
  'Masuk penjara tanpa melewati START.',
  'Terima 100 dari bank.',
  'Terima 20 dari bank.',
  'Terima 10 dari setiap pemain lain yang masih aktif.',
  'Terima 100 dari bank.',
  'Bayar 100 kepada bank.',
  'Bayar 50 kepada bank.',
  'Terima 25 dari bank.',
  'Bayar perbaikan: 40 setiap rumah dan 115 setiap hotel.',
  'Terima 10 dari bank.',
  'Terima 100 dari bank.'
];

export function cardDescription(id) {
  if (!/^[KD]\d{2}$/.test(id)) return id;
  const effects = id[0] === 'K' ? chanceEffects : communityEffects;
  return `${id[0] === 'K' ? 'Kesempatan' : 'Dana Warga'} ${id}: ${effects[Number(id.slice(1)) - 1] || 'Kartu tidak dikenal.'}`;
}

export function tradeTitleDescription(id, mortgages = {}) {
  const tile = BOARD[id];
  if (!tile) return String(id);
  const choice = mortgages[id];
  if (!choice) return tile.name;
  const redeem = String(choice).toUpperCase() === 'REDEEM';
  const principal = tile.price / 2;
  const fee = Math.ceil(principal / 10) + (redeem ? principal : 0);
  return `${tile.name} (gadai: ${redeem ? 'tebus' : 'pertahankan'}, penerima bayar ${money(fee)})`;
}

function roundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function hexAlpha(hex, alpha) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function wrapText(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    const trimmed = lines.slice(0, maxLines);
    let last = trimmed[maxLines - 1];
    while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.slice(0, -1);
    }
    trimmed[maxLines - 1] = `${last}…`;
    return trimmed;
  }
  return lines;
}

function drawHouseIcon(ctx, cx, cy, size) {
  const hw = size * 0.52;
  const roofH = size * 0.44;
  const bodyH = size * 0.48;
  ctx.save();
  ctx.fillStyle = '#33B254';
  ctx.strokeStyle = '#123A1C';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(cx, cy - roofH);
  ctx.lineTo(cx + hw, cy - 0.5);
  ctx.lineTo(cx + hw * 0.78, cy - 0.5);
  ctx.lineTo(cx + hw * 0.78, cy + bodyH);
  ctx.lineTo(cx - hw * 0.78, cy + bodyH);
  ctx.lineTo(cx - hw * 0.78, cy - 0.5);
  ctx.lineTo(cx - hw, cy - 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawHotelIcon(ctx, cx, cy, size) {
  const hw = size * 0.82;
  const h = size * 0.48;
  ctx.save();
  ctx.fillStyle = '#DC3829';
  ctx.strokeStyle = '#6A120A';
  ctx.lineWidth = 1.4;
  roundRect(ctx, cx - hw, cy - h, hw * 2, h * 2, 2.5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#FFEAB6';
  ctx.fillRect(cx - hw * 0.62, cy - h * 0.42, hw * 0.34, h * 0.46);
  ctx.fillRect(cx - hw * 0.14, cy - h * 0.42, hw * 0.34, h * 0.46);
  ctx.fillRect(cx + hw * 0.32, cy - h * 0.42, hw * 0.34, h * 0.46);
  ctx.restore();
}

function drawTileIcon(ctx, tile, cx, cy) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (tile.kind === 'station') {
    ctx.fillStyle = '#2B1A0F';
    roundRect(ctx, cx - 10, cy - 8, 20, 13, 3.5);
    ctx.fill();
    ctx.fillStyle = '#F5B83D';
    ctx.fillRect(cx - 7, cy - 5, 6, 4);
    ctx.fillRect(cx + 1, cy - 5, 6, 4);
    ctx.fillStyle = '#2B1A0F';
    ctx.beginPath();
    ctx.arc(cx - 5.5, cy + 7.5, 2.4, 0, Math.PI * 2);
    ctx.arc(cx + 5.5, cy + 7.5, 2.4, 0, Math.PI * 2);
    ctx.fill();
  } else if (tile.kind === 'utility') {
    if (tile.id === 12) {
      ctx.fillStyle = '#F5B83D';
      ctx.strokeStyle = '#6E492B';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(cx + 2, cy - 10);
      ctx.lineTo(cx - 7, cy + 1);
      ctx.lineTo(cx, cy + 1);
      ctx.lineTo(cx - 2, cy + 10);
      ctx.lineTo(cx + 7, cy - 1);
      ctx.lineTo(cx, cy - 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = '#389AC2';
      ctx.strokeStyle = '#184A5E';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 10);
      ctx.quadraticCurveTo(cx + 9, cy + 1, cx, cy + 9);
      ctx.quadraticCurveTo(cx - 9, cy + 1, cx, cy - 10);
      ctx.fill();
      ctx.stroke();
    }
  } else if (tile.kind === 'chance') {
    ctx.fillStyle = '#C95E20';
    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#F5B83D';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#FFFDF8';
    ctx.font = '800 15px "Baloo 2", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', cx, cy + 1);
  } else if (tile.kind === 'chest') {
    ctx.fillStyle = '#1F6844';
    roundRect(ctx, cx - 11, cy - 8, 22, 15, 3.5);
    ctx.fill();
    ctx.strokeStyle = '#F5B83D';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - 11, cy - 1);
    ctx.lineTo(cx + 11, cy - 1);
    ctx.stroke();
    ctx.fillStyle = '#F5B83D';
    ctx.fillRect(cx - 2.5, cy - 3.5, 5, 5.5);
  } else if (tile.kind === 'tax') {
    ctx.fillStyle = '#8A5A30';
    ctx.beginPath();
    ctx.arc(cx, cy, 10.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#F5B83D';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.fillStyle = '#FFE39C';
    ctx.font = '800 10.5px Nunito, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Rp', cx, cy + 0.5);
  }
  ctx.restore();
}

export function drawDie(ctx, x, y, size, value) {
  ctx.save();
  ctx.fillStyle = 'rgba(14, 7, 3, 0.36)';
  roundRect(ctx, x + 2, y + 3.5, size, size, Math.max(6, size * 0.2));
  ctx.fill();

  const grad = ctx.createLinearGradient(x, y, x, y + size);
  grad.addColorStop(0, '#FFFDF9');
  grad.addColorStop(1, '#EFE2C8');
  ctx.fillStyle = grad;
  ctx.strokeStyle = '#8A5A30';
  ctx.lineWidth = Math.max(1.4, size * 0.045);
  roundRect(ctx, x, y, size, size, Math.max(6, size * 0.2));
  ctx.fill();
  ctx.stroke();

  const d = size * 0.24;
  const cx = x + size / 2;
  const cy = y + size / 2;
  const pipMap = {
    1: [[0, 0]],
    2: [[-1, -1], [1, 1]],
    3: [[-1, -1], [0, 0], [1, 1]],
    4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
    5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
    6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]]
  };
  const pips = pipMap[value] || [];
  ctx.fillStyle = value === 1 ? '#B83424' : '#2B1A0F';
  for (const [ox, oy] of pips) {
    ctx.beginPath();
    ctx.arc(cx + ox * d, cy + oy * d, Math.max(2, size * 0.088), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawMiniDicePair(canvas, d1 = 1, d2 = 6) {
  const ctx = canvas?.getContext?.('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const size = Math.min(h - 6, Math.floor((w - 10) / 2));
  const y = Math.floor((h - size) / 2) - 1;
  const gap = 4;
  const totalW = size * 2 + gap;
  const sx = Math.floor((w - totalW) / 2);
  drawDie(ctx, sx, y, size, d1);
  drawDie(ctx, sx + size + gap, y, size, d2);
}

function drawDeckStack(ctx, x, y, w, h, angle, bg, border, title, symbol) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Stacked cards depth underneath
  for (let layer = 2; layer >= 1; layer -= 1) {
    ctx.fillStyle = layer === 2 ? 'rgba(12, 6, 2, 0.34)' : '#D9C6A3';
    roundRect(ctx, -w / 2 + layer * 4, -h / 2 + layer * 4, w, h, 10);
    ctx.fill();
  }

  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 2.4;
  roundRect(ctx, -w / 2, -h / 2, w, h, 10);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255, 250, 240, 0.45)';
  ctx.lineWidth = 1.2;
  roundRect(ctx, -w / 2 + 6, -h / 2 + 6, w - 12, h - 12, 6);
  ctx.stroke();

  ctx.fillStyle = '#FFFDF8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 26px "Baloo 2", sans-serif';
  ctx.fillText(symbol, 0, -10);
  ctx.font = '800 10.5px Nunito, sans-serif';
  ctx.fillText(title, 0, 16);
  ctx.restore();
}

export class PropertyBoard {
  constructor(canvas, onSelect) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.state = null;
    this.previous = null;
    this.frame = 0;
    this.selectedId = null;
    this.hoveredId = null;
    this.anims = new Map();
    this.ripples = [];
    this.diceAnimStart = 0;
    this.lastDiceSig = '';
    this.callout = null;

    this.click = (e) => {
      const r = canvas.getBoundingClientRect();
      const id = tileAt(((e.clientX - r.left) * 880) / r.width, ((e.clientY - r.top) * 880) / r.height);
      if (id !== null) {
        this.selectedId = this.selectedId === id ? null : id;
        onSelect(this.selectedId);
        this.draw();
      } else if (this.selectedId !== null) {
        this.selectedId = null;
        onSelect(null);
        this.draw();
      }
    };
    this.move = (e) => {
      const r = canvas.getBoundingClientRect();
      const id = tileAt(((e.clientX - r.left) * 880) / r.width, ((e.clientY - r.top) * 880) / r.height);
      if (id !== this.hoveredId) {
        this.hoveredId = id;
        this.canvas.style.cursor = id !== null ? 'pointer' : 'default';
        this.draw();
      }
    };
    this.leave = () => {
      if (this.hoveredId !== null) {
        this.hoveredId = null;
        this.draw();
      }
    };
    canvas.addEventListener('click', this.click);
    canvas.addEventListener('mousemove', this.move);
    canvas.addEventListener('mouseleave', this.leave);
  }

  setSelected(id) {
    this.selectedId = id;
    this.draw();
  }

  update(state) {
    if (this.state?.matchId === state?.matchId && this.state?.revision === state?.revision) return;
    const now = performance.now();
    const prevMap = new Map((this.state?.players || []).map((p) => [p.seat, p]));

    const diceSig = state?.dice ? `${state.turnId}:${state.dice.join(',')}` : '';
    if (this.state && diceSig && diceSig !== this.lastDiceSig) {
      this.diceAnimStart = now;
    }
    if (diceSig) this.lastDiceSig = diceSig;

    for (const p of state?.players || []) {
      const old = prevMap.get(p.seat);
      if (old && old.position !== p.position) {
        const directJail = !old.jailed && p.jailed && p.position === 10;
        const steps = directJail ? 1 : (p.position - old.position + 40) % 40;
        const duration = directJail ? 900 : Math.min(2400, Math.max(700, steps * 250));
        this.anims.set(p.seat, {
          from: old.position,
          to: p.position,
          directJail,
          steps,
          start: now,
          duration
        });
        const tileName = BOARD[p.position]?.name || '';
        this.callout = {
          text: directJail ? `P${p.seat + 1} masuk Penjara!` : `P${p.seat + 1} → ${tileName}`,
          color: SEAT_COLORS[p.seat],
          until: now + 2600
        };
      }
    }

    this.previous = this.state;
    this.state = state;
    cancelAnimationFrame(this.frame);
    this.draw();
  }

  draw() {
    const c = this.ctx;
    const s = this.state;
    if (!c) return;
    const now = performance.now();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = 880 * dpr;
    this.canvas.height = 880 * dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Rich outer wood rail
    c.fillStyle = '#4A2C18';
    c.fillRect(0, 0, 880, 880);

    // Felt arena inside 80..800
    c.fillStyle = '#1B4731';
    c.fillRect(80, 80, 720, 720);

    const feltGrad = c.createRadialGradient(440, 440, 50, 440, 440, 450);
    feltGrad.addColorStop(0, 'rgba(58, 134, 96, 0.45)');
    feltGrad.addColorStop(0.65, 'rgba(28, 74, 51, 0.25)');
    feltGrad.addColorStop(1, 'rgba(13, 36, 24, 0.55)');
    c.fillStyle = feltGrad;
    c.fillRect(80, 80, 720, 720);

    // Subtle tabletop watermark emblem
    c.save();
    c.translate(440, 440);
    c.strokeStyle = 'rgba(245, 184, 61, 0.14)';
    c.lineWidth = 2;
    c.beginPath();
    c.arc(0, 0, 245, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.arc(0, 0, 232, 0, Math.PI * 2);
    c.stroke();
    for (let a = 0; a < 8; a += 1) {
      c.rotate(Math.PI / 4);
      c.beginPath();
      c.moveTo(0, -232);
      c.lineTo(0, -210);
      c.stroke();
    }
    c.restore();

    // Inner brass frame + corner flourishes
    c.strokeStyle = '#C68A14';
    c.lineWidth = 3;
    c.strokeRect(86, 86, 708, 708);
    c.strokeStyle = 'rgba(251, 241, 222, 0.24)';
    c.lineWidth = 1.2;
    c.strokeRect(94, 94, 692, 692);

    // Card decks in center corners
    drawDeckStack(c, 210, 212, 136, 90, -0.32, '#B9540E', '#F5B83D', 'KESEMPATAN', '?');
    drawDeckStack(c, 670, 668, 136, 90, -0.32, '#1A5D3E', '#E2CCA4', 'DANA WARGA', '★');

    // Center Emblem Plaque
    c.save();
    c.fillStyle = 'rgba(20, 10, 4, 0.52)';
    roundRect(c, 255, 294, 370, 134, 18);
    c.fill();
    c.strokeStyle = 'rgba(245, 184, 61, 0.65)';
    c.lineWidth = 2;
    c.stroke();

    c.fillStyle = '#FFD067';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = '800 36px "Baloo 2", Georgia, serif';
    c.fillText('MEJA PROPERTI', 440, 334);

    c.fillStyle = '#FBF1DE';
    c.font = '700 15.5px Nunito, sans-serif';
    c.fillText(
      s ? `Putaran ${s.round} · ${s.players?.filter((p) => p.status !== 'BANKRUPT').length || 0} Pemain Aktif` : 'Tanah, Bangunan & Perundingan',
      440,
      368
    );

    if (s) {
      c.fillStyle = '#DECBB2';
      c.font = '700 14px Nunito, sans-serif';
      const potTxt = s.jackpotEnabled ? `  ·  Dana Parkir: ${money(s.parkingPot)}` : '';
      c.fillText(`Bank: ${s.bankHouses} Rumah · ${s.bankHotels} Hotel${potTxt}`, 440, 398);
    }
    c.restore();

    // Center Dice Coaster + Animated Tumble Dice
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dice = s?.dice;
    let animating = false;
    if (dice && dice.length) {
      const diceElapsed = this.diceAnimStart ? now - this.diceAnimStart : 9999;
      const diceRolling = !reduced && diceElapsed < 720;
      if (diceRolling) animating = true;

      c.save();
      c.fillStyle = 'rgba(14, 7, 3, 0.34)';
      roundRect(c, 344, 448, 192, 92, 16);
      c.fill();
      c.strokeStyle = diceRolling ? 'rgba(245, 184, 61, 0.72)' : 'rgba(226, 204, 164, 0.25)';
      c.lineWidth = diceRolling ? 2.2 : 1.5;
      c.stroke();
      c.restore();

      const dieSize = 58;
      const gap = 20;
      const totalW = dice.length * dieSize + (dice.length - 1) * gap;
      const startX = 440 - totalW / 2;
      dice.forEach((n, i) => {
        const dx = startX + i * (dieSize + gap);
        const dy = 465;
        if (diceRolling) {
          const p = diceElapsed / 720;
          const phase = Math.floor(diceElapsed / 75);
          const face = ((n + phase + i * 2) % 6) + 1;
          const bounce = Math.abs(Math.sin(p * Math.PI * 3)) * 12 * (1 - p);
          const tilt = Math.sin(diceElapsed / 45 + i) * 0.22 * (1 - p);
          c.save();
          c.translate(dx + dieSize / 2, dy + dieSize / 2 - bounce);
          c.rotate(tilt);
          drawDie(c, -dieSize / 2, -dieSize / 2, dieSize, face);
          c.restore();
        } else {
          drawDie(c, dx, dy, dieSize, n);
        }
      });
    }

    if (s?.rentDice && s.rentDice.length) {
      c.fillStyle = '#FFE8B0';
      c.textAlign = 'center';
      c.font = '800 14.5px Nunito, sans-serif';
      c.fillText(`Dadu sewa utilitas: ${s.rentDice.join(' + ')}`, 440, 562);
    } else if (this.callout && now < this.callout.until) {
      animating = true;
      const fade = Math.min(1, (this.callout.until - now) / 450);
      c.save();
      c.globalAlpha = fade;
      c.fillStyle = 'rgba(20, 10, 4, 0.72)';
      roundRect(c, 280, 552, 320, 32, 999);
      c.fill();
      c.strokeStyle = this.callout.color || '#F5B83D';
      c.lineWidth = 1.6;
      c.stroke();
      c.fillStyle = '#FFFDF8';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = '800 13.5px Nunito, sans-serif';
      c.fillText(this.callout.text, 440, 568.5);
      c.restore();
    }

    // 40 Perimeter Tiles
    BOARD.forEach((t) => {
      const r = tileRect(t.id);
      const title = s?.titles?.find((v) => v.tileId === t.id);
      const isCorner = t.id % 10 === 0;
      const mortgaged = Boolean(title?.mortgaged);
      const ownedSeat = title?.ownerSeat;

      // Gradient tile base
      if (mortgaged) {
        c.fillStyle = '#D6C6AA';
      } else {
        const tg = c.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
        tg.addColorStop(0, isCorner ? '#FAF0D9' : '#FFFDF8');
        tg.addColorStop(1, isCorner ? '#EAD5AE' : '#F3E3C4');
        c.fillStyle = tg;
      }
      c.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);

      // Soft owner tint
      if (ownedSeat != null && !mortgaged) {
        c.fillStyle = hexAlpha(SEAT_COLORS[ownedSeat] || '#8A5A30', 0.11);
        c.fillRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);
      }

      if (mortgaged) {
        c.save();
        c.strokeStyle = 'rgba(139, 37, 28, 0.18)';
        c.lineWidth = 1.6;
        c.beginPath();
        c.moveTo(r.x + 6, r.y + r.h - 6);
        c.lineTo(r.x + r.w - 6, r.y + 6);
        c.stroke();
        c.restore();
      }

      // Crisp inner bevel
      c.strokeStyle = '#704523';
      c.lineWidth = 1.1;
      c.strokeRect(r.x + 1, r.y + 1, r.w - 2, r.h - 2);

      if (isCorner) {
        c.save();
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        if (t.kind === 'start') {
          c.fillStyle = '#1F6844';
          roundRect(c, r.x + 10, r.y + 10, r.w - 20, 22, 6);
          c.fill();
          c.fillStyle = '#FFFDF8';
          c.font = '800 13.5px "Baloo 2", sans-serif';
          c.fillText('START', r.x + r.w / 2, r.y + 21.5);
          c.fillStyle = '#5C4532';
          c.font = '800 10px Nunito, sans-serif';
          c.fillText('GAJI 200', r.x + r.w / 2, r.y + 44);
          c.fillStyle = '#C6422C';
          c.font = '800 20px sans-serif';
          c.fillText('←', r.x + r.w / 2, r.y + 63);
        } else if (t.kind === 'jail') {
          c.fillStyle = '#D9822B';
          c.fillRect(r.x + 16, r.y + 10, 48, 32);
          c.strokeStyle = '#3A2415';
          c.lineWidth = 1.5;
          c.strokeRect(r.x + 16, r.y + 10, 48, 32);
          c.strokeStyle = '#2B1A0F';
          c.lineWidth = 2.4;
          for (let bx = 24; bx <= 56; bx += 8) {
            c.beginPath();
            c.moveTo(r.x + bx, r.y + 11);
            c.lineTo(r.x + bx, r.y + 41);
            c.stroke();
          }
          c.fillStyle = '#2B1A0F';
          c.font = '800 10px Nunito, sans-serif';
          c.fillText('PENJARA', r.x + r.w / 2, r.y + 54);
          c.font = '700 8.5px Nunito, sans-serif';
          c.fillText('BERKUNJUNG', r.x + r.w / 2, r.y + 67);
        } else if (t.kind === 'parking') {
          c.fillStyle = '#1F6844';
          c.beginPath();
          c.arc(r.x + r.w / 2, r.y + 27, 15, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = '#F5B83D';
          c.lineWidth = 2;
          c.stroke();
          c.fillStyle = '#FFFAF0';
          c.font = '800 16px "Baloo 2", sans-serif';
          c.fillText('P', r.x + r.w / 2, r.y + 28);
          c.fillStyle = '#2B1A0F';
          c.font = '800 9.5px Nunito, sans-serif';
          c.fillText('PARKIR BEBAS', r.x + r.w / 2, r.y + 57);
        } else if (t.kind === 'go_jail') {
          c.fillStyle = '#B83424';
          c.beginPath();
          c.arc(r.x + r.w / 2, r.y + 26, 15, 0, Math.PI * 2);
          c.fill();
          c.strokeStyle = '#FFD067';
          c.lineWidth = 2;
          c.stroke();
          c.fillStyle = '#FFFAF0';
          c.font = '800 17px sans-serif';
          c.fillText('!', r.x + r.w / 2, r.y + 27);
          c.fillStyle = '#85221B';
          c.font = '800 10px Nunito, sans-serif';
          c.fillText('MASUK', r.x + r.w / 2, r.y + 53);
          c.fillText('PENJARA', r.x + r.w / 2, r.y + 66);
        }
        c.restore();
      } else {
        if (t.kind === 'property') {
          // Vibrant thicker color band
          c.fillStyle = t.color;
          c.fillRect(r.x + 2, r.y + 2, r.w - 4, 20);
          c.fillStyle = 'rgba(255, 255, 255, 0.16)';
          c.fillRect(r.x + 2, r.y + 2, r.w - 4, 5);
          c.fillStyle = 'rgba(43, 26, 15, 0.35)';
          c.fillRect(r.x + 2, r.y + 21, r.w - 4, 1.2);

          if (title?.level === 5) {
            drawHotelIcon(c, r.x + r.w / 2, r.y + 12, 13);
          } else if (title?.level > 0) {
            const count = title.level;
            const spacing = 14.5;
            const firstX = r.x + r.w / 2 - ((count - 1) * spacing) / 2;
            for (let idx = 0; idx < count; idx += 1) {
              drawHouseIcon(c, firstX + idx * spacing, r.y + 12, 11.5);
            }
          }
        } else {
          drawTileIcon(c, t, r.x + r.w / 2, r.y + 16);
        }

        // Tile name
        c.fillStyle = '#2B1A0F';
        c.font = '800 9.6px Nunito, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        const lines = wrapText(c, t.name, r.w - 9, 2);
        const startTextY = t.kind === 'property' ? r.y + 33 : r.y + 39;
        lines.forEach((line, idx) => {
          c.fillText(line, r.x + r.w / 2, startTextY + idx * 11);
        });

        // Bottom price or mortgaged pill
        c.font = '800 10px Nunito, sans-serif';
        if (mortgaged) {
          c.fillStyle = '#A83328';
          c.fillText('GADAI', r.x + r.w / 2, r.y + r.h - 14);
        } else if (t.price) {
          c.fillStyle = '#5C4532';
          c.fillText(money(t.price), r.x + r.w / 2, r.y + r.h - 14);
        }

        // Owner strip + P badge
        if (ownedSeat != null) {
          const seatColor = SEAT_COLORS[ownedSeat] || '#2B1A0F';
          c.fillStyle = seatColor;
          c.fillRect(r.x + 2, r.y + r.h - 6.5, r.w - 4, 4.5);
          roundRect(c, r.x + r.w - 22, r.y + r.h - 21, 19, 13, 4);
          c.fill();
          c.fillStyle = '#FFFFFF';
          c.font = '800 8.5px Nunito, sans-serif';
          c.fillText(`P${ownedSeat + 1}`, r.x + r.w - 12.5, r.y + r.h - 14.2);
        }
      }

      if (t.id === this.selectedId) {
        c.save();
        c.strokeStyle = '#F5B83D';
        c.lineWidth = 4;
        c.strokeRect(r.x + 2.5, r.y + 2.5, r.w - 5, r.h - 5);
        c.restore();
      } else if (t.id === this.hoveredId) {
        c.save();
        c.strokeStyle = 'rgba(245, 184, 61, 0.68)';
        c.lineWidth = 2.5;
        c.strokeRect(r.x + 2, r.y + 2, r.w - 4, r.h - 4);
        c.restore();
      }
    });

    // Smooth Step-by-Step Hopping Player Tokens + Ripples
    const activePlayers = (s?.players || []).filter((p) => p.status !== 'BANKRUPT');
    const tokenCoords = [];

    // Group stationary/target positions for tidy cluster offsets
    const staticCountByTile = new Map();
    for (const p of activePlayers) {
      const a = !reduced ? this.anims.get(p.seat) : null;
      const elapsed = a ? now - a.start : 0;
      const inFlight = a && elapsed < a.duration;
      if (!inFlight && a) {
        this.anims.delete(p.seat);
        this.ripples.push({ tileId: p.position, color: SEAT_COLORS[p.seat], start: now, duration: 680 });
      }
      if (!inFlight) {
        const list = staticCountByTile.get(p.position) || [];
        list.push(p);
        staticCountByTile.set(p.position, list);
      }
    }

    // Draw landing ripples
    this.ripples = this.ripples.filter((rp) => now - rp.start < rp.duration);
    for (const rp of this.ripples) {
      animating = true;
      const u = (now - rp.start) / rp.duration;
      const rr = tileRect(rp.tileId);
      const cx = rr.x + rr.w / 2;
      const cy = rr.y + rr.h * 0.6;
      c.save();
      c.strokeStyle = rp.color || '#F5B83D';
      c.globalAlpha = (1 - u) * 0.85;
      c.lineWidth = 3 * (1 - u * 0.5);
      c.beginPath();
      c.arc(cx, cy, 12 + u * 24, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    for (const p of activePlayers) {
      const a = !reduced ? this.anims.get(p.seat) : null;
      const elapsed = a ? now - a.start : 0;
      if (a && elapsed < a.duration) {
        animating = true;
        const u = elapsed / a.duration;
        if (a.directJail) {
          const eased = 1 - Math.pow(1 - u, 3);
          const r1 = tileRect(a.from);
          const r2 = tileRect(a.to);
          const x = r1.x + r1.w / 2 + (r2.x - r1.x) * eased;
          const y = r1.y + r1.h * 0.62 + (r2.y - r1.y) * eased - Math.sin(eased * Math.PI) * 28;
          tokenCoords.push({ p, x, y, radius: 13 });
        } else {
          const exactStep = u * a.steps;
          const stepIdx = Math.min(a.steps - 1, Math.floor(exactStep));
          const frac = exactStep - stepIdx;
          const tileA = (a.from + stepIdx) % 40;
          const tileB = (a.from + stepIdx + 1) % 40;
          const rA = tileRect(tileA);
          const rB = tileRect(tileB);
          const easeStep = frac < 0.5 ? 2 * frac * frac : 1 - Math.pow(-2 * frac + 2, 2) / 2;
          const x = rA.x + rA.w / 2 + (rB.x - rA.x) * easeStep;
          const y = rA.y + rA.h * 0.6 + (rB.y - rA.y) * easeStep - Math.sin(frac * Math.PI) * 14;
          tokenCoords.push({ p, x, y, radius: 13 });
        }
      } else {
        const group = staticCountByTile.get(p.position) || [p];
        const idx = group.indexOf(p);
        const count = group.length;
        const cols = count === 1 ? 1 : count <= 4 ? 2 : 3;
        const rows = Math.ceil(count / cols);
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const spanX = cols === 1 ? 0 : 22;
        const spanY = rows === 1 ? 0 : 19;
        const r = tileRect(p.position);
        const x = r.x + r.w / 2 + (col - (cols - 1) / 2) * spanX;
        const y = r.y + r.h * 0.62 + (row - (rows - 1) / 2) * spanY;
        tokenCoords.push({ p, x, y, radius: count === 1 ? 12.5 : 10 });
      }
    }

    for (const { p, x, y, radius } of tokenCoords) {
      c.save();
      c.fillStyle = 'rgba(0, 0, 0, 0.36)';
      c.beginPath();
      c.arc(x + 1.5, y + 2.5, radius, 0, Math.PI * 2);
      c.fill();

      c.beginPath();
      c.fillStyle = SEAT_COLORS[p.seat];
      c.arc(x, y, radius, 0, Math.PI * 2);
      c.fill();
      c.lineWidth = p.seat === s?.activeSeat ? 2.8 : 2.1;
      c.strokeStyle = p.seat === s?.activeSeat ? '#FFD067' : '#FFF9E9';
      c.stroke();

      c.fillStyle = '#FFFFFF';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.font = `800 ${radius > 11 ? 12.5 : 10}px Nunito, sans-serif`;
      c.fillText(String(p.seat + 1), x, y + 0.5);
      c.restore();
    }

    if (animating) {
      this.frame = requestAnimationFrame(() => this.draw());
    }
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.canvas.removeEventListener('click', this.click);
    this.canvas.removeEventListener('mousemove', this.move);
    this.canvas.removeEventListener('mouseleave', this.leave);
  }
}
