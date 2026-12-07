import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { containsDangerousCodePattern, sanitizeChatText } from './roomChat.js';

export const TOURNAMENT_GAMES = Object.freeze({
  catur: 'Catur Kayu',
  'meja-memori': 'Meja Memori',
  'uno-klasik': 'UNO Klasik',
  'ludo-kayu': 'Ludo Kayu',
  'ular-tangga': 'Ular Tangga Klasik'
});

const ALLOWED_GAME_IDS = new Set(Object.keys(TOURNAMENT_GAMES));
const ALLOWED_BRACKET_SIZES = new Set([4, 8, 16]);
// Unambiguous alphabet (no 0/O/1/I/L per Section 1)
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MAX_TOURNAMENTS = 100;
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const HOLD_EXPIRY_MS = 15 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const CLAIM_EXPIRY_MS = 72 * 60 * 60 * 1000;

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

function defaultDisplayName(fullName) {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'Peserta';
  if (parts.length === 1) return parts[0].slice(0, 24);
  const first = parts[0].slice(0, 18);
  const lastInitial = parts[parts.length - 1][0]?.toUpperCase() || '';
  return `${first} ${lastInitial}.`.slice(0, 24);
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

/**
 * Generates standard tournament seed ordering of size 2^k (e.g. 8 -> [1,8,4,5,3,6,2,7])
 * so top seeds receive BYEs when N < bracketSize and meet as late as possible.
 */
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
      name: p.displayName || p.name,
      points: p.points || 0,
      wins: p.wins || 0,
      losses: p.losses || 0,
      matchesPlayed: p.matchesPlayed || 0
    }));
}

function buildBracketMatches(participantIds) {
  const shuffled = shuffleArray(participantIds);
  const n = shuffled.length;
  let bracketSize = 2;
  while (bracketSize < n) {
    bracketSize *= 2;
  }
  const totalRounds = Math.round(Math.log2(bracketSize));
  const seedOrder = buildStandardSeedOrder(bracketSize);
  const half = bracketSize / 2;

  const matches = [];
  for (let idx = 0; idx < half; idx += 1) {
    const matchNumber = idx + 1;
    const seedA = seedOrder[2 * idx];
    const seedB = seedOrder[2 * idx + 1];
    const pA = seedA <= n ? shuffled[seedA - 1] : null;
    const pB = seedB <= n ? shuffled[seedB - 1] : null;

    if (pA && pB) {
      matches.push({
        id: `m_r1_${matchNumber}`,
        round: 1,
        matchNumber,
        playerIds: [pA, pB],
        checkedInPlayerIds: [],
        roomCode: null,
        status: 'ready',
        winnerId: null,
        reasonType: null,
        note: '',
        placements: [],
        pendingReport: null,
        dispute: null,
        completedAt: null
      });
    } else {
      const winner = pA || pB;
      matches.push({
        id: `m_r1_${matchNumber}`,
        round: 1,
        matchNumber,
        playerIds: [pA, pB],
        checkedInPlayerIds: [],
        roomCode: null,
        status: 'completed',
        winnerId: winner,
        reasonType: 'bye',
        note: 'BYE otomatis',
        placements: winner ? [winner] : [],
        pendingReport: null,
        dispute: null,
        completedAt: Date.now()
      });
    }
  }

  for (let round = 2; round <= totalRounds; round += 1) {
    const count = bracketSize / (2 ** round);
    for (let idx = 0; idx < count; idx += 1) {
      const matchNumber = idx + 1;
      matches.push({
        id: `m_r${round}_${matchNumber}`,
        round,
        matchNumber,
        playerIds: [null, null],
        checkedInPlayerIds: [],
        roomCode: null,
        status: 'pending',
        winnerId: null,
        reasonType: null,
        note: '',
        placements: [],
        pendingReport: null,
        dispute: null,
        completedAt: null
      });
    }
  }

  const byId = new Map(matches.map((m) => [m.id, m]));
  for (let idx = 0; idx < half; idx += 1) {
    const r1Match = matches[idx];
    if (r1Match.status === 'completed' && r1Match.winnerId && totalRounds >= 2) {
      const nextMatchNumber = Math.floor(idx / 2) + 1;
      const nextSlot = idx % 2;
      const nextMatch = byId.get(`m_r2_${nextMatchNumber}`);
      if (nextMatch) {
        nextMatch.playerIds[nextSlot] = r1Match.winnerId;
        if (nextMatch.playerIds[0] && nextMatch.playerIds[1]) {
          nextMatch.status = 'ready';
        }
      }
    }
  }

  return { matches, totalRounds, seedMap: shuffled };
}

function buildPointsMatches(participantIds, tableSize, totalRounds) {
  const n = participantIds.length;
  const numTables = Math.max(1, Math.min(Math.ceil(n / tableSize), Math.floor(n / 2)));
  const matches = [];

  for (let round = 1; round <= totalRounds; round += 1) {
    const shuffled = shuffleArray(participantIds);
    const tables = Array.from({ length: numTables }, () => []);
    shuffled.forEach((pid, idx) => {
      tables[idx % numTables].push(pid);
    });
    tables.forEach((playerIds, tIdx) => {
      const matchNumber = tIdx + 1;
      matches.push({
        id: `m_r${round}_${matchNumber}`,
        round,
        matchNumber,
        playerIds,
        checkedInPlayerIds: [],
        roomCode: null,
        status: 'ready',
        winnerId: null,
        reasonType: null,
        note: '',
        placements: [],
        pendingReport: null,
        dispute: null,
        completedAt: null
      });
    });
  }

  return { matches, totalRounds };
}

export function createTournamentStore({
  storePath = process.env.TOURNAMENT_STORE_PATH || path.join(process.cwd(), 'data', 'tournaments.json'),
  adminKey = process.env.TOURNAMENT_ADMIN_KEY || process.env.FEEDBACK_ADMIN_KEY || '',
  payoutKey = process.env.PAYOUT_ENCRYPTION_KEY || '',
  emailService = null
} = {}) {
  const tournaments = new Map();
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

  function loadFromDisk() {
    try {
      if (!fs.existsSync(storePath)) return;
      const raw = fs.readFileSync(storePath, 'utf8');
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed?.tournaments) ? parsed.tournaments : Array.isArray(parsed) ? parsed : [];
      for (const item of list) {
        if (item && typeof item === 'object' && typeof item.code === 'string') {
          tournaments.set(item.code, item);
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

  function resolveViewer(t, { hostToken = '', playerToken = '', adminKey: providedAdmin = '' } = {}) {
    const isHost = timingSafeMatch(t.hostToken, hostToken) || isAdminMatch(providedAdmin);
    let viewerParticipantId = null;
    if (playerToken) {
      const matched = t.participants.find((p) => timingSafeMatch(p.token, playerToken));
      if (matched) viewerParticipantId = matched.id;
    }
    return { isHost, viewerParticipantId };
  }

  function serializeTournament(t, { isHost = false, viewerParticipantId = null } = {}) {
    prunePending(t);
    const ipCounts = new Map();
    for (const p of t.participants) {
      if (p.ipHash) ipCounts.set(p.ipHash, (ipCounts.get(p.ipHash) || 0) + 1);
    }

    const payoutPublic = t.payout
      ? {
          status: t.payout.status || 'unpaid',
          methodType: t.payout.methodType || null,
          providerName: t.payout.providerName || null,
          accountMasked: t.payout.accountMasked || null,
          nameMatches: typeof t.payout.nameMatches === 'boolean' ? t.payout.nameMatches : null,
          proofNote: t.payout.proofNote || '',
          submittedAt: t.payout.submittedAt || null,
          paidAt: t.payout.paidAt || null
        }
      : {
          status: 'unpaid',
          methodType: null,
          providerName: null,
          accountMasked: null,
          nameMatches: null,
          proofNote: '',
          submittedAt: null,
          paidAt: null
        };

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
      tableSize: t.tableSize,
      totalRounds: t.totalRounds,
      scheduleText: t.scheduleText || '',
      prize: t.prize,
      prizeSource: t.prizeSource || 'Dana Penyelenggara',
      prizeReady: t.prizeReady !== false,
      disputeWindowHours: Number.isFinite(t.disputeWindowHours) ? t.disputeWindowHours : 24,
      disputeWindowEndsAt: t.disputeWindowEndsAt || null,
      tier: t.tier || 1,
      nextTournamentCode: t.nextTournamentCode || null,
      rules: t.rules,
      drawCommitHash: t.drawCommitHash || null,
      drawSeedReveal: t.status === 'active' || t.status === 'dispute_window' || t.status === 'payout_pending' || t.status === 'finished' ? t.drawSeedReveal || null : null,
      participantCount: t.participants.length,
      pendingHoldCount: (t.pendingRegistrations || []).length,
      participants: t.participants.map((p) => {
        const displayName = p.displayName || p.name;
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
          ipFlag: isHost && p.ipHash && (ipCounts.get(p.ipHash) || 0) > 1,
          seed: p.seed || null,
          status: p.status || 'registered',
          points: p.points || 0,
          wins: p.wins || 0,
          losses: p.losses || 0,
          matchesPlayed: p.matchesPlayed || 0,
          joinedAt: p.joinedAt
        };
      }),
      standings: buildSortedStandings(t),
      matches: t.matches.map((m) => ({
        id: m.id,
        round: m.round,
        matchNumber: m.matchNumber,
        playerIds: m.playerIds.slice(),
        checkedInPlayerIds: Array.isArray(m.checkedInPlayerIds) ? m.checkedInPlayerIds.slice() : [],
        roomCode: m.roomCode,
        status: m.status,
        winnerId: m.winnerId,
        reasonType: m.reasonType || null,
        note: m.note || '',
        placements: Array.isArray(m.placements) ? m.placements.slice() : [],
        pendingReport: m.pendingReport ? { ...m.pendingReport } : null,
        dispute: m.dispute ? { ...m.dispute } : null,
        completedAt: m.completedAt
      })),
      payout: payoutPublic,
      auditLog: isHost ? (t.auditLog || []).slice(-40) : [],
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
      tableSize: t.tableSize,
      totalRounds: t.totalRounds,
      scheduleText: t.scheduleText || '',
      prize: t.prize,
      prizeReady: t.prizeReady !== false,
      participantCount: t.participants.length,
      pendingHoldCount: (t.pendingRegistrations || []).length,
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
      if (s === 'active' || s === 'dispute_window' || s === 'payout_pending') return 1;
      if (s === 'finished') return 2;
      return 3;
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
    if (gameId === 'catur') {
      format = 'bracket';
    }

    const rawMax = Number(input.maxPlayers);
    let maxPlayers = 8;
    let tableSize = 2;
    let totalRounds = 1;

    if (format === 'bracket') {
      maxPlayers = ALLOWED_BRACKET_SIZES.has(rawMax) ? rawMax : 8;
      tableSize = 2;
      totalRounds = Math.round(Math.log2(maxPlayers));
    } else {
      maxPlayers = Number.isFinite(rawMax) ? Math.max(4, Math.min(16, Math.round(rawMax))) : 8;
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
      minPlayers,
      maxPlayers,
      tableSize,
      totalRounds,
      scheduleText,
      prize,
      prizeSource,
      prizeReady,
      disputeWindowHours,
      disputeWindowEndsAt: null,
      tier: 1,
      nextTournamentCode: null,
      rules,
      drawCommitHash: null,
      drawSeedReveal: null,
      pendingRegistrations: [],
      participants: [],
      matches: [],
      payout: {
        status: 'unpaid',
        methodType: null,
        providerName: null,
        accountMasked: null,
        accountEncrypted: null,
        accountName: null,
        nameMatches: null,
        claimTokenHash: null,
        claimExpiresAt: null,
        proofNote: '',
        submittedAt: null,
        paidAt: null
      },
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

  function getTournament(rawCode, tokens = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    const viewer = resolveViewer(t, tokens);
    return {
      ok: true,
      status: 200,
      isHost: viewer.isHost,
      viewerParticipantId: viewer.viewerParticipantId,
      tournament: serializeTournament(t, viewer)
    };
  }

  function validateRegistrationProfile({ fullName, displayName, email, whatsapp, ageConfirmed, rulesAccepted }) {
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

    const rawFullName = stripControlChars(typeof fullName === 'string' ? fullName : '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!/^[A-Za-z]+(?:\s[A-Za-z]+)*$/.test(rawFullName) || rawFullName.length < 3 || rawFullName.length > 60) {
      return makeError(
        400,
        'INVALID_FULL_NAME',
        'Nama lengkap hanya boleh berisi huruf dan spasi (3-60 karakter).'
      );
    }
    const cleanFullName = rawFullName;

    const rawDisplay = sanitizeChatText(typeof displayName === 'string' ? displayName : '')
      .replace(/\u2014/g, '-')
      .replace(/\s+/g, ' ')
      .trim();
    if (rawDisplay && (!/^[A-Za-z]+(?:\s[A-Za-z]+)*$/.test(rawDisplay) || rawDisplay.length < 2 || rawDisplay.length > 24)) {
      return makeError(
        400,
        'INVALID_DISPLAY_NAME',
        'Nama tampilan hanya boleh berisi huruf dan spasi (2-24 karakter).'
      );
    }
    const cleanDisplay = rawDisplay || defaultDisplayName(cleanFullName);
    if (cleanDisplay.length < 2) {
      return makeError(400, 'INVALID_DISPLAY_NAME', 'Nama tampilan minimal 2 karakter.');
    }
    if (containsImpersonationOrUrl(cleanDisplay)) {
      return makeError(
        400,
        'DISPLAY_NAME_BLOCKED',
        'Nama tampilan tidak boleh memakai kata admin/panitia/resmi atau tautan.'
      );
    }

    const parsedEmail = normalizeEmail(email);
    if (!parsedEmail) {
      return makeError(400, 'INVALID_EMAIL', 'Format alamat email tidak valid.');
    }
    if (DISPOSABLE_EMAIL_DOMAINS.has(parsedEmail.domain)) {
      return makeError(
        400,
        'DISPOSABLE_EMAIL_BLOCKED',
        'Domain email sementara/sekali-pakai tidak diizinkan. Gunakan email utama kamu.'
      );
    }

    const rawWa = stripControlChars(typeof whatsapp === 'string' ? whatsapp : '').trim();
    if (rawWa && !/^[0-9]{8,16}$/.test(rawWa)) {
      return makeError(
        400,
        'INVALID_WHATSAPP',
        'Nomor WhatsApp hanya boleh berisi angka (8-16 digit).'
      );
    }
    const cleanWa = rawWa;

    return {
      ok: true,
      fullName: cleanFullName,
      displayName: cleanDisplay,
      emailRaw: parsedEmail.raw,
      normalizedEmail: parsedEmail.normalized,
      whatsapp: cleanWa
    };
  }

  async function requestRegistrationOtp(rawCode, input = {}, clientIp = '') {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (t.status !== 'registration') {
      return makeError(409, 'REGISTRATION_CLOSED', 'Pendaftaran turnamen sudah ditutup.');
    }

    const profile = validateRegistrationProfile(input);
    if (!profile.ok) return profile;

    prunePending(t);

    if (t.participants.some((p) => p.normalizedEmail && p.normalizedEmail === profile.normalizedEmail)) {
      return makeError(
        409,
        'EMAIL_ALREADY_REGISTERED',
        'Email ini sudah terdaftar di turnamen ini. Gunakan Kode Peserta atau Magic Link dari email konfirmasi.'
      );
    }

    if (
      t.participants.some(
        (p) => (p.displayName || p.name).toLowerCase() === profile.displayName.toLowerCase()
      )
    ) {
      return makeError(
        409,
        'DUPLICATE_NAME',
        `Nama tampilan "${profile.displayName}" sudah dipakai peserta lain.`
      );
    }

    const existingPendingIdx = t.pendingRegistrations.findIndex(
      (item) => item.normalizedEmail === profile.normalizedEmail
    );
    const effectiveCount =
      t.participants.length +
      t.pendingRegistrations.length -
      (existingPendingIdx >= 0 ? 1 : 0);
    if (effectiveCount >= t.maxPlayers) {
      return makeError(
        409,
        'TOURNAMENT_FULL',
        `Kuota turnamen penuh (${t.maxPlayers} slot termasuk peserta yang sedang verifikasi email).`
      );
    }

    const now = Date.now();
    if (
      existingPendingIdx >= 0 &&
      t.pendingRegistrations[existingPendingIdx].resendAvailableAt > now
    ) {
      const waitSecs = Math.ceil(
        (t.pendingRegistrations[existingPendingIdx].resendAvailableAt - now) / 1000
      );
      return makeError(
        429,
        'OTP_COOLDOWN',
        `Tunggu ${waitSecs} detik sebelum meminta kode OTP baru.`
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
      resendAfterSecs: Math.floor(RESEND_COOLDOWN_MS / 1000)
    };
  }

  async function resendRegistrationOtp(rawCode, { pendingId = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (t.status !== 'registration') {
      return makeError(409, 'REGISTRATION_CLOSED', 'Pendaftaran turnamen sudah ditutup.');
    }
    prunePending(t);
    const entry = t.pendingRegistrations.find((item) => item.pendingId === String(pendingId || '').trim());
    if (!entry) {
      return makeError(
        404,
        'PENDING_NOT_FOUND',
        'Sesi OTP tidak ditemukan atau sudah kedaluwarsa. Silakan daftar ulang.'
      );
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
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (t.status !== 'registration') {
      return makeError(409, 'REGISTRATION_CLOSED', 'Pendaftaran turnamen sudah ditutup.');
    }
    prunePending(t);
    const idx = t.pendingRegistrations.findIndex((item) => item.pendingId === String(pendingId || '').trim());
    if (idx === -1) {
      return makeError(
        404,
        'PENDING_NOT_FOUND',
        'Sesi verifikasi kedaluwarsa. Silakan ulangi pendaftaran.'
      );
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

    if (t.participants.length >= t.maxPlayers) {
      t.pendingRegistrations.splice(idx, 1);
      persistToDisk();
      return makeError(409, 'TOURNAMENT_FULL', `Kuota turnamen sudah penuh (${t.maxPlayers} peserta).`);
    }

    t.pendingRegistrations.splice(idx, 1);
    const participantId = `tp_${crypto.randomBytes(6).toString('hex')}`;
    const playerToken = crypto.randomBytes(16).toString('hex');
    const participantCode = generateParticipantCode(t);
    const magicToken = crypto.randomBytes(16).toString('hex');

    t.participants.push({
      id: participantId,
      token: playerToken,
      participantCode,
      magicToken,
      name: entry.displayName,
      displayName: entry.displayName,
      fullName: entry.fullName,
      email: entry.email,
      normalizedEmail: entry.normalizedEmail,
      whatsapp: entry.whatsapp,
      contact: '',
      ipHash: entry.ipHash,
      seed: null,
      status: 'registered',
      points: 0,
      wins: 0,
      losses: 0,
      matchesPlayed: 0,
      joinedAt: now
    });
    appendAudit(t, 'PARTICIPANT_VERIFIED', `${entry.displayName} (${maskEmail(entry.email)})`);
    t.updatedAt = now;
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
      participantId,
      participantCode,
      playerToken,
      tournament: serializeTournament(t, { isHost: false, viewerParticipantId: participantId })
    };
  }

  function authByCode(rawCode, { participantCode = '', magicToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }

    const cleanPCode = normalizeCode(participantCode);
    const cleanMagic = String(magicToken || '').trim();
    const matched = t.participants.find(
      (p) =>
        (cleanPCode && p.participantCode && timingSafeMatch(p.participantCode, cleanPCode)) ||
        (cleanMagic && p.magicToken && timingSafeMatch(p.magicToken, cleanMagic))
    );
    if (!matched) {
      return makeError(401, 'INVALID_PARTICIPANT_CODE', 'Kode Peserta atau Magic Link tidak valid.');
    }

    return {
      ok: true,
      status: 200,
      participantId: matched.id,
      playerToken: matched.token,
      displayName: matched.displayName || matched.name,
      tournament: serializeTournament(t, { isHost: false, viewerParticipantId: matched.id })
    };
  }

  /**
   * Direct join is reserved for Host/Admin manual roster addition (legacy / testing).
   * Public users must register via OTP email verification.
   */
  function joinTournament(rawCode, input = {}, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    const isHost = timingSafeMatch(t.hostToken, hostToken) || isAdminMatch(providedAdmin);
    if (!isHost) {
      return makeError(
        403,
        'OTP_REQUIRED',
        'Pendaftaran peserta wajib melalui verifikasi OTP email.'
      );
    }
    if (t.status !== 'registration') {
      return makeError(409, 'REGISTRATION_CLOSED', 'Pendaftaran turnamen sudah ditutup.');
    }
    if (t.participants.length >= t.maxPlayers) {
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
    if (!cleanName) {
      return makeError(400, 'INVALID_NAME', 'Masukkan nama peserta terlebih dahulu.');
    }

    const duplicate = t.participants.some(
      (p) => (p.displayName || p.name).toLowerCase() === cleanName.toLowerCase()
    );
    if (duplicate) {
      return makeError(409, 'DUPLICATE_NAME', `Nama "${cleanName}" sudah terdaftar di turnamen ini.`);
    }

    const cleanFullName = sanitizeField(input.fullName, cleanName, 60);
    const cleanContact = sanitizeField(input.contact, '', 60);
    const participantId = `tp_${crypto.randomBytes(6).toString('hex')}`;
    const playerToken = crypto.randomBytes(16).toString('hex');
    const participantCode = generateParticipantCode(t);
    const magicToken = crypto.randomBytes(16).toString('hex');
    const now = Date.now();

    t.participants.push({
      id: participantId,
      token: playerToken,
      participantCode,
      magicToken,
      name: cleanName,
      displayName: cleanName,
      fullName: cleanFullName,
      email: input.email ? String(input.email).trim().toLowerCase() : '',
      normalizedEmail: '',
      whatsapp: '',
      contact: cleanContact,
      ipHash: '',
      seed: null,
      status: 'registered',
      points: 0,
      wins: 0,
      losses: 0,
      matchesPlayed: 0,
      joinedAt: now
    });
    appendAudit(t, 'ADMIN_ADD_PARTICIPANT', cleanName);
    t.updatedAt = now;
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

  function leaveTournament(rawCode, { participantId = '', hostToken = '', playerToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (t.status !== 'registration') {
      return makeError(409, 'ALREADY_STARTED', 'Turnamen sudah berjalan, peserta tidak dapat keluar dari daftar.');
    }

    const viewer = resolveViewer(t, { hostToken, playerToken, adminKey: providedAdmin });
    const targetId = viewer.isHost
      ? String(participantId || '').trim() || viewer.viewerParticipantId
      : viewer.viewerParticipantId;

    if (!viewer.isHost && !viewer.viewerParticipantId) {
      return makeError(401, 'UNAUTHORIZED', 'Token peserta atau host tidak valid.');
    }
    if (!targetId) {
      return makeError(400, 'MISSING_PARTICIPANT', 'Pilih peserta yang ingin dihapus.');
    }
    if (!viewer.isHost && targetId !== viewer.viewerParticipantId) {
      return makeError(403, 'FORBIDDEN', 'Anda hanya bisa membatalkan pendaftaran diri sendiri.');
    }

    const idx = t.participants.findIndex((p) => p.id === targetId);
    if (idx === -1) {
      return makeError(404, 'PARTICIPANT_NOT_FOUND', 'Peserta tidak ditemukan.');
    }

    const [removed] = t.participants.splice(idx, 1);
    appendAudit(t, viewer.isHost ? 'ADMIN_REMOVE_PARTICIPANT' : 'PARTICIPANT_WITHDRAW', removed.displayName || removed.name);
    t.updatedAt = Date.now();
    persistToDisk();

    const nextViewer = resolveViewer(t, { hostToken, playerToken, adminKey: providedAdmin });
    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, nextViewer)
    };
  }

  function startTournament(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (!timingSafeMatch(t.hostToken, hostToken) && !isAdminMatch(providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia (Host) yang dapat memulai turnamen.');
    }
    if (t.status !== 'registration') {
      return makeError(409, 'ALREADY_STARTED', 'Turnamen sudah dimulai.');
    }
    if (t.participants.length < 2) {
      return makeError(400, 'NOT_ENOUGH_PLAYERS', 'Minimal dibutuhkan 2 peserta untuk memulai turnamen.');
    }

    const seedReveal = crypto.randomBytes(16).toString('hex');
    const commitHash = sha256Hex(seedReveal);
    t.drawSeedReveal = seedReveal;
    t.drawCommitHash = commitHash;
    t.pendingRegistrations = [];

    const ids = t.participants.map((p) => p.id);
    if (t.format === 'bracket') {
      const built = buildBracketMatches(ids);
      t.matches = built.matches;
      t.totalRounds = built.totalRounds;
      built.seedMap.forEach((pid, idx) => {
        const p = t.participants.find((item) => item.id === pid);
        if (p) p.seed = idx + 1;
      });
    } else {
      const built = buildPointsMatches(ids, t.tableSize, t.totalRounds);
      t.matches = built.matches;
      t.totalRounds = built.totalRounds;
    }

    const now = Date.now();
    t.status = 'active';
    t.startedAt = now;
    t.updatedAt = now;
    appendAudit(t, 'START_TOURNAMENT', `${t.participants.length} peserta, hash=${commitHash.slice(0, 12)}`);
    persistToDisk();

    if (emailService) {
      const byId = new Map(t.participants.map((p) => [p.id, p]));
      for (const p of t.participants) {
        if (!p.email) continue;
        const r1 = t.matches.find((m) => m.round === 1 && m.playerIds.includes(p.id));
        let opponentText = 'Cek halaman bagan untuk lawan kamu.';
        if (r1) {
          if (r1.reasonType === 'bye') {
            opponentText = 'Lolos otomatis (BYE) ke ronde berikutnya!';
          } else {
            const others = r1.playerIds
              .filter((pid) => pid && pid !== p.id)
              .map((pid) => byId.get(pid)?.displayName || 'Lawan');
            opponentText = others.length ? `Lawan: ${others.join(', ')}` : opponentText;
          }
        }
        emailService
          .sendBracketAnnouncedEmail({
            to: p.email,
            displayName: p.displayName || p.name,
            tournamentTitle: t.title,
            tournamentCode: t.code,
            opponentText,
            scheduleText: t.scheduleText
          })
          .catch(() => {});
      }
    }

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, { isHost: true })
    };
  }

  function checkInMatch(rawCode, matchId, { playerToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (t.status !== 'active') {
      return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen belum aktif.');
    }
    const viewer = resolveViewer(t, { playerToken });
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) {
      return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');
    }
    if (!viewer.viewerParticipantId || !m.playerIds.includes(viewer.viewerParticipantId)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya peserta di match ini yang bisa melakukan check-in.');
    }
    if (m.status !== 'ready') {
      return makeError(409, 'MATCH_NOT_READY', 'Match ini belum siap untuk check-in.');
    }

    if (!Array.isArray(m.checkedInPlayerIds)) m.checkedInPlayerIds = [];
    if (!m.checkedInPlayerIds.includes(viewer.viewerParticipantId)) {
      m.checkedInPlayerIds.push(viewer.viewerParticipantId);
    }
    const p = t.participants.find((item) => item.id === viewer.viewerParticipantId);
    if (p && p.status === 'registered') {
      p.status = 'checked_in';
    }
    t.updatedAt = Date.now();
    persistToDisk();

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, viewer)
    };
  }

  function attachMatchRoom(rawCode, matchId, { roomCode = '', hostToken = '', playerToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (t.status !== 'active') {
      return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen belum aktif atau sudah selesai.');
    }
    const viewer = resolveViewer(t, { hostToken, playerToken, adminKey: providedAdmin });
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) {
      return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');
    }
    const isInMatch = Boolean(viewer.viewerParticipantId && m.playerIds.includes(viewer.viewerParticipantId));
    if (!viewer.isHost && !isInMatch) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia atau pemain di meja ini yang dapat menautkan kode room.');
    }
    if (m.status !== 'ready') {
      return makeError(409, 'MATCH_NOT_READY', 'Meja pertandingan ini belum siap atau sudah selesai.');
    }

    const cleanRoomCode = normalizeCode(roomCode);
    if (cleanRoomCode.length < 4 || cleanRoomCode.length > 12) {
      return makeError(400, 'INVALID_ROOM_CODE', 'Kode room harus 4 hingga 12 huruf/angka.');
    }

    m.roomCode = cleanRoomCode;
    t.updatedAt = Date.now();
    persistToDisk();

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, viewer)
    };
  }

  function reportMatchResult(rawCode, matchId, { winnerId = '', placements = null, playerToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (t.status !== 'active') {
      return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen belum aktif atau sudah selesai.');
    }
    const viewer = resolveViewer(t, { playerToken });
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) {
      return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');
    }
    if (!viewer.viewerParticipantId || !m.playerIds.includes(viewer.viewerParticipantId)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya peserta di pertandingan ini yang dapat melapor hasil.');
    }
    if (m.status !== 'ready') {
      return makeError(409, 'MATCH_NOT_READY', 'Pertandingan belum siap atau sudah disahkan.');
    }

    const reporter = t.participants.find((p) => p.id === viewer.viewerParticipantId);
    let reportWinner = null;
    let reportPlacements = [];

    if (t.format === 'bracket') {
      const cleanWinner = String(winnerId || '').trim();
      if (!cleanWinner || !m.playerIds.includes(cleanWinner)) {
        return makeError(400, 'INVALID_WINNER', 'Pemenang harus merupakan peserta di pertandingan ini.');
      }
      reportWinner = cleanWinner;
      reportPlacements = [cleanWinner];
    } else {
      if (!Array.isArray(placements) || placements.length !== m.playerIds.length) {
        return makeError(400, 'INVALID_PLACEMENTS', 'Urutan juara harus mencakup semua pemain di meja ini.');
      }
      const unique = new Set(placements);
      if (unique.size !== m.playerIds.length || !m.playerIds.every((pid) => unique.has(pid))) {
        return makeError(400, 'INVALID_PLACEMENTS', 'Urutan juara tidak cocok dengan pemain di meja ini.');
      }
      reportPlacements = placements.slice();
      reportWinner = reportPlacements[0];
    }

    const now = Date.now();
    m.pendingReport = {
      reportedById: viewer.viewerParticipantId,
      reportedByName: reporter ? reporter.displayName || reporter.name : 'Peserta',
      winnerId: reportWinner,
      placements: reportPlacements,
      reportedAt: now
    };
    t.updatedAt = now;
    persistToDisk();

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, viewer)
    };
  }

  function disputeMatch(rawCode, matchId, { reason = '', playerToken = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (t.status !== 'active' && t.status !== 'dispute_window') {
      return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen tidak dalam masa pertandingan atau sanggahan.');
    }
    if (typeof reason === 'string' && containsDangerousCodePattern(reason)) {
      return makeError(400, 'INVALID_INPUT', 'Alasan sengketa mengandung karakter yang tidak diizinkan.');
    }
    const cleanReason = sanitizeField(reason, '', 240);
    if (cleanReason.length < 5) {
      return makeError(400, 'INVALID_REASON', 'Tuliskan alasan laporan/sengketa minimal 5 karakter.');
    }

    const viewer = resolveViewer(t, { playerToken });
    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) {
      return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');
    }
    if (!viewer.viewerParticipantId || !m.playerIds.includes(viewer.viewerParticipantId)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya peserta di pertandingan ini yang dapat mengajukan sengketa.');
    }

    const reporter = t.participants.find((p) => p.id === viewer.viewerParticipantId);
    const now = Date.now();
    m.status = 'disputed';
    m.dispute = {
      reportedById: viewer.viewerParticipantId,
      reportedByName: reporter ? reporter.displayName || reporter.name : 'Peserta',
      reason: cleanReason,
      reportedAt: now
    };
    appendAudit(t, 'MATCH_DISPUTED', `${m.id}: ${cleanReason}`);
    t.updatedAt = now;
    persistToDisk();

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, viewer)
    };
  }

  function setMatchResult(
    rawCode,
    matchId,
    { winnerId = '', placements = null, reasonType = 'normal', note = '', hostToken = '', adminKey: providedAdmin = '' } = {}
  ) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (!timingSafeMatch(t.hostToken, hostToken) && !isAdminMatch(providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia (Host) yang dapat mengesahkan hasil pertandingan.');
    }
    if (t.status !== 'active' && t.status !== 'dispute_window') {
      return makeError(409, 'TOURNAMENT_NOT_ACTIVE', 'Turnamen belum aktif atau sudah selesai.');
    }

    const m = t.matches.find((item) => item.id === String(matchId || '').trim());
    if (!m) {
      return makeError(404, 'MATCH_NOT_FOUND', 'Pertandingan tidak ditemukan.');
    }
    if (m.status === 'pending') {
      return makeError(409, 'MATCH_NOT_READY', 'Pertandingan ini masih menunggu pemenang babak sebelumnya.');
    }

    const cleanReasonType = ['normal', 'wo', 'timeout', 'dispute_decision', 'dq'].includes(String(reasonType || '').toLowerCase())
      ? String(reasonType).toLowerCase()
      : 'normal';
    const cleanNote = sanitizeField(note, '', 180);
    const now = Date.now();

    if (t.format === 'bracket') {
      if (m.playerIds.some((pid) => !pid)) {
        return makeError(409, 'MATCH_BYE_LOCKED', 'Pertandingan BYE otomatis sudah selesai.');
      }
      const cleanWinner = String(winnerId || '').trim();
      if (!cleanWinner || !m.playerIds.includes(cleanWinner)) {
        return makeError(400, 'INVALID_WINNER', 'Pemenang harus merupakan peserta di pertandingan ini.');
      }

      const loserId = m.playerIds.find((pid) => pid !== cleanWinner) || null;

      if (m.round < t.totalRounds) {
        const nextRound = m.round + 1;
        const nextMatchNumber = Math.floor((m.matchNumber - 1) / 2) + 1;
        const nextSlot = (m.matchNumber - 1) % 2;
        const nextMatch = t.matches.find((item) => item.id === `m_r${nextRound}_${nextMatchNumber}`);
        if (nextMatch) {
          if (nextMatch.status === 'completed') {
            return makeError(409, 'NEXT_MATCH_COMPLETED', 'Babak selanjutnya sudah selesai sehingga hasil ini tidak dapat diubah.');
          }
          const prevSlotVal = nextMatch.playerIds[nextSlot];
          nextMatch.playerIds[nextSlot] = cleanWinner;
          if (prevSlotVal !== cleanWinner) {
            nextMatch.roomCode = null;
            nextMatch.pendingReport = null;
            nextMatch.checkedInPlayerIds = [];
          }
          if (nextMatch.playerIds[0] && nextMatch.playerIds[1]) {
            nextMatch.status = 'ready';
          }
        }
      } else {
        t.championId = cleanWinner;
        t.runnerUpId = loserId;
        t.thirdPlaceId = null;
        const winHrs = Number.isFinite(t.disputeWindowHours) ? t.disputeWindowHours : 24;
        if (winHrs > 0) {
          t.status = 'dispute_window';
          t.disputeWindowEndsAt = now + winHrs * 60 * 60 * 1000;
        } else {
          t.status = 'payout_pending';
          t.disputeWindowEndsAt = now;
        }
      }

      const winnerObj = t.participants.find((p) => p.id === cleanWinner);
      const loserObj = t.participants.find((p) => p.id === loserId);
      if (winnerObj) {
        winnerObj.wins = (winnerObj.wins || 0) + 1;
        winnerObj.matchesPlayed = (winnerObj.matchesPlayed || 0) + 1;
        winnerObj.status = m.round === t.totalRounds ? 'champion' : 'active';
      }
      if (loserObj) {
        loserObj.losses = (loserObj.losses || 0) + 1;
        loserObj.matchesPlayed = (loserObj.matchesPlayed || 0) + 1;
        loserObj.status = cleanReasonType === 'wo' ? 'wo' : cleanReasonType === 'dq' ? 'dq' : 'eliminated';
      }

      m.winnerId = cleanWinner;
      m.placements = [cleanWinner];
      m.reasonType = cleanReasonType;
      m.note = cleanNote;
      m.status = 'completed';
      m.pendingReport = null;
      m.dispute = null;
      m.completedAt = now;
      appendAudit(t, 'SET_MATCH_RESULT', `${m.id} -> ${winnerObj?.displayName || cleanWinner} (${cleanReasonType})`);
    } else {
      if (!Array.isArray(placements) || placements.length !== m.playerIds.length) {
        return makeError(400, 'INVALID_PLACEMENTS', 'Urutan juara harus mencakup semua pemain di meja ini.');
      }
      const unique = new Set(placements);
      if (unique.size !== m.playerIds.length || !m.playerIds.every((pid) => unique.has(pid))) {
        return makeError(400, 'INVALID_PLACEMENTS', 'Urutan juara tidak cocok dengan pemain di meja ini.');
      }

      m.placements = placements.slice();
      m.winnerId = placements[0];
      m.reasonType = cleanReasonType;
      m.note = cleanNote;
      m.status = 'completed';
      m.pendingReport = null;
      m.dispute = null;
      m.completedAt = now;

      recomputePointsStandings(t);
      const allDone = t.matches.every((item) => item.status === 'completed');
      if (allDone) {
        const standings = buildSortedStandings(t);
        t.championId = standings[0]?.id || null;
        t.runnerUpId = standings[1]?.id || null;
        t.thirdPlaceId = standings[2]?.id || null;
        const champObj = t.participants.find((p) => p.id === t.championId);
        if (champObj) champObj.status = 'champion';
        const winHrs = Number.isFinite(t.disputeWindowHours) ? t.disputeWindowHours : 24;
        if (winHrs > 0) {
          t.status = 'dispute_window';
          t.disputeWindowEndsAt = now + winHrs * 60 * 60 * 1000;
        } else {
          t.status = 'payout_pending';
          t.disputeWindowEndsAt = now;
        }
      }
      appendAudit(t, 'SET_MATCH_RESULT', `${m.id} (${cleanReasonType})`);
    }

    t.updatedAt = now;
    persistToDisk();

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, { isHost: true })
    };
  }

  async function sendWinnerClaim(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (!timingSafeMatch(t.hostToken, hostToken) && !isAdminMatch(providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat mengirim tautan klaim hadiah.');
    }
    if (!t.championId) {
      return makeError(409, 'NO_CHAMPION', 'Belum ada juara yang ditetapkan.');
    }
    const champ = t.participants.find((p) => p.id === t.championId);
    if (!champ) {
      return makeError(404, 'CHAMPION_NOT_FOUND', 'Data pemenang tidak ditemukan.');
    }
    const openDispute = t.matches.some((m) => m.status === 'disputed');
    if (openDispute) {
      return makeError(409, 'DISPUTE_OPEN', 'Selesaikan sengketa yang masih terbuka sebelum memproses hadiah.');
    }

    const claimToken = crypto.randomBytes(20).toString('hex');
    const now = Date.now();
    t.status = 'payout_pending';
    t.payout = {
      ...(t.payout || {}),
      status: 'claim_sent',
      claimTokenHash: sha256Hex(claimToken),
      claimExpiresAt: now + CLAIM_EXPIRY_MS
    };
    appendAudit(t, 'SEND_WINNER_CLAIM', `Dikirim ke ${champ.displayName || champ.name}`);
    t.updatedAt = now;
    persistToDisk();

    if (emailService && champ.email) {
      const sent = await emailService.sendWinnerClaimEmail({
        to: champ.email,
        fullName: champ.fullName || champ.displayName || champ.name,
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

  function submitWinnerPayout(
    rawCode,
    { claimToken = '', methodType = '', providerName = '', accountNumber = '', accountName = '' } = {}
  ) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (!t.payout?.claimTokenHash || !claimToken) {
      return makeError(401, 'INVALID_CLAIM_TOKEN', 'Tautan klaim hadiah tidak valid.');
    }
    if (!timingSafeMatch(t.payout.claimTokenHash, sha256Hex(String(claimToken).trim()))) {
      return makeError(401, 'INVALID_CLAIM_TOKEN', 'Tautan klaim hadiah tidak cocok.');
    }
    const now = Date.now();
    if (t.payout.claimExpiresAt && t.payout.claimExpiresAt < now) {
      return makeError(410, 'CLAIM_EXPIRED', 'Tautan klaim hadiah sudah kedaluwarsa (72 jam). Hubungi panitia.');
    }
    if (
      [providerName, accountNumber, accountName].some(
        (v) => typeof v === 'string' && containsDangerousCodePattern(v)
      )
    ) {
      return makeError(400, 'INVALID_INPUT', 'Input mengandung pola yang tidak diizinkan.');
    }

    const cleanMethod = methodType === 'bank' ? 'bank' : 'ewallet';
    const cleanProvider = sanitizeField(providerName, '', 32);
    const cleanAccountNum = String(accountNumber || '').replace(/[^0-9]/g, '');
    const cleanAccountName = stripControlChars(String(accountName || '')).slice(0, 60);

    if (!cleanProvider) {
      return makeError(400, 'INVALID_PROVIDER', 'Pilih nama e-wallet atau bank tujuan.');
    }
    if (cleanMethod === 'ewallet') {
      if (!/^(08|628)[0-9]{7,13}$/.test(cleanAccountNum)) {
        return makeError(400, 'INVALID_EWALLET', 'Nomor e-wallet harus nomor ponsel valid (08... / 628...).');
      }
    } else if (cleanAccountNum.length < 6 || cleanAccountNum.length > 20) {
      return makeError(400, 'INVALID_BANK_ACCOUNT', 'Nomor rekening bank harus 6 hingga 20 digit.');
    }
    if (cleanAccountName.length < 3) {
      return makeError(400, 'INVALID_ACCOUNT_NAME', 'Masukkan nama pemilik rekening/e-wallet.');
    }

    const champ = t.participants.find((p) => p.id === t.championId);
    const champFull = String(champ?.fullName || champ?.name || '').trim().toLowerCase();
    const nameMatches = Boolean(champFull && cleanAccountName.toLowerCase() === champFull);

    t.payout = {
      ...t.payout,
      status: 'submitted',
      methodType: cleanMethod,
      providerName: cleanProvider,
      accountMasked: maskAccountNumber(cleanAccountNum),
      accountEncrypted: encryptSecret(cleanAccountNum),
      accountName: cleanAccountName,
      nameMatches,
      submittedAt: now
    };
    appendAudit(t, 'WINNER_SUBMITTED_PAYOUT', `${cleanProvider} ${t.payout.accountMasked} (cocok nama: ${nameMatches ? 'YA' : 'TIDAK'})`);
    t.updatedAt = now;
    persistToDisk();

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, { isHost: false, viewerParticipantId: t.championId })
    };
  }

  function getAdminPayout(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (!timingSafeMatch(t.hostToken, hostToken) && !isAdminMatch(providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat membuka data pencairan hadiah.');
    }
    const champ = t.participants.find((p) => p.id === t.championId);
    const decrypted = t.payout?.accountEncrypted ? decryptSecret(t.payout.accountEncrypted) : '';
    appendAudit(t, 'VIEW_PAYOUT_DATA', `Admin membuka data pencairan ${champ?.displayName || '-'}`);
    t.updatedAt = Date.now();
    persistToDisk();

    return {
      ok: true,
      status: 200,
      payoutDetail: {
        status: t.payout?.status || 'unpaid',
        methodType: t.payout?.methodType || null,
        providerName: t.payout?.providerName || null,
        accountNumber: decrypted,
        accountMasked: t.payout?.accountMasked || null,
        accountName: t.payout?.accountName || null,
        registeredFullName: champ?.fullName || champ?.name || null,
        nameMatches: t.payout?.nameMatches ?? null,
        proofNote: t.payout?.proofNote || '',
        submittedAt: t.payout?.submittedAt || null,
        paidAt: t.payout?.paidAt || null
      }
    };
  }

  async function markPayoutPaid(rawCode, { proofNote = '', hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (!timingSafeMatch(t.hostToken, hostToken) && !isAdminMatch(providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia yang dapat menandai hadiah sudah dibayar.');
    }
    if (!t.championId) {
      return makeError(409, 'NO_CHAMPION', 'Belum ada juara yang ditetapkan.');
    }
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
    t.updatedAt = now;
    persistToDisk();

    const champ = t.participants.find((p) => p.id === t.championId);
    if (emailService && champ?.email) {
      await emailService.sendPayoutPaidEmail({
        to: champ.email,
        fullName: champ.fullName || champ.displayName || champ.name,
        tournamentTitle: t.title,
        tournamentCode: t.code,
        prize: t.prize,
        accountMasked: t.payout.accountMasked || 'E-Wallet/Rekening',
        proofNote: cleanProof
      });
    }

    return {
      ok: true,
      status: 200,
      tournament: serializeTournament(t, { isHost: true })
    };
  }

  function deleteTournament(rawCode, { hostToken = '', adminKey: providedAdmin = '' } = {}) {
    const code = normalizeCode(rawCode);
    const t = tournaments.get(code);
    if (!t) {
      return makeError(404, 'TOURNAMENT_NOT_FOUND', 'Turnamen tidak ditemukan.');
    }
    if (!timingSafeMatch(t.hostToken, hostToken) && !isAdminMatch(providedAdmin)) {
      return makeError(401, 'UNAUTHORIZED', 'Hanya Panitia (Host) yang dapat menghapus turnamen.');
    }
    tournaments.delete(code);
    persistToDisk();
    return { ok: true, status: 200, deleted: true };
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
    joinTournament,
    leaveTournament,
    startTournament,
    checkInMatch,
    attachMatchRoom,
    reportMatchResult,
    disputeMatch,
    setMatchResult,
    sendWinnerClaim,
    submitWinnerPayout,
    getAdminPayout,
    markPayoutPaid,
    deleteTournament
  };
}
