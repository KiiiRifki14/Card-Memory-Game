export function tileToCell(tile, gridSize = 10) {
  const n = gridSize;
  const zero = tile - 1;
  const rowFromBottom = Math.floor(zero / n);
  const offset = zero % n;
  const col = rowFromBottom % 2 === 0 ? offset : n - 1 - offset;
  const row = n - 1 - rowFromBottom;
  return { row, col };
}

export function cellToTile(row, col, gridSize = 10) {
  const n = gridSize;
  const rowFromBottom = n - 1 - row;
  const offset = rowFromBottom % 2 === 0 ? col : n - 1 - col;
  return rowFromBottom * n + offset + 1;
}

export const BOARD_THEMES = Object.freeze({
  'walnut-cream': {
    id: 'walnut-cream',
    label: 'Walnut & Krem',
    tileLight: '#FBF1DE',
    tileDark: '#EBD7B4',
    tileAltAccent: '#D8B98A',
    ink: '#2B1A0F',
    ladderWood: '#8A5A30',
    ladderRim: '#4D2C16',
    snakePrimary: '#246B49',
    snakeBelly: '#8CC49E',
    snakeSpot: '#17452F'
  },
  'forest-mint': {
    id: 'forest-mint',
    label: 'Taman Hijau',
    tileLight: '#F4F9F2',
    tileDark: '#D7ECD9',
    tileAltAccent: '#B7D9BA',
    ink: '#173623',
    ladderWood: '#9A6533',
    ladderRim: '#543316',
    snakePrimary: '#C6592B',
    snakeBelly: '#F2BC94',
    snakeSpot: '#843514'
  },
  'crimson-obsidian': {
    id: 'crimson-obsidian',
    label: 'Sarang Kobra',
    tileLight: '#F3E7DF',
    tileDark: '#DFC5B8',
    tileAltAccent: '#C99E8D',
    ink: '#2E1111',
    ladderWood: '#9C7138',
    ladderRim: '#4E3114',
    snakePrimary: '#8E1E24',
    snakeBelly: '#DF8B8B',
    snakeSpot: '#450B0E'
  },
  'midnight-gold': {
    id: 'midnight-gold',
    label: 'Emas Malam',
    tileLight: '#F5EFE0',
    tileDark: '#D7DFEC',
    tileAltAccent: '#B8C6DB',
    ink: '#1A2538',
    ladderWood: '#C68A14',
    ladderRim: '#6B4806',
    snakePrimary: '#275D85',
    snakeBelly: '#95BEDC',
    snakeSpot: '#153752'
  },
  'terracotta-sand': {
    id: 'terracotta-sand',
    label: 'Terakota Pasir',
    tileLight: '#FDF4E3',
    tileDark: '#EED4B5',
    tileAltAccent: '#DCAC80',
    ink: '#3A2112',
    ladderWood: '#6E492B',
    ladderRim: '#3A2415',
    snakePrimary: '#A84228',
    snakeBelly: '#E7A78D',
    snakeSpot: '#642111'
  }
});

export const BOARD_PRESETS = Object.freeze({
  CLASSIC_MEJA: {
    id: 'CLASSIC_MEJA',
    name: 'Klasik Meja Main',
    difficulty: 'Seimbang',
    description: 'Peta standar seimbang dengan nuansa kayu walnut dan krem hangat.',
    theme: 'walnut-cream',
    gridSize: 10,
    boardSize: 100,
    ladders: [
      { from: 4, to: 25 },
      { from: 8, to: 31 },
      { from: 13, to: 46 },
      { from: 33, to: 49 },
      { from: 42, to: 63 },
      { from: 50, to: 69 },
      { from: 62, to: 81 },
      { from: 74, to: 92 }
    ],
    snakes: [
      { from: 27, to: 5 },
      { from: 40, to: 3 },
      { from: 43, to: 18 },
      { from: 54, to: 34 },
      { from: 66, to: 45 },
      { from: 76, to: 58 },
      { from: 89, to: 53 },
      { from: 98, to: 64 }
    ]
  },
  SANTAI_TAMAN: {
    id: 'SANTAI_TAMAN',
    name: 'Taman Santai',
    difficulty: 'Mudah & Cepat',
    description: 'Banyak tangga ramah dan ular pendek untuk permainan santai.',
    theme: 'forest-mint',
    gridSize: 10,
    boardSize: 100,
    ladders: [
      { from: 3, to: 22 },
      { from: 6, to: 25 },
      { from: 11, to: 32 },
      { from: 20, to: 41 },
      { from: 28, to: 53 },
      { from: 36, to: 57 },
      { from: 48, to: 68 },
      { from: 60, to: 82 },
      { from: 71, to: 91 },
      { from: 78, to: 96 }
    ],
    snakes: [
      { from: 34, to: 15 },
      { from: 51, to: 38 },
      { from: 65, to: 49 },
      { from: 86, to: 67 },
      { from: 94, to: 75 }
    ]
  },
  SARANG_KOBRA: {
    id: 'SARANG_KOBRA',
    name: 'Sarang Kobra',
    difficulty: 'Brutal',
    description: 'Penuh jebakan kobra ganas termasuk ular legendaris 99 ke 12.',
    theme: 'crimson-obsidian',
    gridSize: 10,
    boardSize: 100,
    ladders: [
      { from: 5, to: 26 },
      { from: 14, to: 35 },
      { from: 29, to: 50 },
      { from: 44, to: 64 },
      { from: 61, to: 79 },
      { from: 72, to: 90 }
    ],
    snakes: [
      { from: 23, to: 4 },
      { from: 37, to: 16 },
      { from: 47, to: 19 },
      { from: 55, to: 24 },
      { from: 68, to: 33 },
      { from: 77, to: 42 },
      { from: 84, to: 52 },
      { from: 92, to: 59 },
      { from: 95, to: 48 },
      { from: 97, to: 63 },
      { from: 99, to: 12 }
    ]
  },
  ESKALATOR_RUSH: {
    id: 'ESKALATOR_RUSH',
    name: 'Kebut Langit',
    difficulty: 'Ekstrem',
    description: 'Tangga super panjang dan ular terjun bebas yang bikin salip-salipan.',
    theme: 'midnight-gold',
    gridSize: 10,
    boardSize: 100,
    ladders: [
      { from: 2, to: 38 },
      { from: 7, to: 48 },
      { from: 12, to: 68 },
      { from: 21, to: 62 },
      { from: 30, to: 71 },
      { from: 43, to: 84 },
      { from: 52, to: 91 },
      { from: 65, to: 96 }
    ],
    snakes: [
      { from: 46, to: 9 },
      { from: 58, to: 17 },
      { from: 69, to: 24 },
      { from: 78, to: 31 },
      { from: 85, to: 27 },
      { from: 90, to: 35 },
      { from: 94, to: 41 },
      { from: 98, to: 19 }
    ]
  },
  LEMBAH_TAKTIS: {
    id: 'LEMBAH_TAKTIS',
    name: 'Lembah Berliku',
    difficulty: 'Taktis',
    description: 'Tangga dan ular tersebar rapat di tiap baris, adu konsistensi sengit.',
    theme: 'terracotta-sand',
    gridSize: 10,
    boardSize: 100,
    ladders: [
      { from: 4, to: 17 },
      { from: 9, to: 29 },
      { from: 19, to: 39 },
      { from: 26, to: 45 },
      { from: 35, to: 56 },
      { from: 49, to: 69 },
      { from: 59, to: 78 },
      { from: 70, to: 89 },
      { from: 80, to: 95 }
    ],
    snakes: [
      { from: 22, to: 6 },
      { from: 32, to: 14 },
      { from: 42, to: 24 },
      { from: 53, to: 34 },
      { from: 63, to: 44 },
      { from: 74, to: 54 },
      { from: 84, to: 65 },
      { from: 92, to: 73 },
      { from: 97, to: 82 }
    ]
  },
  MINI_64: {
    id: 'MINI_64',
    name: 'Mini Kilat 64',
    difficulty: 'Cepat (8x8)',
    description: 'Papan cepat 64 petak dengan tangga dan ular khusus ukuran 8x8.',
    theme: 'walnut-cream',
    gridSize: 8,
    boardSize: 64,
    ladders: [
      { from: 3, to: 22 },
      { from: 6, to: 18 },
      { from: 11, to: 30 },
      { from: 20, to: 42 },
      { from: 35, to: 54 },
      { from: 45, to: 61 }
    ],
    snakes: [
      { from: 15, to: 4 },
      { from: 27, to: 9 },
      { from: 38, to: 19 },
      { from: 49, to: 29 },
      { from: 56, to: 37 },
      { from: 62, to: 24 }
    ]
  }
});

export function validateBoardMap(map) {
  if (!map || (map.gridSize !== 8 && map.gridSize !== 10)) {
    return { ok: false, error: 'gridSize papan harus 8 atau 10.' };
  }
  const gridSize = map.gridSize;
  const boardSize = gridSize * gridSize;
  const ladders = Array.isArray(map.ladders) ? map.ladders : [];
  const snakes = Array.isArray(map.snakes) ? map.snakes : [];
  const used = new Set();

  for (const l of ladders) {
    if (!Number.isInteger(l?.from) || !Number.isInteger(l?.to)) {
      return { ok: false, error: 'Koordinat tangga tidak valid.' };
    }
    if (l.from <= 1 || l.from >= boardSize || l.to <= 1 || l.to >= boardSize || l.from >= l.to) {
      return { ok: false, error: `Tangga ${l.from}->${l.to} di luar batas atau arah salah.` };
    }
    if (tileToCell(l.from, gridSize).row <= tileToCell(l.to, gridSize).row) {
      return { ok: false, error: `Tangga ${l.from}->${l.to} harus naik ke baris yang lebih atas.` };
    }
    if (used.has(l.from) || used.has(l.to)) {
      return { ok: false, error: `Endpoint duplikat terdeteksi pada tangga ${l.from}->${l.to}.` };
    }
    used.add(l.from);
    used.add(l.to);
  }

  const snakeHeads = new Set();
  for (const s of snakes) {
    if (!Number.isInteger(s?.from) || !Number.isInteger(s?.to)) {
      return { ok: false, error: 'Koordinat ular tidak valid.' };
    }
    if (s.from <= 1 || s.from >= boardSize || s.to <= 1 || s.to >= boardSize || s.from <= s.to) {
      return { ok: false, error: `Ular ${s.from}->${s.to} di luar batas atau arah salah.` };
    }
    if (tileToCell(s.from, gridSize).row >= tileToCell(s.to, gridSize).row) {
      return { ok: false, error: `Ular ${s.from}->${s.to} harus turun ke baris yang lebih bawah.` };
    }
    if (used.has(s.from) || used.has(s.to)) {
      return { ok: false, error: `Endpoint duplikat terdeteksi pada ular ${s.from}->${s.to}.` };
    }
    used.add(s.from);
    used.add(s.to);
    snakeHeads.add(s.from);
  }

  // Ensure no 6 consecutive snake heads block the track
  let streak = 0;
  for (let t = 2; t < boardSize; t += 1) {
    if (snakeHeads.has(t)) {
      streak += 1;
      if (streak >= 6) {
        return { ok: false, error: 'Terdapat 6 kepala ular berturut-turut yang memblokade jalan.' };
      }
    } else {
      streak = 0;
    }
  }

  return { ok: true };
}

export function generateRandomBoard(gridSize = 10, rng = Math.random) {
  const size = gridSize === 8 ? 8 : 10;
  const boardSize = size * size;
  const targetLadders = size === 8 ? 6 : 8;
  const targetSnakes = size === 8 ? 6 : 8;
  const minSpan = size === 8 ? 8 : 12;
  const maxSpan = size === 8 ? 38 : 54;

  for (let boardAttempt = 0; boardAttempt < 20; boardAttempt += 1) {
    const used = new Set();
    const ladders = [];
    const snakes = [];
    const snakeHeads = new Set();

    const wouldCreate6SnakeStreak = (candidateHead) => {
      let count = 1;
      for (let d = 1; d <= 5 && snakeHeads.has(candidateHead - d); d += 1) count += 1;
      for (let d = 1; d <= 5 && snakeHeads.has(candidateHead + d); d += 1) count += 1;
      return count >= 6;
    };

    for (let i = 0; i < targetLadders; i += 1) {
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const from = 2 + Math.floor(rng() * (boardSize - minSpan - 3));
        const to = from + minSpan + Math.floor(rng() * Math.max(4, Math.min(maxSpan, boardSize - 1 - from) - minSpan + 1));
        if (to >= boardSize || from >= to) continue;
        if (used.has(from) || used.has(to)) continue;
        if (tileToCell(from, size).row <= tileToCell(to, size).row) continue;
        used.add(from);
        used.add(to);
        ladders.push({ from, to });
        break;
      }
    }

    for (let i = 0; i < targetSnakes; i += 1) {
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const from = minSpan + 2 + Math.floor(rng() * (boardSize - minSpan - 3));
        const to = Math.max(2, from - minSpan - Math.floor(rng() * Math.max(4, Math.min(maxSpan, from - 2) - minSpan + 1)));
        if (from >= boardSize || to <= 1 || from <= to) continue;
        if (used.has(from) || used.has(to)) continue;
        if (tileToCell(from, size).row >= tileToCell(to, size).row) continue;
        if (wouldCreate6SnakeStreak(from)) continue;
        used.add(from);
        used.add(to);
        snakeHeads.add(from);
        snakes.push({ from, to });
        break;
      }
    }

    const candidate = {
      id: 'RANDOM',
      name: 'Peta Acak',
      difficulty: 'Acak Tervalidasi',
      description: 'Tata letak tangga & ular acak yang dibuat khusus untuk ronde ini.',
      theme: 'terracotta-sand',
      gridSize: size,
      boardSize,
      ladders,
      snakes,
      isFallback: false
    };

    if (ladders.length >= targetLadders - 1 && snakes.length >= targetSnakes - 1 && validateBoardMap(candidate).ok) {
      return candidate;
    }
  }

  const fallback = size === 8 ? BOARD_PRESETS.MINI_64 : BOARD_PRESETS.CLASSIC_MEJA;
  return {
    ...fallback,
    id: 'RANDOM',
    name: 'Peta Acak (Fallback)',
    isFallback: true
  };
}

export function generateSpecialTiles(map, rng = Math.random) {
  const boardSize = map.boardSize || map.gridSize * map.gridSize;
  const blocked = new Set([1, boardSize]);
  for (const l of map.ladders || []) {
    blocked.add(l.from);
    blocked.add(l.to);
  }
  for (const s of map.snakes || []) {
    blocked.add(s.from);
    blocked.add(s.to);
  }

  const free = [];
  for (let t = 2; t < boardSize; t += 1) {
    if (!blocked.has(t)) free.push(t);
  }

  const desired = map.gridSize === 8
    ? ['EXTRA_ROLL', 'SKIP_TURN', 'SHIELD', 'EXTRA_ROLL', 'SHIELD']
    : ['EXTRA_ROLL', 'SKIP_TURN', 'SHIELD', 'EXTRA_ROLL', 'SKIP_TURN', 'SHIELD', 'EXTRA_ROLL', 'SHIELD'];

  const result = {};
  for (const kind of desired) {
    if (free.length === 0) break;
    const idx = Math.floor(rng() * free.length);
    const tile = free.splice(idx, 1)[0];
    result[tile] = kind;
  }
  return result;
}
