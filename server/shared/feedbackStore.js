import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { containsDangerousCodePattern, sanitizeChatText } from './roomChat.js';
import {
  normalizeFeedbackText,
  sanitizeTechContext
} from '../../public/js/core/feedbackValidation.js';

const MAX_FEEDBACK_ITEMS = 10000;
const WEB_DISPLAY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_FEEDBACK_MSG_LEN = 600;
const MAX_FEEDBACK_NAME_LEN = 24;
const ALLOWED_CATEGORIES = new Set(['saran', 'bug', 'ui', 'lainnya']);

function parseDateBoundMs(raw, endOfDay = false) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d{10,}$/.test(s)) return Number(s);
  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    const dt = new Date(
      Number(ymd[1]),
      Number(ymd[2]) - 1,
      Number(ymd[3]),
      endOfDay ? 23 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 59 : 0,
      endOfDay ? 999 : 0
    );
    const ms = dt.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : null;
}
const ALLOWED_SOURCE_TYPES = new Set([
  'general',
  'winner_claim',
  'participant_post_match',
  'participant_survey',
  'problem_report'
]);

function sanitizeFeedbackMessage(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_FEEDBACK_MSG_LEN);
}

function mapTopicToCategory(topik, adaBug) {
  if (topik === 'Bug / Delay / Koneksi' || adaBug === true) return 'bug';
  if (topik === 'Tampilan HP / Desktop') return 'ui';
  if (topik === 'Lainnya') return 'lainnya';
  return 'saran';
}

function normalizeLoadedEntry(parsed) {
  const displayName =
    typeof parsed.displayName === 'string' && parsed.displayName.trim()
      ? parsed.displayName.trim()
      : typeof parsed.name === 'string' && parsed.name.trim()
        ? parsed.name.trim()
        : 'Anonim';
  return {
    ...parsed,
    category: parsed.category || 'saran',
    name: parsed.name || displayName,
    displayName,
    message: parsed.message || parsed.jawabanUtama || '',
    page: parsed.page || 'landing',
    sourceType: ALLOWED_SOURCE_TYPES.has(parsed.sourceType) ? parsed.sourceType : 'general',
    claimKind: parsed.claimKind || null,
    sourceLabel: parsed.sourceLabel || null,
    tournamentCode: parsed.tournamentCode || null,
    gameName: parsed.gameName || null,
    matchId: parsed.matchId || null,
    participantId: parsed.participantId || null,
    rating: Number.isInteger(parsed.rating) ? parsed.rating : null,
    topik: parsed.topik || null,
    jawabanUtama:
      typeof parsed.jawabanUtama === 'string'
        ? parsed.jawabanUtama
        : typeof parsed.message === 'string'
          ? parsed.message
          : '',
    adaBug: typeof parsed.adaBug === 'boolean' ? parsed.adaBug : null,
    detailBug: typeof parsed.detailBug === 'string' ? parsed.detailBug : '',
    saranLain: typeof parsed.saranLain === 'string' ? parsed.saranLain : '',
    lowQuality: Boolean(parsed.lowQuality),
    rewardEligible: Boolean(parsed.rewardEligible),
    konteksTeknis: parsed.konteksTeknis || null,
    clientRequestId: parsed.clientRequestId || null,
    dibaca: Boolean(parsed.dibaca),
    anonymizedAt: parsed.anonymizedAt || null,
    createdAt: Number(parsed.createdAt) || Date.now()
  };
}

export function createFeedbackStore({
  storePath = process.env.FEEDBACK_STORE_PATH || path.join(process.cwd(), 'data', 'feedback.jsonl'),
  adminKey = process.env.FEEDBACK_ADMIN_KEY || '',
  onBeforePersist = null
} = {}) {
  const items = [];
  const normalizedKey = typeof adminKey === 'string' ? adminKey.trim() : '';
  let onPersistHook = null;

  function notifyPersist(event) {
    if (typeof onPersistHook === 'function') {
      try {
        onPersistHook(event);
      } catch {
        // Non-fatal; disk store already succeeded
      }
    }
  }

  function setOnPersist(fn) {
    onPersistHook = typeof fn === 'function' ? fn : null;
  }

  function hydrateEntries(remoteEntries = []) {
    if (!Array.isArray(remoteEntries) || !remoteEntries.length) return 0;
    const byId = new Map(items.map((entry) => [entry.id, entry]));
    let added = 0;
    for (const raw of remoteEntries) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') continue;
      if (!byId.has(raw.id)) added++;
      byId.set(raw.id, normalizeLoadedEntry(raw));
    }
    const merged = Array.from(byId.values()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const trimmed = merged.length > MAX_FEEDBACK_ITEMS ? merged.slice(-MAX_FEEDBACK_ITEMS) : merged;
    items.length = 0;
    items.push(...trimmed);
    return added;
  }

  try {
    if (fs.existsSync(storePath)) {
      const raw = fs.readFileSync(storePath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string') {
            if (items.length >= MAX_FEEDBACK_ITEMS) items.shift();
            items.push(normalizeLoadedEntry(parsed));
          }
        } catch {
          // Ignore malformed line
        }
      }
    }
  } catch {
    // Non-fatal if initial read fails
  }

  function persistAll({ throwOnError = false } = {}) {
    try {
      const dir = path.dirname(storePath);
      if (dir) fs.mkdirSync(dir, { recursive: true });
      const body = items.map((e) => JSON.stringify(e)).join('\n') + (items.length ? '\n' : '');
      fs.writeFileSync(storePath, body, 'utf8');
    } catch (err) {
      if (throwOnError) throw err;
    }
  }

  function persistAllFromList(listSnapshot) {
    const dir = path.dirname(storePath);
    if (dir) fs.mkdirSync(dir, { recursive: true });
    const body = listSnapshot.map((e) => JSON.stringify(e)).join('\n') + (listSnapshot.length ? '\n' : '');
    fs.writeFileSync(storePath, body, 'utf8');
  }

  function appendOne(entry, { throwOnError = false } = {}) {
    try {
      const dir = path.dirname(storePath);
      if (dir) fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(storePath, `${JSON.stringify(entry)}\n`, 'utf8');
    } catch (err) {
      if (throwOnError) throw err;
    }
  }

  function submit({ category, name, message, page } = {}) {
    if (typeof message !== 'string') {
      return { ok: false, status: 400, error: 'Isi masukan minimal 5 karakter.' };
    }
    if (containsDangerousCodePattern(message) || (typeof name === 'string' && containsDangerousCodePattern(name))) {
      return { ok: false, status: 400, error: 'Masukan mengandung pola kode atau skrip yang tidak diizinkan.' };
    }
    const cleanMsg = sanitizeFeedbackMessage(message);
    if (cleanMsg.length < 5) {
      return { ok: false, status: 400, error: 'Isi masukan minimal 5 karakter.' };
    }
    const rawCat = typeof category === 'string' ? category.trim().toLowerCase() : 'saran';
    const cleanCat = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : 'saran';
    const cleanName = sanitizeChatText(typeof name === 'string' ? name : '').slice(0, MAX_FEEDBACK_NAME_LEN) || 'Anonim';
    const cleanPage =
      typeof page === 'string'
        ? page.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'landing'
        : 'landing';

    const entry = normalizeLoadedEntry({
      id: `fb_${crypto.randomBytes(6).toString('hex')}`,
      category: cleanCat,
      name: cleanName,
      displayName: cleanName,
      message: cleanMsg,
      jawabanUtama: cleanMsg,
      page: cleanPage,
      sourceType: 'general',
      createdAt: Date.now()
    });

    if (items.length >= MAX_FEEDBACK_ITEMS) {
      items.shift();
      items.push(entry);
      persistAll();
    } else {
      items.push(entry);
      appendOne(entry);
    }
    notifyPersist({ type: 'upsert', entry });

    return { ok: true, entry };
  }

  function findDuplicateStructured({
    clientRequestId,
    sourceType,
    tournamentCode,
    participantId,
    matchId,
    claimKind,
    jawabanUtama
  }) {
    if (clientRequestId) {
      const byReq = items.find((item) => item.clientRequestId === clientRequestId);
      if (byReq) return byReq;
    }
    if (!tournamentCode || !participantId) return null;
    if (sourceType === 'winner_claim') {
      return (
        items.find(
          (item) =>
            item.sourceType === 'winner_claim' &&
            item.tournamentCode === tournamentCode &&
            item.participantId === participantId &&
            (item.claimKind || null) === (claimKind || null)
        ) || null
      );
    }
    if (sourceType === 'participant_post_match' || sourceType === 'participant_survey') {
      return (
        items.find(
          (item) =>
            item.sourceType === sourceType &&
            item.tournamentCode === tournamentCode &&
            item.participantId === participantId &&
            (item.matchId || '') === (matchId || '')
        ) || null
      );
    }
    if (sourceType === 'problem_report') {
      return (
        items.find(
          (item) =>
            item.sourceType === 'problem_report' &&
            item.tournamentCode === tournamentCode &&
            item.participantId === participantId &&
            (item.matchId || '') === (matchId || '') &&
            item.jawabanUtama === jawabanUtama
        ) || null
      );
    }
    return null;
  }

  function submitStructured({
    sourceType = 'general',
    claimKind = null,
    tournamentCode = null,
    gameName = null,
    matchId = null,
    participantId = null,
    displayName = 'Peserta',
    rating = null,
    topik = null,
    jawabanUtama = '',
    adaBug = null,
    detailBug = '',
    saranLain = '',
    lowQuality = false,
    rewardEligible = false,
    konteksTeknis = null,
    clientRequestId = null
  } = {}) {
    const cleanSourceType = ALLOWED_SOURCE_TYPES.has(sourceType) ? sourceType : 'general';
    const cleanTournamentCode = tournamentCode ? String(tournamentCode).trim().toUpperCase().slice(0, 16) : null;
    const cleanGameName = gameName ? normalizeFeedbackText(String(gameName)).slice(0, 60) : null;
    const cleanMatchId = matchId ? normalizeFeedbackText(String(matchId)).slice(0, 32) : null;
    const cleanParticipantId = participantId ? normalizeFeedbackText(String(participantId)).slice(0, 48) : null;
    const cleanDisplayName = sanitizeChatText(String(displayName || '')).slice(0, MAX_FEEDBACK_NAME_LEN) || 'Peserta';
    const cleanClientReqId = clientRequestId ? normalizeFeedbackText(String(clientRequestId)).slice(0, 80) : null;
    const cleanClaimKind =
      cleanSourceType === 'winner_claim'
        ? claimKind === 'runner_up_transfer'
          ? 'runner_up_transfer'
          : 'winner_original'
        : null;

    const existing = findDuplicateStructured({
      clientRequestId: cleanClientReqId,
      sourceType: cleanSourceType,
      tournamentCode: cleanTournamentCode,
      participantId: cleanParticipantId,
      matchId: cleanMatchId,
      claimKind: cleanClaimKind,
      jawabanUtama
    });
    if (existing) {
      return { ok: true, entry: existing, duplicate: true };
    }

    let sourceLabel = null;
    if (cleanSourceType === 'winner_claim' && cleanTournamentCode) {
      sourceLabel = `Juara Turnamen ${cleanTournamentCode} - ${cleanGameName || cleanTournamentCode}`;
    } else if (cleanTournamentCode) {
      sourceLabel = `Turnamen ${cleanTournamentCode}${cleanGameName ? ` - ${cleanGameName}` : ''}`;
    }

    const cleanTech = sanitizeTechContext(konteksTeknis, {
      tournamentCode: cleanTournamentCode,
      matchId: cleanMatchId
    });

    const summaryMsg =
      jawabanUtama ||
      detailBug ||
      saranLain ||
      (Number.isInteger(rating) ? `Rating ${rating}/5` : '-');

    const entry = normalizeLoadedEntry({
      id: `fb_${crypto.randomBytes(6).toString('hex')}`,
      category: mapTopicToCategory(topik, adaBug),
      name: cleanDisplayName,
      displayName: cleanDisplayName,
      message: summaryMsg.slice(0, 1000),
      page: cleanTournamentCode ? `turnamen-${cleanTournamentCode}` : 'turnamen',
      sourceType: cleanSourceType,
      claimKind: cleanClaimKind,
      sourceLabel,
      tournamentCode: cleanTournamentCode,
      gameName: cleanGameName,
      matchId: cleanMatchId,
      participantId: cleanParticipantId,
      rating: Number.isInteger(rating) ? rating : null,
      topik: topik || null,
      jawabanUtama: typeof jawabanUtama === 'string' ? jawabanUtama : '',
      adaBug: typeof adaBug === 'boolean' ? adaBug : null,
      detailBug: typeof detailBug === 'string' ? detailBug : '',
      saranLain: typeof saranLain === 'string' ? saranLain : '',
      lowQuality: Boolean(lowQuality),
      rewardEligible: Boolean(rewardEligible),
      konteksTeknis: cleanTech,
      clientRequestId: cleanClientReqId,
      dibaca: false,
      anonymizedAt: null,
      createdAt: Date.now()
    });

    try {
      if (typeof onBeforePersist === 'function') {
        onBeforePersist(entry);
      }
      if (items.length >= MAX_FEEDBACK_ITEMS) {
        const snapshot = items.slice(1);
        snapshot.push(entry);
        persistAllFromList(snapshot);
        items.shift();
        items.push(entry);
      } else {
        appendOne(entry, { throwOnError: true });
        items.push(entry);
      }
    } catch {
      return {
        ok: false,
        status: 500,
        code: 'FEEDBACK_PERSIST_FAILED',
        error: 'Masukan belum tersimpan, coba lagi.'
      };
    }

    notifyPersist({ type: 'upsert', entry });
    return { ok: true, entry, duplicate: false };
  }

  function verifyAdminKey(provided) {
    if (!normalizedKey) {
      return { ok: false, status: 503, error: 'FEEDBACK_ADMIN_KEY belum dikonfigurasi di server.' };
    }
    const candidate = typeof provided === 'string' ? provided.trim() : '';
    const a = Buffer.from(normalizedKey, 'utf8');
    const b = Buffer.from(candidate, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, status: 401, error: 'Kunci admin tidak valid.' };
    }
    return { ok: true };
  }

  function list(filters = {}) {
    const src = typeof filters?.sourceType === 'string' ? filters.sourceType.trim() : '';
    const rawCat = typeof filters?.category === 'string' ? filters.category.trim().toLowerCase() : '';
    const filterCat = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : '';
    const code = typeof filters?.tournamentCode === 'string' ? filters.tournamentCode.trim().toUpperCase() : '';
    const rawRating = Number(filters?.rating);
    const filterRating = Number.isInteger(rawRating) && rawRating >= 1 && rawRating <= 5 ? rawRating : null;
    const adaBugFilter =
      filters?.adaBug === true || filters?.adaBug === 'true'
        ? true
        : filters?.adaBug === false || filters?.adaBug === 'false'
          ? false
          : null;
    const unreadOnly = filters?.unreadOnly === true || filters?.unreadOnly === 'true';
    const lowQualityOnly = filters?.lowQualityOnly === true || filters?.lowQualityOnly === 'true';
    const includeArchived = filters?.includeArchived === true || filters?.includeArchived === 'true';
    const webOnly = filters?.webOnly === true || filters?.webOnly === 'true';
    const fromMs = parseDateBoundMs(filters?.from ?? filters?.fromDate, false);
    const toMs = parseDateBoundMs(filters?.to ?? filters?.toDate, true);
    const now = Number(filters?.nowMs) || Date.now();
    const cutoffMs = webOnly && !includeArchived && fromMs === null && toMs === null ? now - WEB_DISPLAY_DAYS * DAY_MS : null;

    return items
      .filter((item) => {
        const createdAt = Number(item.createdAt || 0);
        if (cutoffMs !== null && createdAt < cutoffMs) return false;
        if (fromMs !== null && createdAt < fromMs) return false;
        if (toMs !== null && createdAt > toMs) return false;
        if (src && item.sourceType !== src) return false;
        if (filterCat && (item.category || 'saran') !== filterCat) return false;
        if (code && (item.tournamentCode || '').toUpperCase() !== code) return false;
        if (filterRating !== null && item.rating !== filterRating) return false;
        if (adaBugFilter !== null && item.adaBug !== adaBugFilter) return false;
        if (unreadOnly && item.dibaca) return false;
        if (lowQualityOnly && !item.lowQuality) return false;
        return true;
      })
      .reverse();
  }

  function getSummary({ nowMs = Date.now(), includeArchived = false } = {}) {
    const archiveThreshold = nowMs - WEB_DISPLAY_DAYS * DAY_MS;
    const cutoffMs = includeArchived ? null : archiveThreshold;
    let totalCount = 0;
    let archivedCount = 0;
    let winnerCount = 0;
    let winnerSum = 0;
    let otherCount = 0;
    let otherSum = 0;
    let unreadCount = 0;
    for (const item of items) {
      const createdAt = Number(item.createdAt || 0);
      if (createdAt < archiveThreshold) {
        archivedCount += 1;
      }
      if (cutoffMs !== null && createdAt < cutoffMs) continue;
      totalCount += 1;
      if (!item.dibaca) unreadCount += 1;
      if (Number.isInteger(item.rating)) {
        if (item.sourceType === 'winner_claim') {
          winnerCount += 1;
          winnerSum += item.rating;
        } else {
          otherCount += 1;
          otherSum += item.rating;
        }
      }
    }
    return {
      totalCount,
      unreadCount,
      archivedCount,
      allTimeCount: items.length,
      webDisplayDays: WEB_DISPLAY_DAYS,
      winnerCount,
      winnerAvgRating: winnerCount > 0 ? Number((winnerSum / winnerCount).toFixed(2)) : null,
      otherCount,
      otherAvgRating: otherCount > 0 ? Number((otherSum / otherCount).toFixed(2)) : null
    };
  }

  function markRead(id, dibaca = true) {
    const target = typeof id === 'string' ? id.trim() : '';
    if (!target) return { ok: false, status: 400, error: 'ID masukan wajib diisi.' };
    const found = items.find((e) => e.id === target);
    if (!found) return { ok: false, status: 404, error: 'Masukan tidak ditemukan.' };
    found.dibaca = Boolean(dibaca);
    persistAll();
    notifyPersist({ type: 'upsert', entry: found });
    return { ok: true, entry: found };
  }

  function anonymizeParticipant(participantId, tournamentCode = null) {
    const targetPid = typeof participantId === 'string' ? participantId.trim() : '';
    if (!targetPid) return { ok: true, anonymizedCount: 0 };
    const targetCode = tournamentCode ? String(tournamentCode).trim().toUpperCase() : null;
    let anonymizedCount = 0;
    const modified = [];
    const now = Date.now();
    for (const entry of items) {
      if (entry.participantId === targetPid && (!targetCode || entry.tournamentCode === targetCode)) {
        entry.name = 'Peserta Dihapus';
        entry.displayName = 'Peserta Dihapus';
        entry.participantId = null;
        entry.anonymizedAt = now;
        anonymizedCount += 1;
        modified.push(entry);
      }
    }
    if (anonymizedCount > 0) {
      persistAll();
      notifyPersist({ type: 'upsertMany', entries: modified });
    }
    return { ok: true, anonymizedCount };
  }

  function remove(id) {
    const target = typeof id === 'string' ? id.trim() : '';
    if (!target) return false;
    const idx = items.findIndex((e) => e.id === target);
    if (idx === -1) return false;
    const [removed] = items.splice(idx, 1);
    persistAll();
    notifyPersist({ type: 'delete', id: removed?.id || target });
    return true;
  }

  return {
    submit,
    submitStructured,
    verifyAdminKey,
    list,
    getSummary,
    markRead,
    anonymizeParticipant,
    remove,
    hydrateEntries,
    setOnPersist
  };
}
