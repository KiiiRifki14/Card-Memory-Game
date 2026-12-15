import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { containsDangerousCodePattern, sanitizeChatText } from './roomChat.js';
import { WINNER_FEEDBACK_REMINDER_HOURS } from '../../public/js/core/feedbackValidation.js';

export const TOURNAMENT_GAMES = Object.freeze({
  catur: 'Catur Kayu',
  'meja-memori': 'Meja Memori',
  'urut-kilat': 'Urut Kilat',
  'uno-klasik': 'UNO Klasik',
  'ludo-kayu': 'Ludo Kayu',
  'ular-tangga': 'Ular Tangga Klasik',
  'sambung-kata': 'Sambung Kata'
});

const ALLOWED_GAME_IDS = new Set(Object.keys(TOURNAMENT_GAMES));
// Unambiguous alphabet (no 0/O/1/I/L)
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_TOURNAMENTS = 100;
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const HOLD_EXPIRY_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAGIC_LINK_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const CLAIM_LINK_EXPIRY_MS = 72 * 60 * 60 * 1000;
const CLAIM_DEADLINE_MS = 7 * 24 * 60 * 60 * 1000;
const CORRECTION_DEADLINE_MS = 3 * 24 * 60 * 60 * 1000;
const REPORT_WINDOW_MS = 5 * 60 * 1000;
const FINAL_NOSHOW_AUTO_CLOSE_MS = 24 * 60 * 60 * 1000;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  'temp-mail.org',
  'guerrillamail.com',
  'guerrillamailblock.com',
  '10minutemail.com',
  'yopmail.com',
  'sharklasers.com',
  'trashmail.com',
  'getnada.com',
  'dispostable.com',
  'throwawaymail.com',
  'fakeinbox.com',
  'maildrop.cc',
  'mintemail.com',
  'mohmal.com'
]);

const IMPERSONATION_WORDS = [
  'admin',
  'panitia',
  'meja main',
  'mejamain',
  'moderator',
  'official',
  'staff',
  'owner',
  'http://',
  'https://',
  'www.',
  '.com',
  '.id',
  '.net'
];

function stripControlChars(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF<>]/g, ' ')
    .replace(/\u2014/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeField(raw, fallback, maxLen) {
  const cleaned = stripControlChars(typeof raw === 'string' ? raw : '').slice(0, maxLen).trim();
  return cleaned || fallback;
}

function makeError(status, code, message) {
  return { ok: false, status, code, error: message };
}

function timingSafeMatch(expected, actual) {
  if (typeof expected !== 'string' || typeof actual !== 'string') return false;
  const aStr = expected.trim();
  const bStr = actual.trim();
  if (!aStr || aStr.length !== bStr.length) return false;
  const a = Buffer.from(aStr, 'utf8');
  const b = Buffer.from(bStr, 'utf8');
  return crypto.timingSafeEqual(a, b);
}

function sha256Hex(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

function normalizeCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function randomCodeFromAlphabet(length) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

export function normalizeEmail(raw) {
  const clean = stripControlChars(String(raw || '')).toLowerCase();
  if (!clean || clean.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
    return null;
  }
  const atIdx = clean.indexOf('@');
  const local = clean.slice(0, atIdx);
  let domain = clean.slice(atIdx + 1);
  if (!local || !domain) return null;

  if (domain === 'googlemail.com') domain = 'gmail.com';
  let canonicalLocal = local;
  if (domain === 'gmail.com') {
    const plusIdx = canonicalLocal.indexOf('+');
    if (plusIdx !== -1) canonicalLocal = canonicalLocal.slice(0, plusIdx);
    canonicalLocal = canonicalLocal.replace(/\./g, '');
    if (!canonicalLocal) return null;
  }

  return {
    raw: clean,
    domain,
    normalized: `${canonicalLocal}@${domain}`
  };
}

function maskEmail(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return '***';
  const [local, domain] = parts;
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}***@${domain}`;
}

function defaultDisplayName(fullName, existingNames = []) {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const existingSet = new Set(existingNames.map((n) => String(n || '').toLowerCase()));
  if (parts.length === 0) return 'Peserta';
  const first = parts[0].slice(0, 18);
  const lastWord = parts.length > 1 ? parts[parts.length - 1] : '';
  const initial1 = lastWord ? lastWord[0].toUpperCase() : '';
  const candidates = [];
  if (initial1) {
    candidates.push(`${first} ${initial1}.`.slice(0, 24));
    if (lastWord.length >= 2) {
      candidates.push(`${first} ${lastWord.slice(0, 2)}.`.slice(0, 24));
    }
    if (lastWord.length >= 3) {
      candidates.push(`${first} ${lastWord.slice(0, 3)}.`.slice(0, 24));
    }
    candidates.push(`${first} ${lastWord}`.slice(0, 24));
  } else {
    candidates.push(first.slice(0, 24));
  }
  for (const c of candidates) {
    if (!existingSet.has(c.toLowerCase())) return c;
  }
  const base = candidates[0].slice(0, 20);
  for (let i = 2; i <= 99; i += 1) {
    const suffix = `${base} ${i}`.slice(0, 24);
    if (!existingSet.has(suffix.toLowerCase())) return suffix;
  }
  return candidates[0];
}

function containsImpersonationOrUrl(text) {
  const lower = String(text || '').toLowerCase();
  return IMPERSONATION_WORDS.some((w) => lower.includes(w));
}

function maskAccountNumber(raw) {
  const clean = String(raw || '').replace(/\s+/g, '');
  if (clean.length <= 4) return '****';
  return `••••${clean.slice(-4)}`;
}

const BANK_DIGIT_RULES = Object.freeze({
  bca: [10, 10],
  bri: [15, 15],
  bni: [10, 10],
  mandiri: [13, 13],
  bsi: [10, 10],
  'cimb niaga': [10, 13],
  permata: [10, 10],
  danamon: [10, 12],
  btn: [16, 16],
  ocbc: [12, 12],
  maybank: [10, 10],
  seabank: [12, 12],
  'bank jago': [12, 12],
  'blu by bca digital': [12, 12],
  'bank neo commerce': [11, 16],
  jenius: [11, 11],
  'allo bank': [10, 14],
  superbank: [12, 12],
  'line bank': [11, 12],
  'krom bank': [12, 12],
  'bank saqu': [10, 12]
});

function hasSpamDigitPattern(digits, { checkSequential = false } = {}) {
  if (!digits || !/^[0-9]+$/.test(digits)) return true;
  if (/^(\d)\1+$/.test(digits)) return true;
  if (/(\d)\1{6,}/.test(digits)) return true;
  if (new Set(digits).size <= 2) return true;
  if (checkSequential) {
    const asc = '01234567890123456789';
    const desc = '98765432109876543210';
    if (asc.includes(digits) || desc.includes(digits)) return true;
  }
  return false;
}

function isValidIndonesianPhoneDigits(digits) {
  const clean = String(digits || '').trim();
  const is08 = /^08[1-9][0-9]{7,11}$/.test(clean);
  const is628 = /^628[1-9][0-9]{7,11}$/.test(clean);
  if (!is08 && !is628) return false;
  const suffix = clean.startsWith('628') ? clean.slice(3) : clean.slice(2);
  if (hasSpamDigitPattern(clean) || /^(\d)\1+$/.test(suffix)) return false;
  return true;
}

function validateBankDigitsForProvider(providerName, digits) {
  const clean = String(digits || '').trim();
  const key = String(providerName || '').trim().toLowerCase();
  const [minLen, maxLen] = BANK_DIGIT_RULES[key] || [10, 16];
  if (clean.length < minLen || clean.length > maxLen) {
    const lenMsg = minLen === maxLen ? `tepat ${minLen} digit` : `${minLen} hingga ${maxLen} digit`;
    return { ok: false, message: `Nomor rekening ${providerName || 'bank'} harus ${lenMsg}.` };
  }
  if (hasSpamDigitPattern(clean, { checkSequential: true })) {
    return { ok: false, message: 'Nomor rekening tidak valid (terdeteksi pola angka berulang atau berurutan).' };
  }
  return { ok: true };
}

function shuffleArray(items) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function participantDisplay(p) {
  return (p?.displayName || p?.name || 'Peserta');
}

function buildStandardSeedOrder(bracketSize) {
  let order = [1, 2];
  while (order.length < bracketSize) {
    const nextSize = order.length * 2 + 1;
    const next = [];
    for (const s of order) {
      next.push(s, nextSize - s);
    }
    order = next;
  }
  return order;
}

function roundNameForMatchCount(matchCount, isPreliminary, roundNum) {
  if (isPreliminary) return 'Babak Pendahuluan';
  if (matchCount === 1) return 'Final';
  if (matchCount === 2) return 'Semifinal';
  if (matchCount === 4) return 'Perempat Final';
  if (matchCount === 8) return 'Babak 16 Besar';
  return `Babak ${roundNum}`;
}

const VALID_REASONS = new Set([
  'SELESAI_NORMAL',
  'LAWAN_MENYERAH',
  'MUNDUR',
  'LAWAN_MUNDUR',
  'LAWAN_WAKTU_HABIS',
  'LAWAN_TIDAK_HADIR',
  'LAWAN_DISKUALIFIKASI',
  'LAWAN_TERPUTUS',
  'KEPUTUSAN_ADMIN',
  'TANPA_PEMENANG'
]);

function normalizeReasonCode(raw) {
  const clean = String(raw || '').trim().toUpperCase();
  if (clean === 'NORMAL') return 'SELESAI_NORMAL';
  if (clean === 'WO') return 'LAWAN_TIDAK_HADIR';
  if (clean === 'TIMEOUT') return 'LAWAN_TERPUTUS';
  if (clean === 'DQ') return 'LAWAN_DISKUALIFIKASI';
  if (clean === 'DISPUTE_DECISION') return 'KEPUTUSAN_ADMIN';
  if (VALID_REASONS.has(clean)) return clean;
  return 'SELESAI_NORMAL';
}

function recomputePointsStandings(tournament) {
  for (const p of tournament.participants) {
    p.points = 0;
    p.wins = 0;
    p.losses = 0;
    p.matchesPlayed = 0;
  }
  const byId = new Map(tournament.participants.map((p) => [p.id, p]));

  for (const m of tournament.matches) {
    if (m.status !== 'completed' || !Array.isArray(m.placements) || m.placements.length === 0) {
      continue;
    }
    const tableCount = m.placements.length;
    m.placements.forEach((pid, rankIdx) => {
      const p = byId.get(pid);
      if (!p) return;
      p.matchesPlayed += 1;
      let pts = 0;
      if (tableCount <= 2) {
        pts = rankIdx === 0 ? 3 : 1;
      } else if (rankIdx === 0) {
        pts = 3;
      } else if (rankIdx === 1) {
        pts = 2;
      } else if (rankIdx === 2) {
        pts = 1;
      }
      p.points += pts;
      if (rankIdx === 0) {
        p.wins += 1;
      } else {
        p.losses += 1;
      }
    });
  }
}

function buildSortedStandings(tournament) {
  return tournament.participants
    .slice()
    .sort((a, b) => {
      if ((b.points || 0) !== (a.points || 0)) return (b.points || 0) - (a.points || 0);
      if ((b.wins || 0) !== (a.wins || 0)) return (b.wins || 0) - (a.wins || 0);
      return (a.joinedAt || 0) - (b.joinedAt || 0);
    })
    .map((p, idx) => ({
      rank: idx + 1,
      id: p.id,
      name: participantDisplay(p),
      points: p.points || 0,
      wins: p.wins || 0,
      losses: p.losses || 0,
      matchesPlayed: p.matchesPlayed || 0
    }));
}

/**
 * Section 6.1: Real-match-only elimination bracket builder.
 * Always generates exactly N - 1 real matches, zero BYE match cards.
 */
function buildBracketFromSeededIds(seededIds, gameId, chessFormat) {
  const n = seededIds.length;
  if (n < 2) {
    return { matches: [], totalRounds: 0, autoAdvanceMap: new Map() };
  }

  const floorLog2 = Math.floor(Math.log2(n));
  const pSize = 2 ** floorLog2;
  const eCount = n - pSize;
  const mainRounds = floorLog2;
  const totalRounds = eCount > 0 ? mainRounds + 1 : mainRounds;
  const mainRoundStart = eCount > 0 ? 2 : 1;

  const autoAdvanceMap = new Map();
  const matches = [];
  let globalMatchNo = 1;
  const prelimForVirtualSeed = new Map();

  if (eCount > 0) {
    const autoCount = pSize - eCount;
    for (let i = 0; i < autoCount; i += 1) {
      autoAdvanceMap.set(seededIds[i], mainRoundStart);
    }
    const prelimStartIdx = autoCount;
    for (let k = 0; k < eCount; k += 1) {
      const strongIdx = prelimStartIdx + k;
      const weakIdx = n - 1 - k;
      const virtualSeed = prelimStartIdx + k + 1;
      const matchNumber = globalMatchNo;
      globalMatchNo += 1;
      const mid = `m_r1_${matchNumber}`;
      prelimForVirtualSeed.set(virtualSeed, mid);

      matches.push({
        id: mid,
        round: 1,
        roundName: 'Babak Pendahuluan',
        isPreliminary: true,
        matchNumber,
        playerIds: [seededIds[strongIdx], seededIds[weakIdx]],
        sourceMatchIds: [null, null],
        slotEmpty: [false, false],
        nextMatchId: null,
        nextSlot: null,
        matchFormat: 'bo1',
        score: '',
        checkedInPlayerIds: [],
        roomCode: null,
        status: 'ready',
        winnerId: null,
        reasonType: null,
        note: '',
        placements: [],
        pendingReport: null,
        dispute: null,
        scheduledStartAt: null,
        checkinOpensAt: null,
        checkinDeadlineAt: null,
        reportWindowEndsAt: null,
        heldByDisputeMatchId: null,
        reportedByPlayerIds: [],
        finalRescheduledCount: 0,
        disputeOpenedAt: null,
        isSealed: false,
        completedAt: null
      });
    }
  }

  const seedOrder = buildStandardSeedOrder(pSize);
  let prevRoundIds = [];

  for (let rOffset = 0; rOffset < mainRounds; rOffset += 1) {
    const roundNum = mainRoundStart + rOffset;
    const matchCount = pSize >> (rOffset + 1);
    const roundName = roundNameForMatchCount(matchCount, false, roundNum);
    let matchFormat = 'bo1';
    if (gameId === 'catur') {
      if (chessFormat === 'bo3') matchFormat = 'bo3';
      else if (chessFormat === 'bo1') matchFormat = 'bo1';
      else matchFormat = matchCount <= 2 ? 'bo3' : 'bo1';
    } else if (gameId === 'meja-memori') {
      matchFormat = 'bo3';
    }

    const curRoundIds = [];
    for (let idx = 0; idx < matchCount; idx += 1) {
      const matchNumber = globalMatchNo;
      globalMatchNo += 1;
      const mid = `m_r${roundNum}_${matchNumber}`;
      curRoundIds.push(mid);

      let playerIds;
      let sourceMatchIds;
      let status;
      if (rOffset === 0) {
        const sA = seedOrder[2 * idx];
        const sB = seedOrder[2 * idx + 1];
        const prelimA = prelimForVirtualSeed.get(sA) || null;
        const prelimB = prelimForVirtualSeed.get(sB) || null;
        const pA = prelimA ? null : seededIds[sA - 1];
        const pB = prelimB ? null : seededIds[sB - 1];
        playerIds = [pA, pB];
        sourceMatchIds = [prelimA, prelimB];
        status = pA && pB ? 'ready' : 'waiting';
      } else {
        const srcA = prevRoundIds[2 * idx];
        const srcB = prevRoundIds[2 * idx + 1];
        playerIds = [null, null];
        sourceMatchIds = [srcA, srcB];
        status = 'waiting';
      }

      sourceMatchIds.forEach((srcId, slotIdx) => {
        if (!srcId) return;
        const srcM = matches.find((m) => m.id === srcId);
        if (srcM) {
          srcM.nextMatchId = mid;
          srcM.nextSlot = slotIdx;
        }
      });

      matches.push({
        id: mid,
        round: roundNum,
        roundName,
        isPreliminary: false,
        matchNumber,
        playerIds,
        sourceMatchIds,
        slotEmpty: [false, false],
        nextMatchId: null,
        nextSlot: null,
        matchFormat,
        score: '',
        checkedInPlayerIds: [],
        roomCode: null,
        status,
        winnerId: null,
        reasonType: null,
        note: '',
        placements: [],
        pendingReport: null,
        dispute: null,
        scheduledStartAt: null,
        checkinOpensAt: null,
        checkinDeadlineAt: null,
        reportWindowEndsAt: null,
        heldByDisputeMatchId: null,
        reportedByPlayerIds: [],
        finalRescheduledCount: 0,
        disputeOpenedAt: null,
        isSealed: false,
        completedAt: null
      });
    }
    prevRoundIds = curRoundIds;
  }

  return { matches, totalRounds, autoAdvanceMap };
}

function buildPointsMatches(participantIds, tableSize, totalRounds) {
  const n = participantIds.length;
  const numTables = Math.max(1, Math.min(Math.ceil(n / tableSize), Math.floor(n / 2)));
  const matches = [];
  let matchNo = 1;

  for (let round = 1; round <= totalRounds; round += 1) {
    const shuffled = shuffleArray(participantIds);
    const tables = Array.from({ length: numTables }, () => []);
    shuffled.forEach((pid, idx) => {
      tables[idx % numTables].push(pid);
    });
    tables.forEach((playerIds) => {
      const matchNumber = matchNo;
      matchNo += 1;
      matches.push({
        id: `m_r${round}_${matchNumber}`,
        round,
        roundName: `Putaran ${round}`,
        isPreliminary: false,
        matchNumber,
        playerIds,
        sourceMatchIds: [],
        slotEmpty: [],
        nextMatchId: null,
        nextSlot: null,
        matchFormat: 'ffa_1game',
        score: '',
        checkedInPlayerIds: [],
        roomCode: null,
        status: 'ready',
        winnerId: null,
        reasonType: null,
        note: '',
        placements: [],
        pendingReport: null,
        dispute: null,
        scheduledStartAt: null,
        checkinOpensAt: null,
        checkinDeadlineAt: null,
        reportWindowEndsAt: null,
        heldByDisputeMatchId: null,
        reportedByPlayerIds: [],
        finalRescheduledCount: 0,
        disputeOpenedAt: null,
        isSealed: false,
        completedAt: null
      });
    });
  }

  return { matches, totalRounds };
}

function buildBracketSummary(t) {
  if (t.format !== 'bracket' || !Array.isArray(t.matches) || t.matches.length === 0) {
    return null;
  }
  const roundMap = new Map();
  for (const m of t.matches) {
    if (!roundMap.has(m.round)) {
      roundMap.set(m.round, {
        round: m.round,
        name: m.roundName || `Babak ${m.round}`,
        matchCount: 1,
        isPreliminary: Boolean(m.isPreliminary)
      });
    } else {
      roundMap.get(m.round).matchCount += 1;
    }
  }
  const rounds = Array.from(roundMap.values()).sort((a, b) => a.round - b.round);
  const autoAdvance = t.participants
    .filter((p) => p.status !== 'withdrawn' && Number.isFinite(p.autoAdvanceRound) && p.autoAdvanceRound > 0)
    .map((p) => {
      const target = rounds.find((r) => r.round === p.autoAdvanceRound);
      return {
        participantId: p.id,
        displayName: participantDisplay(p),
        seed: p.seed || 0,
        targetRound: p.autoAdvanceRound,
        targetRoundName: target ? target.name : `Babak ${p.autoAdvanceRound}`
      };
    })
    .sort((a, b) => a.seed - b.seed);

  const activeCount = t.participants.filter((p) => p.status !== 'withdrawn').length;
  const partsText = rounds.map((r) => `${r.name}: ${r.matchCount} match`).join(' | ');
  const summaryText = `${activeCount} peserta • ${t.matches.length} pertandingan nyata (${partsText})${
    autoAdvance.length ? ` • ${autoAdvance.length} unggulan lolos otomatis` : ''
  }`;

  return {
    participantCount: activeCount,
    totalMatches: t.matches.length,
    rounds,
    autoAdvance,
    summaryText
  };
}

export function createTournamentStore({
  storePath = process.env.TOURNAMENT_STORE_PATH || path.join(process.cwd(), 'data', 'tournaments.json'),
  adminKey = process.env.TOURNAMENT_ADMIN_KEY || process.env.FEEDBACK_ADMIN_KEY || '',
  payoutKey = process.env.PAYOUT_ENCRYPTION_KEY || '',
  emailService = null
} = {}) {
  const tournaments = new Map();
  const matchTickets = new Map();
  let onPersistHook = null;

  function notifyPersist(event) {
    if (typeof onPersistHook === 'function') {
      try {
        onPersistHook(event);
      } catch {
        // Non-fatal
      }
    }
  }

  function setOnPersist(fn) {
    onPersistHook = typeof fn === 'function' ? fn : null;
  }

  function hydrateTournaments(list = []) {
    if (!Array.isArray(list) || !list.length) return 0;
    let applied = 0;
    for (const raw of list) {
      if (!raw || typeof raw !== 'object' || typeof raw.code !== 'string') continue;
      const existing = tournaments.get(raw.code);
      if (existing && Number(existing.version || 0) > Number(raw.version || 0)) continue;
      tournaments.set(raw.code, normalizeLoadedTournament({ ...raw }));
      applied += 1;
    }
    return applied;
  }
  const normalizedAdminKey = typeof adminKey === 'string' ? adminKey.trim() : '';
  const rawCryptoSecret =
    String(payoutKey || '').trim() || normalizedAdminKey || 'meja-main-dev-payout';
  const aesKey = crypto.createHash('sha256').update(rawCryptoSecret).digest();

  function encryptSecret(plainText) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', aesKey, iv);
    const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  function decryptSecret(encoded) {
    const parts = String(encoded || '').split(':');
    if (parts.length !== 3) return '';
    if (/^[0-9a-f]{32}$/i.test(parts[0]) && /^[0-9a-f]{64}$/i.test(parts[1]) && /^(?:[0-9a-f]{2})*$/i.test(parts[2])) {
      const nonce = Buffer.from(parts[0], 'hex');
      const tag = Buffer.from(parts[1], 'hex');
      const cipher = Buffer.from(parts[2], 'hex');
      const plain = Buffer.alloc(cipher.length);
      const counter = Buffer.alloc(4);
      for (let offset = 0; offset < cipher.length; offset += 32) {
        counter.writeUInt32LE(offset / 32);
        const stream = crypto.createHash('sha256').update(aesKey).update(nonce).update(counter).digest();
        for (let i = 0; i < Math.min(32, cipher.length - offset); i += 1) {
          plain[offset + i] = cipher[offset + i] ^ stream[i];
        }
      }
      const expected = crypto.createHmac('sha256', aesKey).update(nonce).update(plain).digest();
      return crypto.timingSafeEqual(tag, expected) ? plain.toString('utf8') : '';
    }
    try {
      const iv = Buffer.from(parts[0], 'base64');
      const tag = Buffer.from(parts[1], 'base64');
      const data = Buffer.from(parts[2], 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', aesKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch {
      return '';
    }
  }

  function verifyAdminKey(provided) {
    if (!normalizedAdminKey) {
      return makeError(
        503,
        'ADMIN_KEY_NOT_CONFIGURED',
        'TOURNAMENT_ADMIN_KEY atau FEEDBACK_ADMIN_KEY belum dikonfigurasi di server.'
      );
    }
    const candidate = typeof provided === 'string' ? provided.trim() : '';
    if (!timingSafeMatch(normalizedAdminKey, candidate)) {
      return makeError(401, 'UNAUTHORIZED', 'Kunci admin turnamen tidak valid.');
    }
    return { ok: true, status: 200 };
  }

  function isAdminMatch(provided) {
    return Boolean(normalizedAdminKey && timingSafeMatch(normalizedAdminKey, provided));
  }

  function isAuthorizedHost(t, hostToken = '', providedAdmin = '') {
    return timingSafeMatch(t.hostToken, hostToken) || isAdminMatch(providedAdmin);
  }

  function bumpVersion(t) {
    t.version = (Number(t.version) || 1) + 1;
    t.updatedAt = Date.now();
  }

  function appendAudit(t, action, detail = '') {
    if (!Array.isArray(t.auditLog)) t.auditLog = [];
    t.auditLog.push({
      id: `aud_${crypto.randomBytes(4).toString('hex')}`,
      action,
      detail: String(detail || '').slice(0, 200),
      at: Date.now()
    });
    if (t.auditLog.length > 150) {
      t.auditLog = t.auditLog.slice(-150);
    }
  }

  function prunePending(t) {
    if (!Array.isArray(t.pendingRegistrations)) {
      t.pendingRegistrations = [];
      return;
    }
    const now = Date.now();
    t.pendingRegistrations = t.pendingRegistrations.filter((item) => item.holdExpiresAt > now);
  }

  function normalizeLoadedTournament(t) {
    if (!t.version) t.version = 1;
    if (!t.scheduleMode) t.scheduleMode = 'auto_advance';
    if (!Number.isFinite(t.checkinDelaySecs)) t.checkinDelaySecs = 0;
    if (!Number.isFinite(t.checkinToleranceSecs)) t.checkinToleranceSecs = 600;
    if (!t.chessFormat) t.chessFormat = 'bo3_semi_final';
    if (!t.chessTimeControl) t.chessTimeControl = '10+5';
    if (!Array.isArray(t.waitlist)) t.waitlist = [];
    if (!Array.isArray(t.reports)) t.reports = [];
    if (!Array.isArray(t.payoutAccountHashes)) t.payoutAccountHashes = [];
    if (!t.accessResendLog || typeof t.accessResendLog !== 'object') t.accessResendLog = {};
    if (!t.roundSchedules || typeof t.roundSchedules !== 'object') t.roundSchedules = {};
    if (typeof t.feedbackRequired !== 'boolean') t.feedbackRequired = false;
    if (!Array.isArray(t.participantFeedbackLog)) t.participantFeedbackLog = [];
    if (!Array.isArray(t.surveyTokens)) t.surveyTokens = [];
    if (!t.surveysDispatchedAt) t.surveysDispatchedAt = null;
    if (!t.payout || typeof t.payout !== 'object') t.payout = {};
    if (!t.payout.feedbackStatus) t.payout.feedbackStatus = 'pending';
    if (typeof t.payout.feedbackExemptReason !== 'string') t.payout.feedbackExemptReason = '';
    if (!t.payout.feedbackExemptedAt) t.payout.feedbackExemptedAt = null;
    if (!Array.isArray(t.payout.feedbackRemindersSent)) t.payout.feedbackRemindersSent = [];
    t.participants = (t.participants || []).map((p) => ({
      extraTokens: [],
      ...p,
      status: p.status || 'registered'
    }));
    t.matches = (t.matches || []).map((m) => ({
      sourceMatchIds: [],
      slotEmpty: [false, false],
      reportedByPlayerIds: [],
      finalRescheduledCount: 0,
      matchFormat: 'bo1',
      score: '',
      ...m
    }));
    return t;
  }

  function loadFromDisk() {
    try {
      if (!fs.existsSync(storePath)) return;
      const raw = fs.readFileSync(storePath, 'utf8');
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed?.tournaments) ? parsed.tournaments : Array.isArray(parsed) ? parsed : [];
      for (const item of list) {
        if (item && typeof item === 'object' && typeof item.code === 'string') {
          tournaments.set(item.code, normalizeLoadedTournament(item));
        }
      }
    } catch {
      // Ignore corrupt or missing file on startup
    }
  }

  function persistToDisk() {
    try {
      const dir = path.dirname(storePath);
      if (dir) fs.mkdirSync(dir, { recursive: true });
      const payload = JSON.stringify({ tournaments: Array.from(tournaments.values()) }, null, 2);
      const tmpPath = `${storePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, payload, 'utf8');
      fs.renameSync(tmpPath, storePath);
    } catch {
      // Non-fatal on read-only filesystem
    }
    notifyPersist({ type: 'syncAll', tournaments: Array.from(tournaments.values()) });
  }

  loadFromDisk();

  function generateCode() {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const code = randomCodeFromAlphabet(6);
      if (!tournaments.has(code)) return code;
    }
    return null;
  }

  function generateParticipantCode(t) {
    const existing = new Set(t.participants.map((p) => p.participantCode).filter(Boolean));
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const code = randomCodeFromAlphabet(8);
      if (!existing.has(code)) return code;
    }
    return randomCodeFromAlphabet(8);
  }

  function evictIfNeeded() {
    if (tournaments.size < MAX_TOURNAMENTS) return;
    const sorted = Array.from(tournaments.values()).sort((a, b) => {
      const aFinished = a.status === 'finished' || a.status === 'cancelled' ? 0 : 1;
      const bFinished = b.status === 'finished' || b.status === 'cancelled' ? 0 : 1;
      if (aFinished !== bFinished) return aFinished - bFinished;
      return (a.updatedAt || 0) - (b.updatedAt || 0);
    });
    if (sorted[0]) {
      tournaments.delete(sorted[0].code);
    }
  }

  function participantMatchesToken(p, token) {
    if (!token) return false;
    if (timingSafeMatch(p.token, token)) return true;
    return Array.isArray(p.extraTokens) && p.extraTokens.some((tok) => timingSafeMatch(tok, token));
  }

  function resolveViewer(t, { hostToken = '', playerToken = '', adminKey: providedAdmin = '' } = {}) {
    const isHost = isAuthorizedHost(t, hostToken, providedAdmin);
    let viewerParticipantId = null;
    if (playerToken) {
      const matched = t.participants.find((p) => participantMatchesToken(p, playerToken));
      if (matched) viewerParticipantId = matched.id;
    }
    return { isHost, viewerParticipantId };
  }

  function activeParticipantCount(t) {
    return t.participants.filter((p) => p.status !== 'withdrawn').length;
  }

  function serializeTournament(t, { isHost = false, viewerParticipantId = null } = {}) {
    prunePending(t);
    const ipCounts = new Map();
    for (const p of t.participants) {
      if (p.ipHash) ipCounts.set(p.ipHash, (ipCounts.get(p.ipHash) || 0) + 1);
    }

    const hideDraftBracket = !isHost && t.status === 'bracket_draft';
    const revealSeedStatuses = new Set(['bracket_published', 'active', 'paused', 'dispute_window', 'payout_pending', 'finished']);
    const fbStatus = t.payout?.feedbackStatus || 'pending';
    const readyToPay = computePayoutReadyToPay(t);

    const payoutPublic = t.payout
      ? {
          status: t.payout.status || 'unpaid',
          feedbackStatus: fbStatus,
          feedbackExemptReason: t.payout.feedbackExemptReason || '',
          feedbackExemptedAt: t.payout.feedbackExemptedAt || null,
          feedbackRemindersSent: Array.isArray(t.payout.feedbackRemindersSent)
            ? t.payout.feedbackRemindersSent.slice()
            : [],
          readyToPay,
          methodType: t.payout.methodType || null,
          providerName: t.payout.providerName || null,
          accountMasked: t.payout.accountMasked || null,
          nameMatches: typeof t.payout.nameMatches === 'boolean' ? t.payout.nameMatches : null,
          claimDeadlineAt: t.payout.claimDeadlineAt || null,
          claimExpiresAt: t.payout.claimExpiresAt || null,
          correctionDeadlineAt: t.payout.correctionDeadlineAt || null,
          correctionReason: t.payout.correctionReason || '',
          transferredToRunnerUp: Boolean(t.payout.transferredToRunnerUp),
          activeClaimantId: t.payout.activeClaimantId || null,
          isGuardianAccount: Boolean(t.payout.isGuardianAccount),
          proofNote: t.payout.proofNote || '',
          submittedAt: t.payout.submittedAt || null,
          paidAt: t.payout.paidAt || null
        }
      : {
          status: 'unpaid',
          feedbackStatus: 'pending',
          feedbackExemptReason: '',
          feedbackExemptedAt: null,
          feedbackRemindersSent: [],
          readyToPay: false,
          methodType: null,
          providerName: null,
          accountMasked: null,
          nameMatches: null,
          claimDeadlineAt: null,
          claimExpiresAt: null,
          correctionDeadlineAt: null,
          correctionReason: '',
          transferredToRunnerUp: false,
          activeClaimantId: null,
          isGuardianAccount: false,
          proofNote: '',
          submittedAt: null,
          paidAt: null
        };

    const actCount = activeParticipantCount(t);

    return {
      code: t.code,
      title: t.title,
      hostName: t.hostName,
      gameId: t.gameId,
      gameName: TOURNAMENT_GAMES[t.gameId] || t.gameId,
      format: t.format,
      visibility: t.visibility,
      status: t.status,
      version: Number(t.version) || 1,
      minPlayers: t.minPlayers || 2,
      maxPlayers: t.maxPlayers,
      isFull: actCount >= t.maxPlayers,
      waitlistCount: (t.waitlist || []).length,
      tableSize: t.tableSize,
      totalRounds: t.totalRounds,
      scheduleText: t.scheduleText || '',
      scheduleMode: t.scheduleMode || 'auto_advance',
      checkinDelaySecs: Number(t.checkinDelaySecs) || 0,
      checkinToleranceSecs: Number(t.checkinToleranceSecs) || 600,
      chessFormat: t.chessFormat || 'bo3_semi_final',
      chessTimeControl: t.chessTimeControl || '10+5',
      pausedAt: t.pausedAt || null,
      pauseReason: t.pauseReason || '',
      noChampion: Boolean(t.noChampion),
      cancelReason: t.cancelReason || '',
      prize: t.prize,
      prizeSource: t.prizeSource || 'Dana Penyelenggara',
      prizeReady: t.prizeReady !== false,
      disputeWindowHours: Number.isFinite(t.disputeWindowHours) ? t.disputeWindowHours : 24,
      disputeWindowEndsAt: t.disputeWindowEndsAt || null,
      tier: t.tier || 1,
      nextTournamentCode: t.nextTournamentCode || null,
      feedbackRequired: Boolean(t.feedbackRequired),
      rules: t.rules,
      drawCommitHash: hideDraftBracket ? null : t.drawCommitHash || null,
      drawSeedReveal: revealSeedStatuses.has(t.status) ? t.drawSeedReveal || null : null,
      participantCount: actCount,
      pendingHoldCount: (t.pendingRegistrations || []).length,
      participants: t.participants.map((p) => {
        const displayName = participantDisplay(p);
        const canSeeSelf = p.id === viewerParticipantId;
        const canSeePrivate = isHost || canSeeSelf;
        return {
          id: p.id,
          name: displayName,
          displayName,
          fullName: canSeePrivate ? p.fullName || p.name : null,
          email: canSeePrivate ? p.email || null : null,
          whatsapp: canSeePrivate ? p.whatsapp || null : null,
          contact: canSeePrivate ? p.contact || null : null,
          ipFlag: Boolean(isHost && p.ipHash && (ipCounts.get(p.ipHash) || 0) > 1),
          seed: hideDraftBracket ? null : p.seed || null,
          autoAdvanceRound: hideDraftBracket ? null : p.autoAdvanceRound || null,
          eliminatedRoundName: p.eliminatedRoundName || null,
          status: p.status || 'registered',
          points: p.points || 0,
          wins: p.wins || 0,
          losses: p.losses || 0,
          matchesPlayed: p.matchesPlayed || 0,
          joinedAt: p.joinedAt
        };
      }),
      standings: buildSortedStandings(t),
      matches: hideDraftBracket
        ? []
        : t.matches.map((m) => ({
            ...m,
            playerIds: m.playerIds.slice(),
            sourceMatchIds: Array.isArray(m.sourceMatchIds) ? m.sourceMatchIds.slice() : [],
            slotEmpty: Array.isArray(m.slotEmpty) ? m.slotEmpty.slice() : [false, false],
            checkedInPlayerIds: Array.isArray(m.checkedInPlayerIds) ? m.checkedInPlayerIds.slice() : [],
            placements: Array.isArray(m.placements) ? m.placements.slice() : [],
            reportedByPlayerIds: Array.isArray(m.reportedByPlayerIds) ? m.reportedByPlayerIds.slice() : [],
            pendingReport: m.pendingReport ? { ...m.pendingReport } : null,
            dispute: m.dispute ? { ...m.dispute } : null
          })),
      bracketSummary: hideDraftBracket ? null : buildBracketSummary(t),
      reports: isHost
        ? (t.reports || []).slice()
        : viewerParticipantId
          ? (t.reports || []).filter((r) => r.reporterId === viewerParticipantId)
          : [],
      payout: payoutPublic,
      auditLog: isHost ? (t.auditLog || []).slice(-60) : [],
      championId: t.championId,
      runnerUpId: t.runnerUpId,
      thirdPlaceId: t.thirdPlaceId,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
      startedAt: t.startedAt,
      finishedAt: t.finishedAt
    };
  }

  function serializeSummary(t) {
    prunePending(t);
    const actCount = activeParticipantCount(t);
    return {
      code: t.code,
      title: t.title,
      hostName: t.hostName,
      gameId: t.gameId,
      gameName: TOURNAMENT_GAMES[t.gameId] || t.gameId,
      format: t.format,
      visibility: t.visibility,
      status: t.status,
      minPlayers: t.minPlayers || 2,
      maxPlayers: t.maxPlayers,
      isFull: actCount >= t.maxPlayers,
      waitlistCount: (t.waitlist || []).length,
      tableSize: t.tableSize,
      totalRounds: t.totalRounds,
      scheduleText: t.scheduleText || '',
      scheduleMode: t.scheduleMode || 'auto_advance',
      prize: t.prize,
      prizeReady: t.prizeReady !== false,
      participantCount: actCount,
      pendingHoldCount: (t.pendingRegistrations || []).length,
      noChampion: Boolean(t.noChampion),
      championId: t.championId,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt
    };
  }

  function listPublic({ gameId = '', status = '' } = {}) {
    const cleanGame = typeof gameId === 'string' ? gameId.trim().toLowerCase() : '';
    const cleanStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
    const publicItems = Array.from(tournaments.values()).filter((t) => t.visibility === 'public');

    const gameCounts = new Map();
    for (const t of publicItems) {
      gameCounts.set(t.gameId, (gameCounts.get(t.gameId) || 0) + 1);
    }
    const availableGames = Array.from(gameCounts.entries()).map(([id, count]) => ({
      id,
      name: TOURNAMENT_GAMES[id] || id,
      count
    }));

    const rank = (s) => {
      if (s === 'registration') return 0;
      if (['registration_closed', 'bracket_draft', 'bracket_published'].includes(s)) return 1;
      if (s === 'active' || s === 'paused') return 2;
      if (['dispute_window', 'payout_pending', 'finished'].includes(s)) return 3;
      return 4;
    };

    const filtered = publicItems
      .filter((t) => (!cleanGame || t.gameId === cleanGame) && (!cleanStatus || t.status === cleanStatus))
      .sort((a, b) => {
        const rDiff = rank(a.status) - rank(b.status);
        if (rDiff !== 0) return rDiff;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      })
      .map(serializeSummary);

    return { tournaments: filtered, availableGames };
  }

  function createTournament(input = {}) {
    const textFields = [
      input.title,
      input.hostName,
      input.prize,
      input.prizeSource,
      input.scheduleText,
      input.rules
    ];
    if (textFields.some((val) => typeof val === 'string' && containsDangerousCodePattern(val))) {
      return makeError(400, 'INVALID_INPUT', 'Input mengandung pola kode atau skrip yang tidak diizinkan.');
    }

    const rawTitle = typeof input.title === 'string' ? stripControlChars(input.title).slice(0, 60) : '';
    if (rawTitle && rawTitle.length < 3) {
      return makeError(400, 'INVALID_TITLE', 'Nama turnamen minimal 3 karakter.');
    }
    const title = rawTitle || 'Piala Santai Catur 10K';
    const hostName = sanitizeField(input.hostName, 'Panitia', 24);
    const prize = sanitizeField(input.prize, 'Rp 10.000', 60);
    const prizeSource = sanitizeField(input.prizeSource, 'Dana Penyelenggara', 60);
    const scheduleText = sanitizeField(input.scheduleText, '', 80);
    const rules = sanitizeField(input.rules, '', 280);
    const prizeReady = input.prizeReady === undefined ? true : Boolean(input.prizeReady);
    const rawDisputeHours = Number(input.disputeWindowHours);
    const disputeWindowHours = Number.isFinite(rawDisputeHours)
      ? Math.max(0, Math.min(72, Math.round(rawDisputeHours)))
      : 24;

    const gameId = typeof input.gameId === 'string' ? input.gameId.trim().toLowerCase() : 'catur';
    if (!ALLOWED_GAME_IDS.has(gameId)) {
      return makeError(400, 'INVALID_GAME', 'Pilihan game turnamen tidak valid.');
    }

    let format = input.format === 'points' ? 'points' : 'bracket';
    if (gameId === 'catur' || gameId === 'urut-kilat') format = 'bracket';

    const rawMax = Number(input.maxPlayers);
    let maxPlayers = 8;
    let tableSize = 2;
    let totalRounds = 1;

    if (format === 'bracket') {
      maxPlayers = Number.isFinite(rawMax) ? Math.max(2, Math.min(32, Math.round(rawMax))) : 8;
      tableSize = 2;
      totalRounds = Math.ceil(Math.log2(maxPlayers));
    } else {
      maxPlayers = Number.isFinite(rawMax) ? Math.max(4, Math.min(32, Math.round(rawMax))) : 8;
      const rawTableSize = Number(input.tableSize);
      tableSize = Number.isFinite(rawTableSize) ? Math.max(2, Math.min(4, Math.round(rawTableSize))) : 4;
      const rawRounds = Number(input.totalRounds);
      totalRounds = Number.isFinite(rawRounds) ? Math.max(1, Math.min(3, Math.round(rawRounds))) : 2;
    }

    const rawMin = Number(input.minPlayers);
    const minPlayers = Number.isFinite(rawMin)
      ? Math.max(2, Math.min(maxPlayers, Math.round(rawMin)))
      : Math.min(4, maxPlayers);

    const visibility = input.visibility === 'private' ? 'private' : 'public';
    const scheduleMode = input.scheduleMode === 'synchronized' ? 'synchronized' : 'auto_advance';
    const rawDelay = Number(input.checkinDelaySecs);
    const checkinDelaySecs = Number.isFinite(rawDelay) ? Math.max(0, Math.min(1800, Math.round(rawDelay))) : 0;
    const rawTol = Number(input.checkinToleranceSecs);
    const checkinToleranceSecs = Number.isFinite(rawTol) ? Math.max(60, Math.min(3600, Math.round(rawTol))) : 600;
    const chessFormat = ['bo1', 'bo3', 'bo3_semi_final'].includes(input.chessFormat)
      ? input.chessFormat
      : 'bo3_semi_final';
    const chessTimeControl = input.chessTimeControl === '5+3' ? '5+3' : '10+5';

    evictIfNeeded();
    const code = generateCode();
    if (!code) {
      return makeError(500, 'CODE_GEN_FAILED', 'Gagal membuat kode turnamen baru.');
    }

    const hostToken = crypto.randomBytes(16).toString('hex');
    const now = Date.now();
    const tournament = {
      code,
      hostToken,
      title,
      hostName,
      gameId,
      format,
      visibility,
      status: 'registration',
      version: 1,
      minPlayers,
      maxPlayers,
      tableSize,
      totalRounds,
      scheduleText,
      scheduleMode,
      checkinDelaySecs,
      checkinToleranceSecs,
      roundSchedules: {},
      chessFormat,
      chessTimeControl,
      pausedAt: null,
      pauseReason: '',
      statusBeforePause: null,
      noChampion: false,
      cancelReason: '',
      prize,
      prizeSource,
      prizeReady,
      disputeWindowHours,
      disputeWindowEndsAt: null,
      tier: 1,
      nextTournamentCode: null,
      feedbackRequired: input.feedbackRequired === undefined ? true : Boolean(input.feedbackRequired),
      rules,
      drawCommitHash: null,
      drawSeedReveal: null,
      pendingRegistrations: [],
      waitlist: [],
      participants: [],
      matches: [],
      reports: [],
      participantFeedbackLog: [],
      surveyTokens: [],
      surveysDispatchedAt: null,
      payout: {
        status: 'unpaid',
        feedbackStatus: 'pending',
        feedbackExemptReason: '',
        feedbackExemptedAt: null,
        feedbackRemindersSent: [],
        methodType: null,
        providerName: null,
        accountMasked: null,
        accountEncrypted: null,
        accountHash: null,
        accountName: null,
        nameMatches: null,
        claimTokenHash: null,
        claimExpiresAt: null,
        claimDeadlineAt: null,
        correctionDeadlineAt: null,
        correctionReason: '',
        transferredToRunnerUp: false,
        activeClaimantId: null,
        isGuardianAccount: false,
        guardianName: null,
        guardianRelation: null,
        guardianConsent: false,
        proofNote: '',
        submittedAt: null,
        paidAt: null
      },
      payoutAccountHashes: [],
      accessResendLog: {},
      auditLog: [],
      championId: null,
      runnerUpId: null,
      thirdPlaceId: null,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null
    };
    appendAudit(tournament, 'CREATE_TOURNAMENT', `${title} (${TOURNAMENT_GAMES[gameId]})`);
    tournaments.set(code, tournament);
    persistToDisk();

    return {
      ok: true,
      status: 201,
      code,
      hostToken,
      tournament: serializeTournament(tournament, { isHost: true })
    };
  }

  const pendingEmailPromises = [];

  function queueEmailPromise(p) {
    if (!p || typeof p.then !== 'function') return;
    pendingEmailPromises.push(p);
    p.catch(() => {}).finally(() => {
      const idx = pendingEmailPromises.indexOf(p);
      if (idx >= 0) pendingEmailPromises.splice(idx, 1);
    });
  }

  async function flushPendingEmails() {
    while (pendingEmailPromises.length > 0) {
      await Promise.allSettled(pendingEmailPromises.slice());
    }
  }

  function hasWinnerFeedbackForParticipant(t, participantId) {
    if (!participantId || !Array.isArray(t.participantFeedbackLog)) return false;
    return t.participantFeedbackLog.some(
      (entry) => entry.sourceType === 'winner_claim' && entry.participantId === participantId
    );
  }

  function computePayoutReadyToPay(t) {
    const p = t.payout || {};
    const hasPayoutData =
      Boolean(p.accountEncrypted) &&
      ['payout_submitted', 'claim_complete', 'submitted'].includes(p.status);
    if (!hasPayoutData) return false;
    if (!t.feedbackRequired) return true;
    return p.feedbackStatus === 'submitted' || p.feedbackStatus === 'exempted';
  }

  function isClaimTokenValidForTournament(t, claimToken) {
    if (!t?.payout?.claimTokenHash || !claimToken) return false;
    if (!timingSafeMatch(t.payout.claimTokenHash, sha256Hex(String(claimToken).trim()))) return false;
    const now = Date.now();
    if (t.payout.status === 'correction_requested') {
      if (t.payout.correctionDeadlineAt && t.payout.correctionDeadlineAt < now) return false;
    } else {
      if (t.payout.claimDeadlineAt && t.payout.claimDeadlineAt < now) return false;
      if (t.payout.claimExpiresAt && t.payout.claimExpiresAt < now) return false;
    }
    return true;
  }

  function buildViewerFeedback(t, viewerParticipantId, claimTokenValid = false) {
    const claimantId = t.payout?.activeClaimantId || t.championId || null;
    const effectiveViewerId = viewerParticipantId || (claimTokenValid ? claimantId : null);
    if (!effectiveViewerId) return null;

    const logs = Array.isArray(t.participantFeedbackLog) ? t.participantFeedbackLog : [];
    const postMatchSubmitted = logs.some(
      (entry) => entry.sourceType === 'participant_post_match' && entry.participantId === effectiveViewerId
    );
    const winnerClaimSubmitted = hasWinnerFeedbackForParticipant(t, effectiveViewerId);
    const winnerClaimExempted =
      claimantId === effectiveViewerId && t.payout?.feedbackStatus === 'exempted';
    const surveySubmitted = logs.some(
      (entry) => entry.sourceType === 'participant_survey' && entry.participantId === effectiveViewerId
    );

    const participant = t.participants.find((p) => p.id === effectiveViewerId);
    const completedMatches = (t.matches || []).filter(
      (m) =>
        m.status === 'completed' &&
        Array.isArray(m.playerIds) &&
        m.playerIds.includes(effectiveViewerId)
    );
    const lastCompletedMatch =
      completedMatches.length > 0 ? completedMatches[completedMatches.length - 1] : null;
    const isChampionOrClaimant =
      effectiveViewerId === t.championId || effectiveViewerId === t.payout?.activeClaimantId;
    const isTournamentEnded = ['dispute_window', 'payout_pending', 'finished'].includes(t.status);
    const isParticipantDone =
      participant && ['eliminated', 'wo', 'dq'].includes(participant.status);
    const eligibleForPostMatch = Boolean(
      !isChampionOrClaimant &&
        !postMatchSubmitted &&
        lastCompletedMatch &&
        (isParticipantDone || isTournamentEnded)
    );

    return {
      postMatchSubmitted,
      winnerClaimSubmitted,
      winnerClaimExempted,
      surveySubmitted,
      eligibleForPostMatch,
      lastCompletedMatchId: lastCompletedMatch ? lastCompletedMatch.id : null
    };
  }

  function ensureSurveyTokensLocked(t, now = Date.now()) {
    if (t.surveysDispatchedAt) return;
    t.surveysDispatchedAt = now;
    if (!Array.isArray(t.surveyTokens)) t.surveyTokens = [];
    for (const p of t.participants || []) {
      if (p.status === 'withdrawn' || p.id === t.championId) continue;
      const rawToken = crypto.randomBytes(18).toString('hex');
      t.surveyTokens.push({
        tokenHash: sha256Hex(rawToken),
        participantId: p.id,
        displayName: participantDisplay(p),
        usedAt: null,
        createdAt: now
      });
      if (emailService?.sendTournamentSurveyEmail && p.email) {
        queueEmailPromise(
          emailService.sendTournamentSurveyEmail({
            to: p.email,
            displayName: participantDisplay(p),
            tournamentTitle: t.title,
            tournamentCode: t.code,
            surveyToken: rawToken
          })
        );
      }
    }
  }

  function getTournament(rawCode, tokens = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    const viewer = resolveViewer(t, tokens);
    const claimTokenValid = isClaimTokenValidForTournament(t, tokens.claimToken || '');
    const viewerFeedback = buildViewerFeedback(t, viewer.viewerParticipantId, claimTokenValid);
    return {
      ok: true,
      status: 200,
      isHost: viewer.isHost,
      viewerParticipantId: viewer.viewerParticipantId,
      claimTokenValid,
      viewerFeedback,
      tournament: serializeTournament(t, viewer)
    };
  }

  function validateRegistrationProfile(
    { fullName, displayName, email, whatsapp, ageConfirmed, rulesAccepted, feedbackAccepted },
    existingNames = [],
    { feedbackRequired = true } = {}
  ) {
    if (
      [fullName, displayName, email, whatsapp].some(
        (v) => typeof v === 'string' && containsDangerousCodePattern(v)
      )
    ) {
      return makeError(400, 'INVALID_INPUT', 'Input mengandung pola kode atau skrip yang tidak diizinkan.');
    }
    if (!ageConfirmed) {
      return makeError(400, 'AGE_REQUIRED', 'Konfirmasi usia 18+ atau izin orang tua/wali wajib dicentang.');
    }
    if (!rulesAccepted) {
      return makeError(400, 'RULES_REQUIRED', 'Persetujuan aturan turnamen dan kebijakan privasi wajib dicentang.');
    }
    if (feedbackRequired && !feedbackAccepted) {
      return makeError(400, 'FEEDBACK_ACK_REQUIRED', 'Konfirmasi kewajiban masukan pemenang wajib dicentang sebelum mendaftar.');
    }

    const rawFullName = stripControlChars(typeof fullName === 'string' ? fullName : '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/^[A-Za-z]+(?:\s[A-Za-z]+)*$/.test(rawFullName) || rawFullName.length < 3 || rawFullName.length > 60) {
      return makeError(400, 'INVALID_FULL_NAME', 'Nama lengkap hanya boleh berisi huruf dan spasi (3-60 karakter).');
    }

    const rawDisplay = sanitizeChatText(typeof displayName === 'string' ? displayName : '')
      .replace(/\u2014/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    if (rawDisplay && (!/^[A-Za-z]+(?:\s[A-Za-z]+)*$/.test(rawDisplay) || rawDisplay.length < 2 || rawDisplay.length > 24)) {
      return makeError(400, 'INVALID_DISPLAY_NAME', 'Nama tampilan hanya boleh berisi huruf dan spasi (2-24 karakter).');
    }
    const cleanDisplay = rawDisplay || defaultDisplayName(rawFullName, existingNames);
    if (cleanDisplay.length < 2) {
      return makeError(400, 'INVALID_DISPLAY_NAME', 'Nama tampilan minimal 2 karakter.');
    }
    if (containsImpersonationOrUrl(cleanDisplay)) {
      return makeError(400, 'DISPLAY_NAME_BLOCKED', 'Nama tampilan tidak boleh memakai kata admin/panitia/resmi atau tautan.');
    }

    const parsedEmail = normalizeEmail(email);
    if (!parsedEmail) {
      return makeError(400, 'INVALID_EMAIL', 'Format alamat email tidak valid.');
    }
    if (DISPOSABLE_EMAIL_DOMAINS.has(parsedEmail.domain)) {
      return makeError(400, 'DISPOSABLE_EMAIL_BLOCKED', 'Domain email sementara/sekali-pakai tidak diizinkan. Gunakan email utama kamu.');
    }

    const rawWa = stripControlChars(typeof whatsapp === 'string' ? whatsapp : '').trim();
    if (rawWa && (!/^[0-9]+$/.test(rawWa) || !isValidIndonesianPhoneDigits(rawWa))) {
      return makeError(400, 'INVALID_WHATSAPP', 'Nomor WhatsApp harus nomor ponsel Indonesia valid (08... / 628..., 10-14 digit).');
    }

    return {
      ok: true,
      fullName: rawFullName,
      displayName: cleanDisplay,
      emailRaw: parsedEmail.raw,
      normalizedEmail: parsedEmail.normalized,
      whatsapp: rawWa
    };
  }

  async function requestRegistrationOtp(rawCode, input = {}, clientIp = '') {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (t.status !== 'registration') {
      return makeError(409, 'REGISTRATION_CLOSED', 'Pendaftaran turnamen sudah ditutup.');
    }

    const existingNames = t.participants
      .filter((p) => p.status !== 'withdrawn')
      .map((p) => participantDisplay(p));
    const profile = validateRegistrationProfile(input, existingNames, {
      feedbackRequired: Boolean(t.feedbackRequired)
    });
    if (!profile.ok) return profile;

    prunePending(t);

    if (t.participants.some((p) => p.status !== 'withdrawn' && p.normalizedEmail && p.normalizedEmail === profile.normalizedEmail)) {
      return makeError(
        409,
        'EMAIL_ALREADY_REGISTERED',
        'Email ini sudah terdaftar di turnamen ini. Gunakan Kode Peserta atau Magic Link dari email konfirmasi.'
      );
    }
    if (t.waitlist.some((w) => w.normalizedEmail === profile.normalizedEmail)) {
      return makeError(409, 'ALREADY_IN_WAITLIST', 'Email ini sudah berada di daftar tunggu turnamen ini.');
    }

    if (
      t.participants.some(
        (p) => p.status !== 'withdrawn' && participantDisplay(p).toLowerCase() === profile.displayName.toLowerCase()
      )
    ) {
      return makeError(409, 'DUPLICATE_NAME', `Nama tampilan "${profile.displayName}" sudah dipakai peserta lain.`);
    }

    const existingPendingIdx = t.pendingRegistrations.findIndex(
      (item) => item.normalizedEmail === profile.normalizedEmail
    );
    const now = Date.now();
    if (existingPendingIdx >= 0 && t.pendingRegistrations[existingPendingIdx].resendAvailableAt > now) {
      const waitSecs = Math.ceil((t.pendingRegistrations[existingPendingIdx].resendAvailableAt - now) / 1000);
      return makeError(429, 'OTP_COOLDOWN', `Tunggu ${waitSecs} detik sebelum meminta kode OTP baru.`);
    }

    const actCount = activeParticipantCount(t);
    const joiningWaitlist = actCount >= t.maxPlayers && Boolean(input.joinWaitlist);
    if (actCount >= t.maxPlayers && !input.joinWaitlist) {
      return makeError(
        409,
        'TOURNAMENT_FULL',
        `Kuota turnamen penuh (${t.maxPlayers} peserta). Anda dapat mendaftar ke Daftar Tunggu.`
      );
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const pendingId = `pend_${crypto.randomBytes(6).toString('hex')}`;
    const ipHash = clientIp ? sha256Hex(clientIp).slice(0, 16) : '';

    const pendingEntry = {
      pendingId,
      fullName: profile.fullName,
      displayName: profile.displayName,
      email: profile.emailRaw,
      normalizedEmail: profile.normalizedEmail,
      whatsapp: profile.whatsapp,
      ipHash,
      otpHash: sha256Hex(otp),
      otpAttempts: 0,
      otpExpiresAt: now + OTP_EXPIRY_MS,
      holdExpiresAt: now + HOLD_EXPIRY_MS,
      resendAvailableAt: now + RESEND_COOLDOWN_MS,
      joiningWaitlist,
      createdAt: now
    };

    if (existingPendingIdx >= 0) {
      t.pendingRegistrations.splice(existingPendingIdx, 1, pendingEntry);
    } else {
      t.pendingRegistrations.push(pendingEntry);
    }
    t.updatedAt = now;
    persistToDisk();

    if (emailService) {
      const sent = await emailService.sendOtpEmail({
        to: profile.emailRaw,
        fullName: profile.fullName,
        tournamentTitle: t.title,
        tournamentCode: t.code,
        otp,
        expiresMinutes: 10
      });
      if (!sent.ok) {
        return makeError(502, 'EMAIL_DELIVERY_FAILED', sent.error || 'Gagal mengirim email OTP.');
      }
    }

    return {
      ok: true,
      status: 201,
      pendingId,
      maskedEmail: maskEmail(profile.emailRaw),
      expiresInSecs: Math.floor(OTP_EXPIRY_MS / 1000),
      resendAfterSecs: Math.floor(RESEND_COOLDOWN_MS / 1000),
      willWaitlist: joiningWaitlist
    };
  }

  async function resendRegistrationOtp(rawCode, { pendingId = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (t.status !== 'registration') return makeError(409, 'REGISTRATION_CLOSED', 'Pendaftaran turnamen sudah ditutup.');
    prunePending(t);
    const entry = t.pendingRegistrations.find((item) => item.pendingId === String(pendingId || '').trim());
    if (!entry) {
      return makeError(404, 'PENDING_NOT_FOUND', 'Sesi OTP tidak ditemukan atau sudah kedaluwarsa. Silakan daftar ulang.');
    }

    const now = Date.now();
    if (entry.resendAvailableAt > now) {
      const waitSecs = Math.ceil((entry.resendAvailableAt - now) / 1000);
      return makeError(429, 'OTP_COOLDOWN', `Tunggu ${waitSecs} detik sebelum kirim ulang OTP.`);
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    entry.otpHash = sha256Hex(otp);
    entry.otpAttempts = 0;
    entry.otpExpiresAt = now + OTP_EXPIRY_MS;
    entry.holdExpiresAt = now + HOLD_EXPIRY_MS;
    entry.resendAvailableAt = now + RESEND_COOLDOWN_MS;
    t.updatedAt = now;
    persistToDisk();

    if (emailService) {
      const sent = await emailService.sendOtpEmail({
        to: entry.email,
        fullName: entry.fullName,
        tournamentTitle: t.title,
        tournamentCode: t.code,
        otp,
        expiresMinutes: 10
      });
      if (!sent.ok) {
        return makeError(502, 'EMAIL_DELIVERY_FAILED', sent.error || 'Gagal mengirim ulang email OTP.');
      }
    }

    return {
      ok: true,
      status: 200,
      maskedEmail: maskEmail(entry.email),
      resendAfterSecs: Math.floor(RESEND_COOLDOWN_MS / 1000)
    };
  }

  async function verifyRegistrationOtp(rawCode, { pendingId = '', otp = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (t.status !== 'registration') return makeError(409, 'REGISTRATION_CLOSED', 'Pendaftaran turnamen sudah ditutup.');
    prunePending(t);
    const idx = t.pendingRegistrations.findIndex((item) => item.pendingId === String(pendingId || '').trim());
    if (idx === -1) {
      return makeError(404, 'PENDING_NOT_FOUND', 'Sesi verifikasi kedaluwarsa. Silakan ulangi pendaftaran.');
    }

    const entry = t.pendingRegistrations[idx];
    const now = Date.now();
    if (entry.otpExpiresAt < now) {
      return makeError(400, 'OTP_EXPIRED', 'Kode OTP sudah kedaluwarsa. Klik Kirim Ulang OTP.');
    }
    if (entry.otpAttempts >= 5) {
      t.pendingRegistrations.splice(idx, 1);
      persistToDisk();
      return makeError(429, 'OTP_TOO_MANY_ATTEMPTS', 'Terlalu banyak percobaan OTP salah. Silakan daftar ulang.');
    }

    const cleanOtp = String(otp || '').replace(/\D/g, '');
    if (cleanOtp.length !== 6 || !timingSafeMatch(entry.otpHash, sha256Hex(cleanOtp))) {
      entry.otpAttempts += 1;
      t.updatedAt = now;
      persistToDisk();
      const left = Math.max(0, 5 - entry.otpAttempts);
      return makeError(400, 'OTP_INVALID', `Kode OTP salah. Sisa percobaan: ${left}.`);
    }

    t.pendingRegistrations.splice(idx, 1);
    const actCount = activeParticipantCount(t);

    if (actCount >= t.maxPlayers) {
      const wid = `wl_${crypto.randomBytes(6).toString('hex')}`;
      t.waitlist.push({
        id: wid,
        fullName: entry.fullName,
        displayName: entry.displayName,
        email: entry.email,
        normalizedEmail: entry.normalizedEmail,
        whatsapp: entry.whatsapp,
        ipHash: entry.ipHash,
        verifiedAt: now
      });
      const waitlistPosition = t.waitlist.length;
      appendAudit(t, 'WAITLIST_VERIFIED', `${entry.displayName} (#${waitlistPosition})`);
      bumpVersion(t);
      persistToDisk();

      if (emailService?.sendWaitlistConfirmedEmail) {
        await emailService.sendWaitlistConfirmedEmail({
          to: entry.email,
          displayName: entry.displayName,
          tournamentTitle: t.title,
          tournamentCode: t.code,
          position: waitlistPosition
        });
      }

      return {
        ok: true,
        status: 201,
        waitlisted: true,
        waitlistPosition,
        participantId: wid,
        participantCode: '',
        playerToken: '',
        tournament: serializeTournament(t, { isHost: false })
      };
    }

    const participantId = `tp_${crypto.randomBytes(6).toString('hex')}`;
    const playerToken = crypto.randomBytes(16).toString('hex');
    const participantCode = generateParticipantCode(t);
    const magicToken = crypto.randomBytes(16).toString('hex');

    t.participants.push({
      id: participantId,
      token: playerToken,
      extraTokens: [],
      participantCode,
      magicToken,
      magicExpiresAt: now + MAGIC_LINK_EXPIRY_MS,
      magicUsed: false,
      name: entry.displayName,
      displayName: entry.displayName,
      fullName: entry.fullName,
      email: entry.email,
      normalizedEmail: entry.normalizedEmail,
      whatsapp: entry.whatsapp,
      contact: '',
      ipHash: entry.ipHash,
      seed: null,
      autoAdvanceRound: null,
      eliminatedRoundName: null,
      status: 'registered',
      points: 0,
      wins: 0,
      losses: 0,
      matchesPlayed: 0,
      joinedAt: now
    });
    appendAudit(t, 'PARTICIPANT_VERIFIED', `${entry.displayName} (${maskEmail(entry.email)})`);
    bumpVersion(t);
    persistToDisk();

    if (emailService) {
      await emailService.sendRegistrationConfirmedEmail({
        to: entry.email,
        fullName: entry.fullName,
        displayName: entry.displayName,
        tournamentTitle: t.title,
        tournamentCode: t.code,
        participantCode,
        magicToken,
        scheduleText: t.scheduleText,
        prize: t.prize,
        rules: t.rules
      });
    }

    return {
      ok: true,
      status: 201,
      waitlisted: false,
      waitlistPosition: null,
      participantId,
      participantCode,
      playerToken,
      tournament: serializeTournament(t, { isHost: false, viewerParticipantId: participantId })
    };
  }

  function authByCode(rawCode, { participantCode = '', email = '', magicToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');

    const cleanPCode = normalizeCode(participantCode);
    const cleanMagic = String(magicToken || '').trim();
    const parsedEmail = email ? normalizeEmail(email) : null;
    const now = Date.now();

    let matched = null;
    let issuedToken = '';

    if (cleanMagic) {
      matched = t.participants.find((p) => p.magicToken && timingSafeMatch(p.magicToken, cleanMagic));
      if (!matched) {
        return makeError(401, 'INVALID_MAGIC_LINK', 'Tautan masuk sudah terpakai atau kedaluwarsa.');
      }
      if (matched.magicUsed || (matched.magicExpiresAt && now > matched.magicExpiresAt)) {
        return makeError(401, 'INVALID_MAGIC_LINK', 'Tautan masuk sudah terpakai atau kedaluwarsa.');
      }
      matched.magicUsed = true;
      issuedToken = crypto.randomBytes(16).toString('hex');
      if (!Array.isArray(matched.extraTokens)) matched.extraTokens = [];
      matched.extraTokens.push(issuedToken);
      if (matched.extraTokens.length > 6) matched.extraTokens = matched.extraTokens.slice(-6);
      t.updatedAt = now;
      persistToDisk();
    } else if (cleanPCode) {
      matched = t.participants.find((p) => p.participantCode && timingSafeMatch(p.participantCode, cleanPCode));
      if (!matched) {
        return makeError(401, 'INVALID_PARTICIPANT_CODE', 'Kode Peserta atau Email tidak cocok.');
      }
      if (matched.normalizedEmail && parsedEmail && matched.normalizedEmail !== parsedEmail.normalized) {
        return makeError(401, 'INVALID_PARTICIPANT_CODE', 'Kode Peserta atau Email tidak cocok.');
      }
      issuedToken = crypto.randomBytes(16).toString('hex');
      if (!Array.isArray(matched.extraTokens)) matched.extraTokens = [];
      matched.extraTokens.push(issuedToken);
      if (matched.extraTokens.length > 6) matched.extraTokens = matched.extraTokens.slice(-6);
      t.updatedAt = now;
      persistToDisk();
    } else {
      return makeError(401, 'INVALID_PARTICIPANT_CODE', 'Masukkan Kode Peserta atau Magic Link.');
    }

    return {
      ok: true,
      status: 200,
      participantId: matched.id,
      playerToken: issuedToken || matched.token,
      displayName: participantDisplay(matched),
      tournament: serializeTournament(t, { isHost: false, viewerParticipantId: matched.id })
    };
  }

  async function resendParticipantAccess(rawCode, { email = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    const parsed = normalizeEmail(email);
    if (!parsed) return makeError(400, 'INVALID_EMAIL', 'Masukkan alamat email yang valid.');

    const now = Date.now();
    const recent = (t.accessResendLog[parsed.normalized] || []).filter((ts) => now - ts < 3600_000);
    if (recent.length >= 3) {
      return makeError(429, 'RATE_LIMITED', 'Maksimal 3 kali kirim ulang akses per jam untuk email ini.');
    }

    const p = t.participants.find((item) => item.status !== 'withdrawn' && item.normalizedEmail === parsed.normalized);
    if (p) {
      const magicToken = crypto.randomBytes(16).toString('hex');
      p.magicToken = magicToken;
      p.magicUsed = false;
      p.magicExpiresAt = now + MAGIC_LINK_EXPIRY_MS;
      recent.push(now);
      t.accessResendLog[parsed.normalized] = recent;
      appendAudit(t, 'RESEND_PARTICIPANT_ACCESS', participantDisplay(p));
      t.updatedAt = now;
      persistToDisk();

      if (emailService?.sendResendAccessEmail) {
        await emailService.sendResendAccessEmail({
          to: p.email,
          displayName: participantDisplay(p),
          tournamentTitle: t.title,
          tournamentCode: t.code,
          participantCode: p.participantCode,
          magicToken
        });
      }
    }

    return {
      ok: true,
      status: 200,
      message: 'Jika email terdaftar pada turnamen ini, akses masuk baru telah dikirim.'
    };
  }

  function joinTournament(rawCode, input = {}, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(403, 'OTP_REQUIRED', 'Pendaftaran peserta wajib melalui verifikasi OTP email.');
    }
    if (t.status !== 'registration') return makeError(409, 'REGISTRATION_CLOSED', 'Pendaftaran turnamen sudah ditutup.');
    if (activeParticipantCount(t) >= t.maxPlayers) {
      return makeError(409, 'TOURNAMENT_FULL', `Kuota turnamen sudah penuh (${t.maxPlayers} peserta).`);
    }
    if (
      (typeof input.name === 'string' && containsDangerousCodePattern(input.name)) ||
      (typeof input.contact === 'string' && containsDangerousCodePattern(input.contact))
    ) {
      return makeError(400, 'INVALID_INPUT', 'Input mengandung pola kode atau skrip yang tidak diizinkan.');
    }

    const cleanName = sanitizeChatText(typeof input.name === 'string' ? input.name : '')
      .replace(/\u2014/g, '-')
      .slice(0, 24)
      .trim();
    if (!cleanName) return makeError(400, 'INVALID_NAME', 'Masukkan nama peserta terlebih dahulu.');
    if (t.participants.some((p) => p.status !== 'withdrawn' && participantDisplay(p).toLowerCase() === cleanName.toLowerCase())) {
      return makeError(409, 'DUPLICATE_NAME', `Nama "${cleanName}" sudah terdaftar di turnamen ini.`);
    }

    const participantId = `tp_${crypto.randomBytes(6).toString('hex')}`;
    const playerToken = crypto.randomBytes(16).toString('hex');
    const participantCode = generateParticipantCode(t);
    const magicToken = crypto.randomBytes(16).toString('hex');
    const now = Date.now();

    t.participants.push({
      id: participantId,
      token: playerToken,
      extraTokens: [],
      participantCode,
      magicToken,
      magicExpiresAt: now + MAGIC_LINK_EXPIRY_MS,
      magicUsed: false,
      name: cleanName,
      displayName: cleanName,
      fullName: sanitizeField(input.fullName, cleanName, 60),
      email: input.email ? String(input.email).trim().toLowerCase() : '',
      normalizedEmail: input.email ? normalizeEmail(input.email)?.normalized || '' : '',
      whatsapp: '',
      contact: sanitizeField(input.contact, '', 60),
      ipHash: '',
      seed: null,
      autoAdvanceRound: null,
      eliminatedRoundName: null,
      status: 'registered',
      points: 0,
      wins: 0,
      losses: 0,
      matchesPlayed: 0,
      joinedAt: now
    });
    appendAudit(t, 'ADMIN_ADD_PARTICIPANT', cleanName);
    bumpVersion(t);
    persistToDisk();

    return {
      ok: true,
      status: 201,
      participantId,
      participantCode,
      playerToken,
      tournament: serializeTournament(t, { isHost: true, viewerParticipantId: participantId })
    };
  }

  function applyParticipantForfeitLocked(t, pid, reason) {
    const m = t.matches.find(
      (item) => item.status !== 'completed' && Array.isArray(item.playerIds) && item.playerIds.includes(pid)
    );
    if (!m) return;
    if (t.format === 'bracket') {
      const opp = m.playerIds.find((id) => id && id !== pid) || null;
      finalizeMatchLocked(t, m.id, opp, [], reason, '', { kind: 'timer' });
    }
  }

  async function leaveTournament(rawCode, { participantId = '', hostToken = '', playerToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (['dispute_window', 'payout_pending', 'finished', 'cancelled'].includes(t.status)) {
      return makeError(409, 'ALREADY_FINISHED', 'Turnamen sudah selesai sehingga peserta tidak dapat mengundurkan diri.');
    }

    const viewer = resolveViewer(t, { hostToken, playerToken, adminKey: providedAdmin });
    const targetId = viewer.isHost
      ? String(participantId || '').trim() || viewer.viewerParticipantId
      : viewer.viewerParticipantId;

    if (!viewer.isHost && !viewer.viewerParticipantId) {
      return makeError(401, 'UNAUTHORIZED', 'Token peserta atau host tidak valid.');
    }
    if (!targetId) return makeError(400, 'MISSING_PARTICIPANT', 'Pilih peserta yang ingin mengundurkan diri.');
    if (!viewer.isHost && targetId !== viewer.viewerParticipantId) {
      return makeError(403, 'FORBIDDEN', 'Anda hanya bisa mengundurkan diri sendiri.');
    }

    const idx = t.participants.findIndex((p) => p.id === targetId);
    if (idx === -1) return makeError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan.');

    const now = Date.now();
    const target = t.participants[idx];
    const displayName = participantDisplay(target);

    if (['registration', 'registration_closed', 'bracket_draft'].includes(t.status)) {
      t.participants.splice(idx, 1);
      appendAudit(t, viewer.isHost ? 'ADMIN_REMOVE_PARTICIPANT' : 'PARTICIPANT_WITHDRAW', displayName);

      if (t.status === 'registration' && Array.isArray(t.waitlist) && t.waitlist.length > 0 && activeParticipantCount(t) < t.maxPlayers) {
        const wl = t.waitlist.shift();
        const existingNames = t.participants.filter((p) => p.status !== 'withdrawn').map((p) => participantDisplay(p));
        const finalDname = existingNames.some((n) => n.toLowerCase() === wl.displayName.toLowerCase())
          ? defaultDisplayName(wl.fullName, existingNames)
          : wl.displayName;
        const pidNew = `tp_${crypto.randomBytes(6).toString('hex')}`;
        const tokNew = crypto.randomBytes(16).toString('hex');
        const pcodeNew = generateParticipantCode(t);
        const magicNew = crypto.randomBytes(16).toString('hex');

        t.participants.push({
          id: pidNew,
          token: tokNew,
          extraTokens: [],
          participantCode: pcodeNew,
          magicToken: magicNew,
          magicExpiresAt: now + MAGIC_LINK_EXPIRY_MS,
          magicUsed: false,
          name: finalDname,
          displayName: finalDname,
          fullName: wl.fullName,
          email: wl.email,
          normalizedEmail: wl.normalizedEmail,
          whatsapp: wl.whatsapp,
          contact: '',
          ipHash: wl.ipHash,
          seed: null,
          autoAdvanceRound: null,
          eliminatedRoundName: null,
          status: 'registered',
          points: 0,
          wins: 0,
          losses: 0,
          matchesPlayed: 0,
          joinedAt: now
        });
        appendAudit(t, 'WAITLIST_PROMOTED', `${finalDname} naik dari daftar tunggu`);
        if (emailService && wl.email) {
          await emailService.sendRegistrationConfirmedEmail({
            to: wl.email,
            fullName: wl.fullName,
            displayName: finalDname,
            tournamentTitle: t.title,
            tournamentCode: t.code,
            participantCode: pcodeNew,
            magicToken: magicNew,
            scheduleText: t.scheduleText,
            prize: t.prize,
            rules: t.rules
          });
        }
      }
    } else {
      target.status = 'withdrawn';
      appendAudit(t, 'PARTICIPANT_WITHDRAW_WO', displayName);
      applyParticipantForfeitLocked(t, targetId, 'LAWAN_MUNDUR');
    }

    if (emailService?.sendGenericNoticeEmail && target.email) {
      await emailService.sendGenericNoticeEmail({
        to: target.email,
        displayName,
        tournamentTitle: t.title,
        tournamentCode: t.code,
        heading: 'Pengunduran Diri Tercatat',
        message: 'Kamu telah mengundurkan diri dari turnamen ini.',
        tag: 'withdraw'
      });
    }

    bumpVersion(t);
    persistToDisk();
    const nextViewer = resolveViewer(t, { hostToken, playerToken, adminKey: providedAdmin });
    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, nextViewer)
    };
  }

  async function closeRegistration(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat menutup pendaftaran.');
    }
    if (t.status !== 'registration') {
      return makeError(409, 'INVALID_STATUS', 'Pendaftaran turnamen sudah ditutup.');
    }
    if (activeParticipantCount(t) < t.minPlayers) {
      return makeError(400, 'NOT_ENOUGH_PLAYERS', `Minimal ${t.minPlayers} peserta terdaftar untuk menutup pendaftaran.`);
    }

    t.pendingRegistrations = [];
    t.status = 'registration_closed';
    const waitlistNotice = t.waitlist.splice(0, t.waitlist.length);
    appendAudit(t, 'CLOSE_REGISTRATION', `Pendaftaran ditutup (${activeParticipantCount(t)} peserta)`);
    bumpVersion(t);
    persistToDisk();

    if (emailService?.sendGenericNoticeEmail) {
      for (const wl of waitlistNotice) {
        if (!wl.email) continue;
        await emailService.sendGenericNoticeEmail({
          to: wl.email,
          displayName: wl.displayName,
          tournamentTitle: t.title,
          tournamentCode: t.code,
          heading: 'Pendaftaran Ditutup',
          message: 'Maaf, pendaftaran turnamen telah ditutup dan semua slot terisi penuh.',
          tag: 'waitlist_closed'
        });
      }
    }

    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function drawBracket(rawCode, { swapA = '', swapB = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat mengundi bagan.');
    }
    if (t.status !== 'registration_closed' && t.status !== 'bracket_draft') {
      return makeError(
        409,
        'INVALID_STEP_ORDER',
        t.status === 'registration'
          ? 'Tutup pendaftaran terlebih dahulu (Langkah 1) sebelum mengundi bagan.'
          : 'Bagan sudah diumumkan/terkunci sehingga tidak dapat diundi ulang.'
      );
    }

    const activeIds = t.participants.filter((p) => p.status !== 'withdrawn').map((p) => p.id);
    if (activeIds.length < t.minPlayers) {
      return makeError(409, 'BELOW_MINIMUM_PARTICIPANTS', `Minimal ${t.minPlayers} peserta dibutuhkan untuk mengundi bagan.`);
    }

    if (swapA && swapB && t.status === 'bracket_draft' && t.format === 'bracket') {
      const seededIds = t.participants
        .filter((p) => p.status !== 'withdrawn')
        .sort((a, b) => (a.seed || 999) - (b.seed || 999))
        .map((p) => p.id);
      const ia = seededIds.indexOf(swapA);
      const ib = seededIds.indexOf(swapB);
      if (ia === -1 || ib === -1) {
        return makeError(400, 'INVALID_SWAP', 'Peserta yang ditukar tidak ditemukan di bagan draft.');
      }
      const tmp = seededIds[ia];
      seededIds[ia] = seededIds[ib];
      seededIds[ib] = tmp;

      t.participants.forEach((p) => {
        p.seed = null;
        p.autoAdvanceRound = null;
        if (p.status === 'auto_advance') p.status = 'registered';
      });
      const built = buildBracketFromSeededIds(seededIds, t.gameId, t.chessFormat);
      t.matches = built.matches;
      t.totalRounds = built.totalRounds;
      seededIds.forEach((pid, idx) => {
        const p = t.participants.find((item) => item.id === pid);
        if (p) {
          p.seed = idx + 1;
          if (built.autoAdvanceMap.has(pid)) {
            p.autoAdvanceRound = built.autoAdvanceMap.get(pid);
            p.status = 'auto_advance';
          }
        }
      });
      appendAudit(t, 'SWAP_BRACKET_SEED', `${swapA} <-> ${swapB}`);
    } else {
      const seedReveal = crypto.randomBytes(16).toString('hex');
      const commitHash = sha256Hex(seedReveal);
      t.drawSeedReveal = seedReveal;
      t.drawCommitHash = commitHash;
      t.participants.forEach((p) => {
        p.seed = null;
        p.autoAdvanceRound = null;
        if (p.status === 'auto_advance') p.status = 'registered';
      });

      if (t.format === 'bracket') {
        const shuffled = shuffleArray(activeIds);
        const built = buildBracketFromSeededIds(shuffled, t.gameId, t.chessFormat);
        t.matches = built.matches;
        t.totalRounds = built.totalRounds;
        shuffled.forEach((pid, idx) => {
          const p = t.participants.find((item) => item.id === pid);
          if (p) {
            p.seed = idx + 1;
            if (built.autoAdvanceMap.has(pid)) {
              p.autoAdvanceRound = built.autoAdvanceMap.get(pid);
              p.status = 'auto_advance';
            }
          }
        });
      } else {
        const built = buildPointsMatches(activeIds, t.tableSize, t.totalRounds);
        t.matches = built.matches;
        t.totalRounds = built.totalRounds;
      }
      const actionLabel = t.status === 'bracket_draft' ? 'REDRAW_BRACKET' : 'DRAW_BRACKET';
      t.status = 'bracket_draft';
      appendAudit(t, actionLabel, `${activeIds.length} peserta, hash=${commitHash.slice(0, 12)}`);
    }

    bumpVersion(t);
    persistToDisk();
    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  async function publishBracket(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat mengumumkan bagan.');
    }
    if (t.status !== 'bracket_draft' || t.matches.length === 0) {
      return makeError(409, 'INVALID_STEP_ORDER', 'Undi bagan draft terlebih dahulu (Langkah 2) sebelum mengumumkan bagan.');
    }

    t.status = 'bracket_published';
    appendAudit(t, 'PUBLISH_BRACKET', 'Bagan dikunci dan diumumkan ke publik');
    bumpVersion(t);
    persistToDisk();

    if (emailService) {
      const nameMap = new Map(t.participants.map((p) => [p.id, participantDisplay(p)]));
      for (const p of t.participants) {
        if (!p.email || p.status === 'withdrawn') continue;
        let opponentText = 'Cek halaman bagan turnamen.';
        if (p.autoAdvanceRound) {
          opponentText = `Kamu lolos otomatis ke Babak ${p.autoAdvanceRound} (Unggulan #${p.seed || 1}).`;
        } else {
          const firstM = t.matches.find((m) => Array.isArray(m.playerIds) && m.playerIds.includes(p.id));
          if (firstM) {
            const others = firstM.playerIds.filter((pid) => pid && pid !== p.id).map((pid) => nameMap.get(pid) || 'Lawan');
            opponentText = others.length
              ? `${firstM.roundName} (Match #${firstM.matchNumber}): Lawan ${others.join(', ')}`
              : `Menunggu lawan di ${firstM.roundName} (Match #${firstM.matchNumber}).`;
          }
        }
        emailService
          .sendBracketAnnouncedEmail({
            to: p.email,
            displayName: participantDisplay(p),
            tournamentTitle: t.title,
            tournamentCode: t.code,
            opponentText,
            scheduleText: t.scheduleText
          })
          .catch(() => {});
      }
    }

    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function startTournament(rawCode, { roundSchedules = null, hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia (Host) yang dapat memulai turnamen.');
    }
    if (t.status !== 'bracket_published') {
      const msg =
        t.status === 'registration'
          ? 'Langkah 1 (Tutup Pendaftaran), Langkah 2 (Undi Bagan), dan Langkah 3 (Umumkan Bagan) harus diselesaikan dulu.'
          : t.status === 'registration_closed'
            ? 'Undi dan umumkan bagan terlebih dahulu sebelum memulai turnamen.'
            : t.status === 'bracket_draft'
              ? 'Umumkan bagan terlebih dahulu (Langkah 3) sebelum memulai turnamen.'
              : 'Turnamen sudah dimulai atau selesai.';
      return makeError(409, 'INVALID_STEP_ORDER', msg);
    }

    if (roundSchedules && typeof roundSchedules === 'object') {
      t.roundSchedules = { ...roundSchedules };
    }

    const now = Date.now();
    const delayMs = (Number(t.checkinDelaySecs) || 0) * 1000;
    const tolMs = (Number(t.checkinToleranceSecs) || 600) * 1000;
    t.status = 'active';
    t.startedAt = now;

    for (const m of t.matches) {
      if (m.status !== 'ready') continue;
      if (t.scheduleMode === 'synchronized') {
        const startAt = Number(t.roundSchedules[m.round]) || now;
        const opensAt = Math.max(0, startAt - 10 * 60 * 1000);
        m.scheduledStartAt = startAt;
        m.checkinOpensAt = opensAt;
        m.checkinDeadlineAt = startAt + tolMs;
        if (now >= opensAt) m.status = 'checkin';
      } else if (delayMs === 0) {
        m.checkinOpensAt = now;
        m.scheduledStartAt = now;
        m.checkinDeadlineAt = now + tolMs;
        m.status = 'checkin';
      } else {
        const opens = now + delayMs;
        m.checkinOpensAt = opens;
        m.scheduledStartAt = opens;
        m.checkinDeadlineAt = opens + tolMs;
      }
    }

    appendAudit(t, 'START_TOURNAMENT', 'Turnamen resmi dimulai');
    bumpVersion(t);
    persistToDisk();

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, { isHost: true })
    };
  }

  function pauseTournament(rawCode, { reason = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat menjeda turnamen.');
    }
    if (t.status !== 'active' && t.status !== 'dispute_window') {
      return makeError(409, 'INVALID_STATUS', 'Turnamen tidak sedang berjalan.');
    }
    const cleanReason = sanitizeField(reason, '', 160);
    if (cleanReason.length < 3) {
      return makeError(400, 'INVALID_REASON', 'Tuliskan alasan jeda turnamen minimal 3 karakter.');
    }

    const now = Date.now();
    t.statusBeforePause = t.status;
    t.status = 'paused';
    t.pausedAt = now;
    t.pauseReason = cleanReason;
    appendAudit(t, 'PAUSE_TOURNAMENT', cleanReason);
    bumpVersion(t);
    persistToDisk();

    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function resumeTournament(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat melanjutkan turnamen.');
    }
    if (t.status !== 'paused') {
      return makeError(409, 'NOT_PAUSED', 'Turnamen tidak sedang dijeda.');
    }

    const now = Date.now();
    const pausedMs = t.pausedAt ? Math.max(0, now - t.pausedAt) : 0;
    t.status = t.statusBeforePause || 'active';
    t.statusBeforePause = null;
    t.pausedAt = null;
    t.pauseReason = '';
    if (t.disputeWindowEndsAt) t.disputeWindowEndsAt += pausedMs;

    for (const m of t.matches) {
      if (m.scheduledStartAt) m.scheduledStartAt += pausedMs;
      if (m.checkinOpensAt) m.checkinOpensAt += pausedMs;
      if (m.checkinDeadlineAt) m.checkinDeadlineAt += pausedMs;
      if (m.reportWindowEndsAt) m.reportWindowEndsAt += pausedMs;
      if (m.disputeOpenedAt) m.disputeOpenedAt += pausedMs;
    }

    appendAudit(t, 'RESUME_TOURNAMENT', `Turnamen dilanjutkan (geser tenggat ${Math.round(pausedMs / 1000)} dtk)`);
    bumpVersion(t);
    persistToDisk();

    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  async function cancelTournament(rawCode, { reason = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat membatalkan turnamen.');
    }
    if (t.status === 'finished' || t.status === 'cancelled') {
      return makeError(409, 'ALREADY_FINISHED', 'Turnamen sudah berakhir.');
    }
    const cleanReason = sanitizeField(reason, 'Dibatalkan oleh panitia', 200);
    const now = Date.now();
    t.status = 'cancelled';
    t.cancelReason = cleanReason;
    t.finishedAt = now;
    appendAudit(t, 'CANCEL_TOURNAMENT', cleanReason);
    bumpVersion(t);
    persistToDisk();

    if (emailService?.sendGenericNoticeEmail) {
      for (const p of t.participants) {
        if (!p.email || p.status === 'withdrawn') continue;
        await emailService.sendGenericNoticeEmail({
          to: p.email,
          displayName: participantDisplay(p),
          tournamentTitle: t.title,
          tournamentCode: t.code,
          heading: 'Turnamen Dibatalkan',
          message: `Turnamen ini dibatalkan oleh panitia (${cleanReason}).`,
          tag: 'cancelled'
        });
      }
    }

    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function checkInMatch(rawCode, matchId, { playerToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (t.status === 'paused') return makeError(409, 'TOURNAMENT_PAUSED', 'Turnamen sedang dijeda oleh admin.');
    if (t.status !== 'active') return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen belum aktif.');

    const viewer = resolveViewer(t, { playerToken });
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');
    if (!viewer.viewerParticipantId || !m.playerIds.includes(viewer.viewerParticipantId)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya peserta di match ini yang bisa melakukan check-in.');
    }
    if (m.heldByDisputeMatchId) {
      return makeError(409, 'HELD_BY_DISPUTE', 'Match ini ditunda sementara sengketa ronde sebelumnya diperiksa.');
    }
    if (m.playerIds.some((pid) => !pid)) {
      return makeError(409, 'WAITING_OPPONENT', 'Check-in baru dibuka setelah kedua pemain dipastikan.');
    }
    if (m.status !== 'checkin') {
      return makeError(409, 'CHECKIN_NOT_OPEN', 'Check-in belum dibuka atau sudah lewat.');
    }

    if (!Array.isArray(m.checkedInPlayerIds)) m.checkedInPlayerIds = [];
    if (!m.checkedInPlayerIds.includes(viewer.viewerParticipantId)) {
      m.checkedInPlayerIds.push(viewer.viewerParticipantId);
    }
    const p = t.participants.find((item) => item.id === viewer.viewerParticipantId);
    if (p && (p.status === 'registered' || p.status === 'auto_advance' || p.status === 'active')) {
      p.status = 'checked_in';
    }

    const reqPlayers = m.playerIds.filter(Boolean);
    const allChecked = reqPlayers.length > 0 && reqPlayers.every((pid) => m.checkedInPlayerIds.includes(pid));
    const now = Date.now();
    if (allChecked && (t.scheduleMode !== 'synchronized' || !m.scheduledStartAt || now >= m.scheduledStartAt)) {
      m.status = 'playing';
      if (!m.roomCode) {
        m.roomCode = `T${randomCodeFromAlphabet(5)}`;
      }
      reqPlayers.forEach((pid) => {
        const seatP = t.participants.find((item) => item.id === pid);
        if (seatP) seatP.status = 'playing';
      });
      appendAudit(t, 'MATCH_STARTED', `${m.id} room ${m.roomCode}`);
    }

    bumpVersion(t);
    persistToDisk();

    return { ok: true, status: 200, tournament: serializeTournament(t, viewer) };
  }

  function issueMatchTicket(rawCode, matchId, { playerToken = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    const viewer = resolveViewer(t, { hostToken, playerToken, adminKey: providedAdmin });
    if (viewer.isHost) {
      return makeError(403, 'ADMIN_CANNOT_PLAY', 'Admin/Panitia hanya dapat memantau (Tonton) meja, tidak dapat masuk sebagai pemain.');
    }
    const pid = viewer.viewerParticipantId;
    if (!pid) return makeError(401, 'UNAUTHORIZED', 'Login sebagai peserta untuk meminta tiket masuk meja.');
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) return makeError(404, 'MATCH_NOT_FOUND', 'Match tidak ditemukan.');
    if (!m.playerIds.includes(pid)) {
      return makeError(403, 'FORBIDDEN', 'Anda bukan pemilik kursi pada pertandingan ini.');
    }
    if (m.status !== 'playing') {
      return makeError(409, 'MATCH_NOT_PLAYING', 'Meja pertandingan belum dimulai atau sudah selesai.');
    }
    if (!m.roomCode) {
      return makeError(409, 'ROOM_NOT_READY', 'Room meja pertandingan sedang disiapkan.');
    }
    const pObj = t.participants.find((p) => p.id === pid);
    const ticket = crypto.randomBytes(18).toString('hex');
    matchTickets.set(ticket, {
      ticket,
      tournamentCode: t.code,
      matchId: m.id,
      roomCode: m.roomCode,
      participantId: pid,
      displayName: pObj ? participantDisplay(pObj) : 'Peserta',
      expiresAt: Date.now() + 2 * 60 * 1000,
      used: false
    });
    return { ok: true, status: 200, ticket, roomCode: m.roomCode };
  }

  function getManagedMatches() {
    return [...tournaments.values()].flatMap((t) => t.matches
      .filter((match) => ['active', 'paused'].includes(t.status) && ['playing', 'disputed'].includes(match.status) && match.roomCode)
      .map((match) => ({
        code: t.code, matchId: match.id, roomCode: match.roomCode, gameId: t.gameId,
        paused: t.status === 'paused' || match.status === 'disputed',
        matchFormat: match.matchFormat, format: t.format, chessTimeControl: t.chessTimeControl,
        players: match.playerIds.filter(Boolean).map((id) => ({
          id, name: participantDisplay(t.participants.find((p) => p.id === id))
        }))
      })));
  }

  function setManagedRoomCode(code, matchId, roomCode) {
    const tournament = tournaments.get(code);
    const match = tournament?.matches.find((item) => item.id === matchId);
    if (!match || match.status !== 'playing') return;
    match.roomCode = roomCode;
    bumpVersion(tournament);
    persistToDisk();
  }

  function consumeMatchTicket(roomCode, ticket) {
    const entry = matchTickets.get(ticket);
    if (!entry || entry.roomCode !== roomCode || entry.expiresAt <= Date.now()) return null;
    matchTickets.delete(ticket);
    const match = tournaments.get(entry.tournamentCode)?.matches.find((item) => item.id === entry.matchId);
    return match?.status === 'playing' && match.roomCode === roomCode ? entry : null;
  }

  function attachMatchRoom(rawCode, matchId, { roomCode = '', hostToken = '', playerToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (t.status !== 'active') return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen belum aktif.');
    const viewer = resolveViewer(t, { hostToken, playerToken, adminKey: providedAdmin });
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');
    const isInMatch = Boolean(viewer.viewerParticipantId && m.playerIds.includes(viewer.viewerParticipantId));
    if (!viewer.isHost && !isInMatch) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia atau pemain di meja ini yang dapat menautkan kode room.');
    }
    const cleanRoomCode = normalizeCode(roomCode);
    if (cleanRoomCode.length < 4 || cleanRoomCode.length > 12) {
      return makeError(400, 'INVALID_ROOM_CODE', 'Kode room harus 4 hingga 12 huruf/angka.');
    }
    m.roomCode = cleanRoomCode;
    bumpVersion(t);
    persistToDisk();
    return { ok: true, status: 200, tournament: serializeTournament(t, viewer) };
  }

  function countActiveOrCompletedDownstream(t, matchId) {
    let count = 0;
    let cur = t.matches.find((m) => m.id === matchId)?.nextMatchId || null;
    while (cur) {
      const nm = t.matches.find((m) => m.id === cur);
      if (!nm) break;
      if (['playing', 'completed', 'disputed'].includes(nm.status)) count += 1;
      cur = nm.nextMatchId || null;
    }
    return count;
  }

  function resetDownstreamMatchesLocked(t, matchId) {
    let cur = t.matches.find((m) => m.id === matchId);
    const chain = [];
    while (cur && cur.nextMatchId) {
      chain.push({ nid: cur.nextMatchId, slot: cur.nextSlot });
      cur = t.matches.find((m) => m.id === cur.nextMatchId);
    }
    for (const { nid, slot } of chain) {
      const nm = t.matches.find((m) => m.id === nid);
      if (!nm) continue;
      if (Number.isInteger(slot) && slot < nm.playerIds.length) {
        nm.playerIds[slot] = null;
        if (!Array.isArray(nm.slotEmpty)) nm.slotEmpty = [false, false];
        nm.slotEmpty[slot] = false;
      }
      nm.status = 'waiting';
      nm.winnerId = null;
      nm.reasonType = null;
      nm.score = '';
      nm.placements = [];
      nm.roomCode = null;
      nm.checkedInPlayerIds = [];
      nm.isSealed = false;
      nm.completedAt = null;
    }
    t.championId = null;
    t.runnerUpId = null;
    t.noChampion = false;
    t.status = 'active';
  }

  function evaluateNextMatchLocked(t, nextId) {
    const nm = t.matches.find((m) => m.id === nextId);
    if (!nm) return;
    const p0 = nm.playerIds[0] || null;
    const p1 = nm.playerIds[1] || null;
    const e0 = Boolean(nm.slotEmpty?.[0]);
    const e1 = Boolean(nm.slotEmpty?.[1]);
    const now = Date.now();

    if (p0 && p1) {
      nm.status = 'ready';
      if (t.status === 'active' && !nm.heldByDisputeMatchId) {
        const delayMs = (Number(t.checkinDelaySecs) || 0) * 1000;
        const tolMs = (Number(t.checkinToleranceSecs) || 600) * 1000;
        if (t.scheduleMode === 'synchronized') {
          const sched = Number(t.roundSchedules?.[nm.round]) || now;
          const opens = Math.max(now, sched - 10 * 60 * 1000);
          nm.scheduledStartAt = Math.max(now, sched);
          nm.checkinOpensAt = opens;
          nm.checkinDeadlineAt = nm.scheduledStartAt + tolMs;
          if (now >= opens) nm.status = 'checkin';
        } else if (delayMs === 0) {
          nm.checkinOpensAt = now;
          nm.scheduledStartAt = now;
          nm.checkinDeadlineAt = now + tolMs;
          nm.status = 'checkin';
        } else {
          const opens = now + delayMs;
          nm.checkinOpensAt = opens;
          nm.scheduledStartAt = opens;
          nm.checkinDeadlineAt = opens + tolMs;
        }
      }
    } else if ((p0 && e1) || (p1 && e0)) {
      finalizeMatchLocked(t, nm.id, p0 || p1, [], 'LAWAN_TIDAK_HADIR', '', { kind: 'timer' });
    } else if (e0 && e1) {
      finalizeMatchLocked(t, nm.id, null, [], 'TANPA_PEMENANG', '', { kind: 'timer' });
    } else {
      nm.status = 'waiting';
    }
  }

  function finalizeMatchLocked(t, matchId, winnerId, placements, reasonCode, score, source) {
    const m = t.matches.find((item) => item.id === matchId);
    if (!m) return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');

    const now = Date.now();
    const normReason = normalizeReasonCode(reasonCode);

    if (m.status === 'completed') {
      if (source.kind === 'room' || source.kind === 'timer') {
        if (m.winnerId === (winnerId || null) && m.reasonType === normReason) {
          return { ok: true };
        }
        appendAudit(t, 'CONFLICTING_MATCH_REPORT', `${matchId}: ditolak laporan bertentangan`);
        return makeError(409, 'MATCH_ALREADY_FINALIZED', 'Match sudah selesai dengan hasil berbeda.');
      }
      if (t.format === 'bracket') {
        const affected = countActiveOrCompletedDownstream(t, matchId);
        if (affected > 0 && !source.confirmCascade) {
          return makeError(
            409,
            'CASCADE_CONFIRMATION_REQUIRED',
            `${affected} match turunan sudah berjalan atau selesai dan akan dibatalkan/dibuat ulang. Konfirmasi untuk melanjutkan.`
          );
        }
        if (affected > 0) resetDownstreamMatchesLocked(t, matchId);
      }
    }

    if (t.format === 'bracket') {
      const matchPlayers = m.playerIds.filter(Boolean);
      if (winnerId && !matchPlayers.includes(winnerId)) {
        appendAudit(t, 'INVALID_MATCH_WINNER', `${matchId}: bukan pemilik kursi`);
        return makeError(400, 'INVALID_WINNER', 'Pemenang harus merupakan pemilik kursi di match ini.');
      }
      if (!winnerId && normReason !== 'TANPA_PEMENANG') {
        return makeError(400, 'INVALID_WINNER', 'Pemenang wajib diisi kecuali TANPA_PEMENANG.');
      }

      const isFinal = !m.nextMatchId;
      if (
        isFinal &&
        !winnerId &&
        normReason === 'TANPA_PEMENANG' &&
        (source.kind === 'timer' || source.kind === 'room') &&
        m.playerIds.every(Boolean) &&
        (m.finalRescheduledCount || 0) === 0
      ) {
        m.status = 'disputed';
        m.reasonType = 'TANPA_PEMENANG';
        m.disputeOpenedAt = now;
        m.dispute = {
          reportedById: 'system',
          reportedByName: 'Sistem',
          reason: 'Kedua finalis tidak hadir / habis jatah sambung ulang bersamaan. Menunggu keputusan panitia (jadwal ulang 1x atau tanpa juara).',
          reportedAt: now
        };
        appendAudit(t, 'FINAL_DOUBLE_NO_SHOW', 'Final masuk DISENGKETAKAN');
        return { ok: true };
      }

      m.status = 'completed';
      m.winnerId = winnerId || null;
      m.placements = winnerId ? [winnerId] : [];
      m.reasonType = normReason;
      m.score = score || '';
      m.isSealed = true;
      m.pendingReport = null;
      m.dispute = null;
      m.completedAt = now;
      m.reportWindowEndsAt = isFinal ? null : now + REPORT_WINDOW_MS;
      if (source.note) m.note = source.note;

      const hadBoth = m.playerIds.every(Boolean);
      if (winnerId) {
        const wp = t.participants.find((p) => p.id === winnerId);
        if (wp) {
          if (hadBoth) {
            wp.wins = (wp.wins || 0) + 1;
            wp.matchesPlayed = (wp.matchesPlayed || 0) + 1;
          }
          wp.status = isFinal ? 'champion' : 'active';
        }
        matchPlayers.forEach((pid) => {
          if (pid === winnerId) return;
          const lp = t.participants.find((p) => p.id === pid);
          if (lp) {
            lp.losses = (lp.losses || 0) + 1;
            lp.matchesPlayed = (lp.matchesPlayed || 0) + 1;
            lp.eliminatedRoundName = m.roundName || `Babak ${m.round}`;
            if (lp.status !== 'withdrawn' && lp.status !== 'dq') {
              lp.status = ['LAWAN_TIDAK_HADIR', 'LAWAN_MUNDUR'].includes(normReason)
                ? 'wo'
                : normReason === 'LAWAN_DISKUALIFIKASI'
                  ? 'dq'
                  : 'eliminated';
            }
          }
        });
      } else {
        matchPlayers.forEach((pid) => {
          const lp = t.participants.find((p) => p.id === pid);
          if (lp) {
            lp.losses = (lp.losses || 0) + 1;
            lp.matchesPlayed = (lp.matchesPlayed || 0) + 1;
            lp.eliminatedRoundName = m.roundName || `Babak ${m.round}`;
            if (lp.status !== 'withdrawn' && lp.status !== 'dq') lp.status = 'wo';
          }
        });
      }

      const wLabel = winnerId ? participantDisplay(t.participants.find((p) => p.id === winnerId)) : 'Tanpa Pemenang';
      appendAudit(t, 'FINALIZE_MATCH', `${matchId} -> ${wLabel} (${normReason})`);

      if (isFinal) {
        if (winnerId) {
          t.championId = winnerId;
          t.runnerUpId = matchPlayers.find((pid) => pid !== winnerId) || null;
          t.payout.activeClaimantId = winnerId;
          t.noChampion = false;
          const winHrs = Number.isFinite(t.disputeWindowHours) ? t.disputeWindowHours : 24;
          if (winHrs > 0) {
            t.status = 'dispute_window';
            t.disputeWindowEndsAt = now + winHrs * 60 * 60 * 1000;
          } else {
            t.status = 'payout_pending';
            t.disputeWindowEndsAt = now;
          }
          ensureSurveyTokensLocked(t, now);
        } else {
          t.championId = null;
          t.runnerUpId = null;
          t.noChampion = true;
          t.status = 'finished';
          t.finishedAt = now;
          ensureSurveyTokensLocked(t, now);
          appendAudit(t, 'TOURNAMENT_NO_CHAMPION', 'Final selesai tanpa pemenang');
        }
      } else if (m.nextMatchId && Number.isInteger(m.nextSlot)) {
        const nm = t.matches.find((item) => item.id === m.nextMatchId);
        if (nm) {
          if (!Array.isArray(nm.slotEmpty)) nm.slotEmpty = [false, false];
          if (winnerId) {
            nm.playerIds[m.nextSlot] = winnerId;
            nm.slotEmpty[m.nextSlot] = false;
          } else {
            nm.playerIds[m.nextSlot] = null;
            nm.slotEmpty[m.nextSlot] = true;
          }
          evaluateNextMatchLocked(t, m.nextMatchId);
        }
      }
    } else {
      const matchPlayers = m.playerIds.filter(Boolean);
      if (!Array.isArray(placements) || placements.length !== matchPlayers.length) {
        return makeError(400, 'INVALID_PLACEMENTS', 'Urutan juara harus mencakup semua pemain di meja ini.');
      }
      const unique = new Set(placements);
      if (unique.size !== matchPlayers.length || !matchPlayers.every((pid) => unique.has(pid))) {
        return makeError(400, 'INVALID_PLACEMENTS', 'Urutan juara tidak cocok dengan pemain di meja ini.');
      }
      m.placements = placements.slice();
      m.winnerId = placements[0];
      m.reasonType = normReason;
      m.status = 'completed';
      m.isSealed = true;
      m.completedAt = now;
      if (source.note) m.note = source.note;

      recomputePointsStandings(t);
      if (t.matches.every((item) => item.status === 'completed')) {
        const standings = buildSortedStandings(t);
        t.championId = standings[0]?.id || null;
        t.runnerUpId = standings[1]?.id || null;
        t.thirdPlaceId = standings[2]?.id || null;
        t.payout.activeClaimantId = t.championId;
        const champ = t.participants.find((p) => p.id === t.championId);
        if (champ) champ.status = 'champion';
        const winHrs = Number.isFinite(t.disputeWindowHours) ? t.disputeWindowHours : 24;
        if (winHrs > 0) {
          t.status = 'dispute_window';
          t.disputeWindowEndsAt = now + winHrs * 60 * 60 * 1000;
        } else {
          t.status = 'payout_pending';
          t.disputeWindowEndsAt = now;
        }
        ensureSurveyTokensLocked(t, now);
      }
      appendAudit(t, 'FINALIZE_MATCH', `${matchId} (${normReason})`);
    }
    return { ok: true };
  }

  function finalizeMatchFromRoom(rawCode, matchId, { winnerId = null, placements = [], reason = 'SELESAI_NORMAL', score = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    const res = finalizeMatchLocked(t, matchId, winnerId, placements, reason, score, { kind: 'room' });
    if (!res.ok) return res;
    bumpVersion(t);
    persistToDisk();
    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function reportMatchIssue(rawCode, matchId, { reason = '', playerToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!['active', 'paused', 'dispute_window'].includes(t.status)) {
      return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen tidak dalam masa pertandingan atau sanggahan.');
    }
    if (typeof reason === 'string' && containsDangerousCodePattern(reason)) {
      return makeError(400, 'INVALID_INPUT', 'Alasan laporan mengandung karakter yang tidak diizinkan.');
    }
    const cleanReason = sanitizeField(reason, '', 240);
    if (cleanReason.length < 5) {
      return makeError(400, 'INVALID_REASON', 'Tuliskan alasan laporan minimal 5 karakter.');
    }

    const viewer = resolveViewer(t, { playerToken });
    const reporterId = viewer.viewerParticipantId;
    if (!reporterId) return makeError(401, 'UNAUTHORIZED', 'Login sebagai peserta untuk mengirim laporan.');
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');
    if (!m.playerIds.includes(reporterId)) {
      return makeError(403, 'FORBIDDEN', 'Hanya peserta pada match ini yang dapat melapor.');
    }

    const reporter = t.participants.find((p) => p.id === reporterId);
    const reporterName = reporter ? participantDisplay(reporter) : 'Peserta';
    const now = Date.now();
    let kind = 'live_ticket';

    if (m.status === 'completed') {
      const isFinal = !m.nextMatchId;
      const withinWindow = isFinal
        ? t.status === 'dispute_window' && (!t.disputeWindowEndsAt || now <= t.disputeWindowEndsAt)
        : !m.reportWindowEndsAt || now <= m.reportWindowEndsAt;

      if (!Array.isArray(m.reportedByPlayerIds)) m.reportedByPlayerIds = [];
      if (m.reportedByPlayerIds.includes(reporterId)) {
        return makeError(429, 'ALREADY_REPORTED', 'Anda sudah mengajukan laporan sengketa untuk hasil match ini.');
      }
      if (withinWindow) {
        const nextM = m.nextMatchId ? t.matches.find((item) => item.id === m.nextMatchId) : null;
        if (!nextM || !['playing', 'completed'].includes(nextM.status)) {
          m.reportedByPlayerIds.push(reporterId);
          m.status = 'disputed';
          m.disputeOpenedAt = now;
          m.dispute = {
            reportedById: reporterId,
            reportedByName: reporterName,
            reason: cleanReason,
            reportedAt: now
          };
          if (nextM) {
            nextM.heldByDisputeMatchId = m.id;
            if (nextM.status === 'checkin') nextM.status = 'ready';
          }
          kind = 'post_match_dispute';
        }
      }
    }

    t.reports.push({
      id: `rep_${crypto.randomBytes(4).toString('hex')}`,
      matchId: m.id,
      reporterId,
      reporterName,
      reason: cleanReason,
      kind,
      status: 'open',
      createdAt: now
    });
    appendAudit(t, 'PARTICIPANT_REPORT', `${m.id} (${kind}): ${cleanReason}`);
    bumpVersion(t);
    persistToDisk();

    return { ok: true, status: 200, tournament: serializeTournament(t, viewer) };
  }

  function adminDisputeMatch(rawCode, matchId, { reason = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat menandai match DISENGKETAKAN.');
    }
    const cleanReason = sanitizeField(reason, '', 240);
    if (cleanReason.length < 3) return makeError(400, 'INVALID_REASON', 'Alasan sengketa minimal 3 karakter.');
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');

    const now = Date.now();
    m.status = 'disputed';
    m.disputeOpenedAt = now;
    m.dispute = {
      reportedById: 'admin',
      reportedByName: 'Panitia',
      reason: cleanReason,
      reportedAt: now
    };
    if (m.nextMatchId) {
      const nm = t.matches.find((item) => item.id === m.nextMatchId);
      if (nm && nm.status !== 'completed') {
        nm.heldByDisputeMatchId = m.id;
        if (nm.status === 'checkin') nm.status = 'ready';
      }
    }
    appendAudit(t, 'ADMIN_DISPUTE_MATCH', `${m.id}: ${cleanReason}`);
    bumpVersion(t);
    persistToDisk();

    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function adminResolveDispute(
    rawCode,
    matchId,
    { action = '', winnerId = '', placements = null, reasonType = 'KEPUTUSAN_ADMIN', note = '', hostToken = '', adminKey: providedAdmin = '' } = {}
  ) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat menyelesaikan sengketa.');
    }
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');

    const cleanNote = sanitizeField(note, '', 200);
    const now = Date.now();
    (t.reports || []).forEach((r) => {
      if (r.matchId === m.id) r.status = 'resolved';
    });

    if (action === 'reject_report') {
      if (!m.completedAt) return makeError(409, 'INVALID_STATE', 'Match ini belum memiliki hasil sebelumnya.');
      m.status = 'completed';
      m.dispute = null;
      if (m.nextMatchId) {
        const nm = t.matches.find((item) => item.id === m.nextMatchId);
        if (nm && nm.heldByDisputeMatchId === m.id) nm.heldByDisputeMatchId = null;
        evaluateNextMatchLocked(t, m.nextMatchId);
      }
      appendAudit(t, 'DISPUTE_REJECTED', `${m.id}: ${cleanNote}`);
    } else if (action === 'resume_match') {
      if (!m.roomCode) return makeError(409, 'NO_ACTIVE_ROOM', 'Match tidak memiliki room aktif untuk dilanjutkan.');
      m.status = 'playing';
      m.dispute = null;
      appendAudit(t, 'DISPUTE_RESUME_MATCH', `${m.id}: ${cleanNote}`);
    } else if (action === 'rematch' || action === 'reschedule_final') {
      const isFinal = !m.nextMatchId;
      if (action === 'reschedule_final') {
        if (!isFinal || (m.finalRescheduledCount || 0) >= 1) {
          return makeError(409, 'FINAL_RESCHEDULE_LIMIT', 'Final hanya dapat dijadwal ulang maksimal 1 kali.');
        }
        m.finalRescheduledCount = (m.finalRescheduledCount || 0) + 1;
      }
      resetDownstreamMatchesLocked(t, m.id);
      m.roomCode = null;
      m.status = 'checkin';
      m.winnerId = null;
      m.reasonType = null;
      m.dispute = null;
      m.disputeOpenedAt = null;
      m.completedAt = null;
      m.isSealed = false;
      m.checkedInPlayerIds = [];
      m.checkinOpensAt = now;
      m.scheduledStartAt = now;
      m.checkinDeadlineAt = now + (Number(t.checkinToleranceSecs) || 600) * 1000;
      appendAudit(t, 'DISPUTE_REMATCH', `${m.id}: ${cleanNote}`);
    } else if (action === 'close_no_champion') {
      const res = finalizeMatchLocked(t, m.id, null, [], 'TANPA_PEMENANG', '', {
        kind: 'admin',
        confirmCascade: true,
        note: cleanNote
      });
      if (!res.ok) return res;
    } else if (action === 'set_result') {
      const res = finalizeMatchLocked(t, m.id, winnerId || null, placements || [], reasonType, '', {
        kind: 'admin',
        confirmCascade: true,
        note: cleanNote
      });
      if (!res.ok) return res;
    } else {
      return makeError(400, 'INVALID_ACTION', 'Aksi penyelesaian sengketa tidak dikenal.');
    }

    bumpVersion(t);
    persistToDisk();
    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function setMatchResult(
    rawCode,
    matchId,
    { winnerId = '', placements = null, reasonType = 'SELESAI_NORMAL', note = '', confirmCascade = false, hostToken = '', adminKey: providedAdmin = '' } = {}
  ) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia (Host) yang dapat mengesahkan hasil pertandingan.');
    }
    if (!['active', 'paused', 'dispute_window'].includes(t.status)) {
      return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen belum aktif atau sudah selesai.');
    }
    const cleanNote = sanitizeField(note, '', 180);
    const res = finalizeMatchLocked(
      t,
      String(matchId || '').trim(),
      winnerId ? String(winnerId).trim() : null,
      placements || [],
      reasonType,
      '',
      { kind: 'admin', confirmCascade: Boolean(confirmCascade), note: cleanNote }
    );
    if (!res.ok) return res;

    bumpVersion(t);
    persistToDisk();
    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function disqualifyParticipant(rawCode, participantId, { reason = 'Diskualifikasi oleh panitia', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat mendiskualifikasi peserta.');
    }
    const p = t.participants.find((item) => item.id === String(participantId || '').trim());
    if (!p) return makeError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan.');
    const cleanReason = sanitizeField(reason, 'Diskualifikasi oleh panitia', 200);
    const dname = participantDisplay(p);
    p.status = 'dq';
    appendAudit(t, 'DISQUALIFY_PARTICIPANT', `${dname}: ${cleanReason}`);

    if (t.championId === p.id) {
      if (t.runnerUpId && t.runnerUpId !== p.id) {
        const ru = t.participants.find((item) => item.id === t.runnerUpId && item.status !== 'dq' && item.status !== 'withdrawn');
        if (ru) {
          t.championId = ru.id;
          t.runnerUpId = null;
          t.payout.activeClaimantId = ru.id;
          ru.status = 'champion';
          appendAudit(t, 'CHAMPION_DQ_RUNNER_UP_PROMOTED', participantDisplay(ru));
        } else {
          t.championId = null;
          t.noChampion = true;
          t.status = 'finished';
          t.finishedAt = Date.now();
        }
      } else {
        t.championId = null;
        t.noChampion = true;
        t.status = 'finished';
        t.finishedAt = Date.now();
      }
    } else {
      applyParticipantForfeitLocked(t, p.id, 'LAWAN_DISKUALIFIKASI');
    }

    bumpVersion(t);
    persistToDisk();
    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  async function sendWinnerClaim(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat mengirim tautan klaim hadiah.');
    }
    if (t.noChampion) {
      return makeError(409, 'NO_CHAMPION', 'Turnamen selesai tanpa juara; tidak ada hadiah yang dicairkan.');
    }
    const claimantId = t.payout?.activeClaimantId || t.championId;
    if (!claimantId) return makeError(409, 'NO_CHAMPION', 'Belum ada juara yang ditetapkan.');
    const champ = t.participants.find((p) => p.id === claimantId);
    if (!champ) return makeError(404, 'CHAMPION_NOT_FOUND', 'Data pemenang tidak ditemukan.');
    if (t.matches.some((m) => m.status === 'disputed')) {
      return makeError(409, 'DISPUTE_OPEN', 'Selesaikan sengketa yang masih terbuka sebelum memproses hadiah.');
    }

    const claimToken = crypto.randomBytes(20).toString('hex');
    const now = Date.now();
    const deadline = t.payout?.claimDeadlineAt || now + CLAIM_DEADLINE_MS;
    t.status = 'payout_pending';
    t.payout = {
      ...(t.payout || {}),
      status: 'claim_sent',
      activeClaimantId: claimantId,
      claimDeadlineAt: deadline,
      claimTokenHash: sha256Hex(claimToken),
      claimExpiresAt: Math.min(now + CLAIM_LINK_EXPIRY_MS, deadline)
    };
    appendAudit(t, 'SEND_WINNER_CLAIM', `Dikirim ke ${participantDisplay(champ)}`);
    bumpVersion(t);
    persistToDisk();

    if (emailService && champ.email) {
      const sent = await emailService.sendWinnerClaimEmail({
        to: champ.email,
        fullName: champ.fullName || participantDisplay(champ),
        tournamentTitle: t.title,
        tournamentCode: t.code,
        prize: t.prize,
        claimToken,
        expiresHours: 72
      });
      if (!sent.ok) {
        return makeError(502, 'EMAIL_DELIVERY_FAILED', sent.error || 'Gagal mengirim email klaim hadiah.');
      }
    }

    return {
      ok: true,
      status: 200,
      claimToken: champ.email ? undefined : claimToken,
      tournament: serializeTournament(t, { isHost: true })
    };
  }

  async function resendWinnerClaim(rawCode, { playerToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    const viewer = resolveViewer(t, { playerToken });
    const claimantId = t.payout?.activeClaimantId || t.championId;
    if (!viewer.viewerParticipantId || viewer.viewerParticipantId !== claimantId) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya pemenang aktif yang dapat meminta ulang tautan klaim.');
    }
    const deadline = t.payout?.claimDeadlineAt;
    if (!deadline) return makeError(409, 'CLAIM_NOT_STARTED', 'Tautan klaim belum diterbitkan panitia.');
    const now = Date.now();
    if (now > deadline) return makeError(410, 'CLAIM_DEADLINE_PASSED', 'Batas waktu klaim 7 hari sudah berakhir.');

    const champ = t.participants.find((p) => p.id === claimantId);
    if (!champ) return makeError(404, 'CHAMPION_NOT_FOUND', 'Data pemenang tidak ditemukan.');

    const claimToken = crypto.randomBytes(20).toString('hex');
    t.payout.claimTokenHash = sha256Hex(claimToken);
    t.payout.claimExpiresAt = Math.min(now + CLAIM_LINK_EXPIRY_MS, deadline);
    appendAudit(t, 'RESEND_WINNER_CLAIM', 'Tautan klaim baru diterbitkan (batas 7 hari tetap)');
    bumpVersion(t);
    persistToDisk();

    if (emailService && champ.email) {
      await emailService.sendWinnerClaimEmail({
        to: champ.email,
        fullName: champ.fullName || participantDisplay(champ),
        tournamentTitle: t.title,
        tournamentCode: t.code,
        prize: t.prize,
        claimToken,
        expiresHours: 72
      });
    }

    return {
      ok: true,
      status: 200,
      claimToken: champ.email ? undefined : claimToken,
      tournament: serializeTournament(t, viewer)
    };
  }

  function submitWinnerPayout(
    rawCode,
    {
      claimToken = '',
      methodType = '',
      providerName = '',
      accountNumber = '',
      accountName = '',
      isGuardianAccount = false,
      guardianName = '',
      guardianRelation = '',
      guardianConsent = false
    } = {}
  ) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!t.payout?.claimTokenHash || !claimToken) {
      return makeError(401, 'INVALID_CLAIM_TOKEN', 'Tautan klaim hadiah tidak valid.');
    }
    if (!timingSafeMatch(t.payout.claimTokenHash, sha256Hex(String(claimToken).trim()))) {
      return makeError(401, 'INVALID_CLAIM_TOKEN', 'Tautan klaim hadiah tidak cocok.');
    }
    const now = Date.now();
    if (t.payout.status === 'correction_requested') {
      if (t.payout.correctionDeadlineAt && t.payout.correctionDeadlineAt < now) {
        return makeError(410, 'CORRECTION_EXPIRED', 'Batas waktu koreksi data 3 hari sudah berakhir.');
      }
    } else {
      if (t.payout.claimDeadlineAt && t.payout.claimDeadlineAt < now) {
        return makeError(410, 'CLAIM_DEADLINE_PASSED', 'Batas klaim hadiah 7 hari sudah berakhir.');
      }
      if (t.payout.claimExpiresAt && t.payout.claimExpiresAt < now) {
        return makeError(410, 'CLAIM_EXPIRED', 'Tautan klaim hadiah sudah kedaluwarsa (72 jam). Gunakan Kirim Ulang Tautan Klaim.');
      }
    }
    if ([providerName, accountNumber, accountName].some((v) => typeof v === 'string' && containsDangerousCodePattern(v))) {
      return makeError(400, 'INVALID_INPUT', 'Input mengandung pola yang tidak diizinkan.');
    }

    const rawMethod = String(methodType || '').trim();
    const cleanMethod = rawMethod === 'bank' ? 'bank' : rawMethod === 'digital_bank' ? 'digital_bank' : 'ewallet';
    const cleanProvider = sanitizeField(providerName, '', 32);
    const cleanAccountNum = String(accountNumber || '').replace(/[^0-9]/g, '');
    const cleanAccountName = stripControlChars(String(accountName || '')).slice(0, 60);

    if (!cleanProvider || cleanProvider.length < 2) return makeError(400, 'INVALID_PROVIDER', 'Pilih nama e-wallet atau bank tujuan.');
    if (cleanMethod === 'ewallet') {
      if (!isValidIndonesianPhoneDigits(cleanAccountNum)) {
        return makeError(400, 'INVALID_EWALLET', 'Nomor e-wallet harus nomor ponsel valid (08... / 628..., 10-14 digit) dan bukan angka asal.');
      }
    } else {
      const bankCheck = validateBankDigitsForProvider(cleanProvider, cleanAccountNum);
      if (!bankCheck.ok) {
        return makeError(400, 'INVALID_BANK_ACCOUNT', bankCheck.message);
      }
    }
    if (cleanAccountName.length < 3) {
      return makeError(400, 'INVALID_ACCOUNT_NAME', 'Masukkan nama pemilik rekening/e-wallet.');
    }

    let guardianFields = { isGuardianAccount: false, guardianName: null, guardianRelation: null, guardianConsent: false };
    if (isGuardianAccount) {
      const gName = sanitizeField(guardianName, '', 60);
      const gRel = sanitizeField(guardianRelation, '', 32);
      if (gName.length < 3 || !gRel || !guardianConsent) {
        return makeError(400, 'GUARDIAN_INFO_REQUIRED', 'Data rekening wali (<18 tahun) memerlukan nama wali, hubungan, dan persetujuan wali.');
      }
      guardianFields = { isGuardianAccount: true, guardianName: gName, guardianRelation: gRel, guardianConsent: true };
    }

    const claimantId = t.payout.activeClaimantId || t.championId;
    const champ = t.participants.find((p) => p.id === claimantId);
    const champFull = String(champ?.fullName || champ?.name || '').trim().toLowerCase();
    const nameMatches = Boolean(champFull && cleanAccountName.toLowerCase() === champFull);
    const accHash = sha256Hex(cleanAccountNum);
    if (!t.payoutAccountHashes.includes(accHash)) t.payoutAccountHashes.push(accHash);

    const alreadyHasFeedback = hasWinnerFeedbackForParticipant(t, claimantId);
    const isExempted = t.payout.feedbackStatus === 'exempted';
    const nextFeedbackStatus = alreadyHasFeedback
      ? 'submitted'
      : isExempted
        ? 'exempted'
        : 'pending';
    const needsFeedback = Boolean(t.feedbackRequired) && !alreadyHasFeedback && !isExempted;
    const nextStatus = needsFeedback ? 'payout_submitted' : 'claim_complete';

    t.payout = {
      ...t.payout,
      ...guardianFields,
      status: nextStatus,
      feedbackStatus: nextFeedbackStatus,
      methodType: cleanMethod,
      providerName: cleanProvider,
      accountMasked: maskAccountNumber(cleanAccountNum),
      accountEncrypted: encryptSecret(cleanAccountNum),
      accountHash: accHash,
      accountName: cleanAccountName,
      nameMatches,
      correctionReason: '',
      correctionDeadlineAt: null,
      submittedAt: now
    };
    appendAudit(t, 'WINNER_SUBMITTED_PAYOUT', `${cleanProvider} ${t.payout.accountMasked} (cocok nama: ${nameMatches ? 'YA' : 'TIDAK'})`);
    bumpVersion(t);
    persistToDisk();

    return {
      ok: true,
      status: 200,
      nextStep: needsFeedback ? 'feedback' : 'complete',
      viewerFeedback: buildViewerFeedback(t, claimantId, true),
      tournament: serializeTournament(t, { isHost: false, viewerParticipantId: claimantId })
    };
  }

  async function requestPayoutCorrection(rawCode, { reason = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat meminta koreksi data pencairan.');
    }
    const cleanReason = sanitizeField(reason, '', 200);
    if (cleanReason.length < 4) return makeError(400, 'INVALID_REASON', 'Tuliskan alasan permintaan koreksi data rekening.');
    const now = Date.now();
    t.payout.status = 'correction_requested';
    t.payout.correctionReason = cleanReason;
    t.payout.correctionDeadlineAt = now + CORRECTION_DEADLINE_MS;
    appendAudit(t, 'PAYOUT_CORRECTION_REQUESTED', cleanReason);
    bumpVersion(t);
    persistToDisk();

    const claimantId = t.payout.activeClaimantId || t.championId;
    const champ = t.participants.find((p) => p.id === claimantId);
    if (emailService?.sendGenericNoticeEmail && champ?.email) {
      await emailService.sendGenericNoticeEmail({
        to: champ.email,
        displayName: participantDisplay(champ),
        tournamentTitle: t.title,
        tournamentCode: t.code,
        heading: 'Perbaikan Data Pencairan Hadiah Diperlukan',
        message: `Panitia meminta koreksi data rekening pencairan hadiah (${cleanReason}). Batas koreksi 3 hari.`,
        tag: 'payout_correction'
      });
    }

    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function forfeitPayoutToRunnerUp(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat mengalihkan atau menghanguskan hak klaim.');
    }

    if (!t.payout.transferredToRunnerUp && t.runnerUpId) {
      const ruHasFb = hasWinnerFeedbackForParticipant(t, t.runnerUpId);
      t.payout = {
        ...t.payout,
        transferredToRunnerUp: true,
        activeClaimantId: t.runnerUpId,
        status: 'unpaid',
        feedbackStatus: ruHasFb ? 'submitted' : 'pending',
        feedbackExemptReason: '',
        feedbackExemptedAt: null,
        feedbackRemindersSent: [],
        claimTokenHash: null,
        claimExpiresAt: null,
        claimDeadlineAt: null,
        correctionDeadlineAt: null,
        correctionReason: '',
        accountMasked: null,
        accountEncrypted: null,
        accountHash: null,
        accountName: null,
        nameMatches: null
      };
      appendAudit(t, 'PAYOUT_TRANSFERRED_RUNNER_UP', 'Hak klaim hadiah dialihkan 1 kali ke runner-up.');
      bumpVersion(t);
      persistToDisk();
      return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
    }

    t.payout.status = 'forfeited';
    t.status = 'finished';
    t.finishedAt = Date.now();
    appendAudit(t, 'PAYOUT_FORFEITED', 'Hak klaim hadiah hangus');
    bumpVersion(t);
    persistToDisk();
    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function getAdminPayout(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat membuka data pencairan hadiah.');
    }
    const claimantId = t.payout?.activeClaimantId || t.championId;
    const champ = t.participants.find((p) => p.id === claimantId);
    const decrypted = t.payout?.accountEncrypted ? decryptSecret(t.payout.accountEncrypted) : '';
    const dupFlag = Boolean(
      t.payout?.accountHash &&
        Array.from(tournaments.values()).some(
          (other) => other.code !== t.code && Array.isArray(other.payoutAccountHashes) && other.payoutAccountHashes.includes(t.payout.accountHash)
        )
    );
    appendAudit(t, 'VIEW_PAYOUT_DATA', `Admin membuka data pencairan ${champ ? participantDisplay(champ) : '-'}`);
    t.updatedAt = Date.now();
    persistToDisk();

    return {
      ok: true,
      status: 200,
      payoutDetail: {
        status: t.payout?.status || 'unpaid',
        feedbackRequired: Boolean(t.feedbackRequired),
        feedbackStatus: t.payout?.feedbackStatus || 'pending',
        feedbackExemptReason: t.payout?.feedbackExemptReason || '',
        readyToPay: computePayoutReadyToPay(t),
        methodType: t.payout?.methodType || null,
        providerName: t.payout?.providerName || null,
        accountNumber: decrypted,
        accountMasked: t.payout?.accountMasked || null,
        accountName: t.payout?.accountName || null,
        registeredFullName: champ?.fullName || champ?.name || null,
        nameMatches: t.payout?.nameMatches ?? null,
        duplicateAccountFlag: dupFlag,
        isGuardianAccount: Boolean(t.payout?.isGuardianAccount),
        guardianName: t.payout?.guardianName || null,
        guardianRelation: t.payout?.guardianRelation || null,
        guardianConsent: Boolean(t.payout?.guardianConsent),
        proofNote: t.payout?.proofNote || '',
        submittedAt: t.payout?.submittedAt || null,
        paidAt: t.payout?.paidAt || null
      }
    };
  }

  async function markPayoutPaid(rawCode, { proofNote = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat menandai hadiah sudah dibayar.');
    }
    const claimantId = t.payout?.activeClaimantId || t.championId;
    if (!claimantId) return makeError(409, 'NO_CHAMPION', 'Belum ada juara yang ditetapkan.');
    if (typeof proofNote === 'string' && containsDangerousCodePattern(proofNote)) {
      return makeError(400, 'INVALID_INPUT', 'Catatan bukti mengandung pola yang tidak diizinkan.');
    }
    const cleanProof = sanitizeField(proofNote, 'Transfer selesai oleh panitia', 180);
    const now = Date.now();

    t.payout = {
      ...(t.payout || {}),
      status: 'paid',
      proofNote: cleanProof,
      paidAt: now
    };
    t.status = 'finished';
    t.finishedAt = now;
    appendAudit(t, 'MARK_PAYOUT_PAID', cleanProof);
    bumpVersion(t);
    persistToDisk();

    const champ = t.participants.find((p) => p.id === claimantId);
    if (emailService && champ?.email) {
      await emailService.sendPayoutPaidEmail({
        to: champ.email,
        fullName: champ.fullName || participantDisplay(champ),
        tournamentTitle: t.title,
        tournamentCode: t.code,
        prize: t.prize,
        accountMasked: t.payout.accountMasked || 'E-Wallet/Rekening',
        proofNote: cleanProof
      });
    }

    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function resolveClaimAuth(rawCode, { claimToken = '', playerToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (t.noChampion) {
      return makeError(409, 'NO_CHAMPION', 'Turnamen selesai tanpa juara.');
    }
    const claimantId = t.payout?.activeClaimantId || t.championId;
    if (!claimantId) {
      return makeError(409, 'NO_CHAMPION', 'Belum ada pemenang yang ditetapkan.');
    }
    const claimant = t.participants.find((p) => p.id === claimantId);
    if (!claimant) {
      return makeError(404, 'CHAMPION_NOT_FOUND', 'Data pemenang tidak ditemukan.');
    }

    const viewer = resolveViewer(t, { playerToken });
    const hasValidClaim = Boolean(
      claimToken && t.payout?.claimTokenHash && timingSafeMatch(t.payout.claimTokenHash, sha256Hex(String(claimToken).trim()))
    );
    const isClaimantPlayer = Boolean(viewer.viewerParticipantId && viewer.viewerParticipantId === claimantId);

    if (!hasValidClaim && !isClaimantPlayer) {
      return makeError(
        403,
        'FORBIDDEN_CLAIM_FEEDBACK',
        'Hanya pemenang sah turnamen ini yang dapat mengirim masukan klaim hadiah.'
      );
    }

    if (hasValidClaim) {
      const now = Date.now();
      if (t.payout.status === 'correction_requested') {
        if (t.payout.correctionDeadlineAt && t.payout.correctionDeadlineAt < now) {
          return makeError(410, 'CORRECTION_EXPIRED', 'Batas waktu koreksi data 3 hari sudah berakhir.');
        }
      } else {
        if (t.payout.claimDeadlineAt && t.payout.claimDeadlineAt < now) {
          return makeError(410, 'CLAIM_DEADLINE_PASSED', 'Batas klaim hadiah 7 hari sudah berakhir.');
        }
        if (t.payout.claimExpiresAt && t.payout.claimExpiresAt < now && !t.payout.submittedAt) {
          return makeError(410, 'CLAIM_EXPIRED', 'Tautan klaim hadiah sudah kedaluwarsa.');
        }
      }
    } else if (!t.payout?.submittedAt) {
      return makeError(409, 'PAYOUT_NOT_SUBMITTED', 'Simpan data pencairan hadiah (Langkah 1) terlebih dahulu.');
    }

    return {
      ok: true,
      tournamentCode: t.code,
      gameName: TOURNAMENT_GAMES[t.gameId] || t.gameId,
      participantId: claimantId,
      displayName: participantDisplay(claimant),
      claimKind: t.payout?.transferredToRunnerUp ? 'runner_up_transfer' : 'winner_original',
      alreadySubmitted: hasWinnerFeedbackForParticipant(t, claimantId)
    };
  }

  function markWinnerFeedbackSubmitted(rawCode, { participantId, feedbackId, claimKind = 'winner_original' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!Array.isArray(t.participantFeedbackLog)) t.participantFeedbackLog = [];
    if (!t.participantFeedbackLog.some((x) => x.feedbackId === feedbackId)) {
      t.participantFeedbackLog.push({
        feedbackId,
        participantId,
        sourceType: 'winner_claim',
        claimKind,
        matchId: null,
        createdAt: Date.now()
      });
    }
    const claimantId = t.payout?.activeClaimantId || t.championId;
    if (claimantId === participantId) {
      t.payout.feedbackStatus = 'submitted';
      if (['payout_submitted', 'submitted', 'claim_sent'].includes(t.payout.status) && t.payout.accountEncrypted) {
        t.payout.status = 'claim_complete';
      }
    }
    appendAudit(t, 'WINNER_SUBMITTED_FEEDBACK', `Masukan pemenang (${claimKind})`);
    bumpVersion(t);
    persistToDisk();
    return {
      ok: true,
      status: 200,
      viewerFeedback: buildViewerFeedback(t, participantId, true),
      tournament: serializeTournament(t, { isHost: false, viewerParticipantId: participantId })
    };
  }

  function exemptWinnerFeedback(rawCode, { reason = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat membebaskan masukan pemenang.');
    }
    const cleanReason = sanitizeField(reason, '', 200);
    if (cleanReason.length < 4) {
      return makeError(400, 'INVALID_REASON', 'Tuliskan alasan pembebasan masukan minimal 4 karakter.');
    }
    const now = Date.now();
    t.payout.feedbackStatus = 'exempted';
    t.payout.feedbackExemptReason = cleanReason;
    t.payout.feedbackExemptedAt = now;
    if (['payout_submitted', 'submitted'].includes(t.payout.status) && t.payout.accountEncrypted) {
      t.payout.status = 'claim_complete';
    }
    appendAudit(t, 'PAYOUT_FEEDBACK_EXEMPTED', cleanReason);
    bumpVersion(t);
    persistToDisk();
    return { ok: true, status: 200, tournament: serializeTournament(t, { isHost: true }) };
  }

  function resolveParticipantAuth(rawCode, { playerToken = '', hostToken = '', adminKey: providedAdmin = '', allowHost = false } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    const viewer = resolveViewer(t, { hostToken, playerToken, adminKey: providedAdmin });
    if (viewer.viewerParticipantId) {
      const p = t.participants.find((item) => item.id === viewer.viewerParticipantId);
      if (p) {
        return {
          ok: true,
          tournamentCode: t.code,
          gameName: TOURNAMENT_GAMES[t.gameId] || t.gameId,
          participantId: p.id,
          displayName: participantDisplay(p),
          isHost: viewer.isHost,
          isChampionOrClaimant: p.id === t.championId || p.id === t.payout?.activeClaimantId
        };
      }
    }
    if (allowHost && viewer.isHost) {
      return {
        ok: true,
        tournamentCode: t.code,
        gameName: TOURNAMENT_GAMES[t.gameId] || t.gameId,
        participantId: 'host',
        displayName: t.hostName || 'Panitia',
        isHost: true,
        isChampionOrClaimant: false
      };
    }
    return makeError(
      403,
      'PARTICIPANT_AUTH_REQUIRED',
      'Hanya peserta terverifikasi turnamen ini yang dapat mengirim masukan.'
    );
  }

  function recordParticipantFeedback(rawCode, { participantId, sourceType, matchId = null, feedbackId } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!Array.isArray(t.participantFeedbackLog)) t.participantFeedbackLog = [];
    if (!t.participantFeedbackLog.some((x) => x.feedbackId === feedbackId)) {
      t.participantFeedbackLog.push({
        feedbackId,
        participantId,
        sourceType,
        claimKind: null,
        matchId: matchId || null,
        createdAt: Date.now()
      });
    }
    t.updatedAt = Date.now();
    persistToDisk();
    return {
      ok: true,
      viewerFeedback: buildViewerFeedback(t, participantId, false)
    };
  }

  function validateSurveyToken(rawCode, rawToken) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    const token = String(rawToken || '').trim();
    if (!token) {
      return makeError(400, 'INVALID_SURVEY_TOKEN', 'Token survei tidak valid.');
    }
    const tokenHash = sha256Hex(token);
    const found = (t.surveyTokens || []).find((entry) => timingSafeMatch(entry.tokenHash, tokenHash));
    if (!found) {
      return makeError(404, 'INVALID_SURVEY_TOKEN', 'Tautan survei tidak ditemukan atau tidak valid.');
    }
    if (found.usedAt) {
      return makeError(409, 'SURVEY_ALREADY_USED', 'Survei untuk tautan ini sudah pernah diisi. Terima kasih!');
    }
    return {
      ok: true,
      status: 200,
      tournamentCode: t.code,
      tournamentTitle: t.title,
      gameName: TOURNAMENT_GAMES[t.gameId] || t.gameId,
      participantId: found.participantId,
      displayName: found.displayName
    };
  }

  function consumeSurveyToken(rawCode, rawToken, feedbackId) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    const tokenHash = sha256Hex(String(rawToken || '').trim());
    const found = (t.surveyTokens || []).find((entry) => timingSafeMatch(entry.tokenHash, tokenHash));
    if (!found) return makeError(404, 'INVALID_SURVEY_TOKEN', 'Tautan survei tidak valid.');
    if (!found.usedAt) found.usedAt = Date.now();
    if (!Array.isArray(t.participantFeedbackLog)) t.participantFeedbackLog = [];
    if (!t.participantFeedbackLog.some((x) => x.feedbackId === feedbackId)) {
      t.participantFeedbackLog.push({
        feedbackId,
        participantId: found.participantId,
        sourceType: 'participant_survey',
        claimKind: null,
        matchId: null,
        createdAt: Date.now()
      });
    }
    t.updatedAt = Date.now();
    persistToDisk();
    return { ok: true, status: 200 };
  }

  function anonymizeParticipantData(rawCode, participantId, feedbackStore) {
    const code = normalizeCode(rawCode);
    const res = feedbackStore ? feedbackStore.anonymizeParticipant(participantId, code) : { ok: true, anonymizedCount: 0 };
    const t = tournaments.get(code);
    if (t && Array.isArray(t.surveyTokens)) {
      for (const st of t.surveyTokens) {
        if (st.participantId === participantId) {
          st.displayName = 'Peserta Dihapus';
        }
      }
      persistToDisk();
    }
    return res;
  }

  function deleteTournament(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    if (!isAuthorizedHost(t, hostToken, providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia (Host) yang dapat menghapus turnamen.');
    }
    tournaments.delete(code);
    notifyPersist({ type: 'delete', code });
    persistToDisk();
    return { ok: true, status: 200, deleted: true };
  }

  function tickTimers(nowOverride = null) {
    const now = typeof nowOverride === 'number' ? nowOverride : Date.now();
    let changed = false;

    for (const t of tournaments.values()) {
      if (['paused', 'finished', 'cancelled'].includes(t.status)) continue;
      const beforePending = (t.pendingRegistrations || []).length;
      t.pendingRegistrations = (t.pendingRegistrations || []).filter((i) => i.holdExpiresAt > now);
      if (t.pendingRegistrations.length !== beforePending) changed = true;

      if (t.status === 'dispute_window' && t.disputeWindowEndsAt && now >= t.disputeWindowEndsAt && !t.matches.some((m) => m.status === 'disputed')) {
        t.status = 'payout_pending';
        appendAudit(t, 'DISPUTE_WINDOW_CLOSED', 'Masa sanggahan selesai tanpa sengketa terbuka');
        bumpVersion(t);
        changed = true;
      }

      // Kirim pengingat masukan pemenang (mis. 24 jam & 72 jam), tidak pernah menghanguskan hadiah otomatis
      if (
        t.feedbackRequired &&
        t.payout &&
        ['payout_submitted', 'submitted'].includes(t.payout.status) &&
        t.payout.feedbackStatus === 'pending' &&
        t.payout.submittedAt
      ) {
        if (!Array.isArray(t.payout.feedbackRemindersSent)) t.payout.feedbackRemindersSent = [];
        const claimantId = t.payout.activeClaimantId || t.championId;
        const champ = claimantId ? t.participants.find((p) => p.id === claimantId) : null;
        for (const hrs of WINNER_FEEDBACK_REMINDER_HOURS) {
          if (
            now - t.payout.submittedAt >= hrs * 60 * 60 * 1000 &&
            !t.payout.feedbackRemindersSent.includes(hrs)
          ) {
            t.payout.feedbackRemindersSent.push(hrs);
            appendAudit(t, 'WINNER_FEEDBACK_REMINDER', `Pengingat masukan juara (${hrs} jam)`);
            changed = true;
            if (emailService?.sendWinnerFeedbackReminderEmail && champ?.email) {
              queueEmailPromise(
                emailService.sendWinnerFeedbackReminderEmail({
                  to: champ.email,
                  fullName: champ.fullName || participantDisplay(champ),
                  tournamentTitle: t.title,
                  tournamentCode: t.code,
                  hoursElapsed: hrs
                })
              );
            }
          }
        }
      }

      if (t.status !== 'active') continue;

      for (const m of t.matches) {
        if (m.heldByDisputeMatchId) continue;
        if (m.status === 'ready' && m.checkinOpensAt && now >= m.checkinOpensAt) {
          m.status = 'checkin';
          bumpVersion(t);
          changed = true;
        } else if (m.status === 'checkin') {
          const req = m.playerIds.filter(Boolean);
          const allChecked = req.length > 0 && req.every((pid) => (m.checkedInPlayerIds || []).includes(pid));
          if (allChecked && (!m.scheduledStartAt || now >= m.scheduledStartAt)) {
            m.status = 'playing';
            if (!m.roomCode) m.roomCode = `T${randomCodeFromAlphabet(5)}`;
            req.forEach((pid) => {
              const sp = t.participants.find((item) => item.id === pid);
              if (sp) sp.status = 'playing';
            });
            bumpVersion(t);
            changed = true;
          } else if (m.checkinDeadlineAt && now >= m.checkinDeadlineAt) {
            const checked = m.checkedInPlayerIds || [];
            if (checked.length === 1) {
              finalizeMatchLocked(t, m.id, checked[0], [], 'LAWAN_TIDAK_HADIR', '', { kind: 'timer' });
              bumpVersion(t);
              changed = true;
            } else if (checked.length === 0) {
              finalizeMatchLocked(t, m.id, null, [], 'TANPA_PEMENANG', '', { kind: 'timer' });
              bumpVersion(t);
              changed = true;
            }
          }
        } else if (
          m.status === 'disputed' &&
          !m.nextMatchId &&
          m.reasonType === 'TANPA_PEMENANG' &&
          m.disputeOpenedAt &&
          now - m.disputeOpenedAt >= FINAL_NOSHOW_AUTO_CLOSE_MS
        ) {
          finalizeMatchLocked(t, m.id, null, [], 'TANPA_PEMENANG', '', {
            kind: 'admin',
            confirmCascade: true,
            note: 'Ditutup otomatis 24 jam tanpa juara'
          });
          bumpVersion(t);
          changed = true;
        }
      }
    }

    if (changed) persistToDisk();
    return changed;
  }

  return {
    verifyAdminKey,
    listPublic,
    createTournament,
    getTournament,
    requestRegistrationOtp,
    resendRegistrationOtp,
    verifyRegistrationOtp,
    authByCode,
    resendParticipantAccess,
    joinTournament,
    leaveTournament,
    closeRegistration,
    drawBracket,
    publishBracket,
    startTournament,
    pauseTournament,
    resumeTournament,
    cancelTournament,
    checkInMatch,
    issueMatchTicket,
    getManagedMatches,
    setManagedRoomCode,
    consumeMatchTicket,
    attachMatchRoom,
    reportMatchIssue,
    reportMatchResult: reportMatchIssue,
    disputeMatch: reportMatchIssue,
    adminDisputeMatch,
    adminResolveDispute,
    setMatchResult,
    disqualifyParticipant,
    finalizeMatchFromRoom,
    sendWinnerClaim,
    resendWinnerClaim,
    submitWinnerPayout,
    requestPayoutCorrection,
    forfeitPayoutToRunnerUp,
    getAdminPayout,
    markPayoutPaid,
    resolveClaimAuth,
    markWinnerFeedbackSubmitted,
    exemptWinnerFeedback,
    resolveParticipantAuth,
    recordParticipantFeedback,
    validateSurveyToken,
    consumeSurveyToken,
    anonymizeParticipantData,
    flushPendingEmails,
    deleteTournament,
    tickTimers,
    hydrateTournaments,
    setOnPersist
  };
}
