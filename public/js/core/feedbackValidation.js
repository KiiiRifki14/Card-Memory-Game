export const APP_VERSION = '2026.12';

export const FEEDBACK_LIMITS = Object.freeze({
  ratingMin: 1,
  ratingMax: 5,
  mainAnswerMin: 20,
  mainAnswerMax: 1000,
  bugDetailMax: 1000,
  otherSuggestionMax: 1000,
  postMatchCommentMax: 500,
  problemDescMin: 10,
  problemDescMax: 1000,
  lowQualityRepeatRun: 6,
  lowQualityMinUniqueRatioNum: 1,
  lowQualityMinUniqueRatioDen: 4,
  lowQualityMinCharsForRatio: 20,
  lowQualityMaxSingleWordShareNum: 3,
  lowQualityMaxSingleWordShareDen: 5,
  lowQualityMinWords: 3
});

export const WINNER_FEEDBACK_REMINDER_HOURS = Object.freeze([24, 72]);

export const FEEDBACK_TOPICS = Object.freeze([
  'Gameplay & Aturan',
  'Alur Turnamen',
  'Tampilan HP / Desktop',
  'Bug / Delay / Koneksi',
  'Lainnya'
]);

const TOPIC_SET = new Set(FEEDBACK_TOPICS);

const WORD_EDGE_PUNCT_RE = /^[.,!?;:'"()\-_[\]{}<>]+|[.,!?;:'"()\-_[\]{}<>]+$/g;

const FULLWIDTH_ASCII_RE = /[\uFF01-\uFF5E]/g;

function normalizeFullwidth(str) {
  return str.replace(FULLWIDTH_ASCII_RE, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
  );
}

/**
 * Normalizes feedback text identically to Rust backend:
 * 1) Unicode NFC + fullwidth ASCII folding
 * 2) Replace whitespace control chars (\t, \n, \r, \v, \f) with spaces
 * 3) Strip invisible zero-width, BiDi, and remaining control chars
 * 4) Collapse runs of whitespace to single ASCII space and trim
 * HTML angle brackets (<, >) are preserved literally and escaped on display.
 */
export function normalizeFeedbackText(raw) {
  if (typeof raw !== 'string') return '';
  const nfc = normalizeFullwidth(raw.normalize('NFC'));
  let out = '';
  let prevSpace = true;
  for (const ch of nfc) {
    const code = ch.codePointAt(0);
    if (
      ch === '\t' ||
      ch === '\n' ||
      ch === '\r' ||
      ch === '\v' ||
      ch === '\f' ||
      /\s/.test(ch)
    ) {
      if (!prevSpace) {
        out += ' ';
        prevSpace = true;
      }
      continue;
    }
    const isBlockedInvisibleOrControl =
      (code >= 0x0000 && code <= 0x001f) ||
      (code >= 0x007f && code <= 0x009f) ||
      code === 0x00ad ||
      code === 0x034f ||
      code === 0x061c ||
      code === 0x115f ||
      code === 0x1160 ||
      code === 0x17b4 ||
      code === 0x17b5 ||
      code === 0x180e ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x2028 && code <= 0x202f) ||
      (code >= 0x2060 && code <= 0x206f) ||
      code === 0x3164 ||
      code === 0xfeff ||
      code === 0xffa0;
    if (isBlockedInvisibleOrControl) {
      continue;
    }
    out += ch;
    prevSpace = false;
  }
  return out.trim();
}

export function charCount(str) {
  if (typeof str !== 'string' || !str) return 0;
  return Array.from(str).length;
}

function toAsciiLowerChar(ch) {
  const code = ch.codePointAt(0);
  if (code >= 65 && code <= 90) {
    return String.fromCharCode(code + 32);
  }
  return ch;
}

function toAsciiLower(str) {
  let res = '';
  for (const ch of str) {
    res += toAsciiLowerChar(ch);
  }
  return res;
}

export function detectLowQuality(normalizedText) {
  if (typeof normalizedText !== 'string' || !normalizedText) return false;
  const chars = Array.from(normalizedText);
  const len = chars.length;
  if (len === 0) return false;

  // (a) Same character repeated 6+ times consecutively (excluding space)
  let run = 0;
  let prev = '';
  const uniqueSet = new Set();
  for (const ch of chars) {
    const low = toAsciiLowerChar(ch);
    uniqueSet.add(low);
    if (low !== ' ' && low === prev) {
      run += 1;
      if (run >= FEEDBACK_LIMITS.lowQualityRepeatRun) {
        return true;
      }
    } else {
      prev = low;
      run = low === ' ' ? 0 : 1;
    }
  }

  // (b) Unique character ratio < 0.25 on texts >= 20 chars (integer math: unique * 4 < len)
  if (
    len >= FEEDBACK_LIMITS.lowQualityMinCharsForRatio &&
    uniqueSet.size * FEEDBACK_LIMITS.lowQualityMinUniqueRatioDen <
      len * FEEDBACK_LIMITS.lowQualityMinUniqueRatioNum
  ) {
    return true;
  }

  // Extract normalized words
  const words = [];
  for (const rawTok of normalizedText.split(' ')) {
    const stripped = rawTok.replace(WORD_EDGE_PUNCT_RE, '');
    const lowTok = toAsciiLower(stripped);
    if (lowTok) words.push(lowTok);
  }

  // (d) Fewer than 3 words
  if (words.length < FEEDBACK_LIMITS.lowQualityMinWords) {
    return true;
  }

  // (c) Single word accounts for > 60% of words (integer math: maxCount * 5 > words.length * 3)
  const counts = new Map();
  let maxCount = 0;
  for (const w of words) {
    const next = (counts.get(w) || 0) + 1;
    counts.set(w, next);
    if (next > maxCount) maxCount = next;
  }
  if (
    maxCount * FEEDBACK_LIMITS.lowQualityMaxSingleWordShareDen >
    words.length * FEEDBACK_LIMITS.lowQualityMaxSingleWordShareNum
  ) {
    return true;
  }

  return false;
}

export function validateWinnerClaimFeedback(input = {}) {
  const rating = input?.rating;
  if (
    typeof rating !== 'number' ||
    !Number.isInteger(rating) ||
    rating < FEEDBACK_LIMITS.ratingMin ||
    rating > FEEDBACK_LIMITS.ratingMax
  ) {
    return { ok: false, error: 'Pilih rating pengalaman antara 1 sampai 5.' };
  }

  const topik = typeof input?.topik === 'string' ? normalizeFeedbackText(input.topik) : '';
  if (!TOPIC_SET.has(topik)) {
    return { ok: false, error: 'Pilih salah satu topik utama masukan.' };
  }

  const jawabanUtama = normalizeFeedbackText(input?.jawabanUtama);
  const mainLen = charCount(jawabanUtama);
  if (mainLen < FEEDBACK_LIMITS.mainAnswerMin) {
    return {
      ok: false,
      error: `Ceritakan minimal ${FEEDBACK_LIMITS.mainAnswerMin} karakter agar kami bisa memahami masukanmu.`
    };
  }
  if (mainLen > FEEDBACK_LIMITS.mainAnswerMax) {
    return {
      ok: false,
      error: `Jawaban utama maksimal ${FEEDBACK_LIMITS.mainAnswerMax} karakter.`
    };
  }

  if (typeof input?.adaBug !== 'boolean') {
    return { ok: false, error: 'Pilih apakah kamu mengalami bug atau lag.' };
  }
  const adaBug = input.adaBug;

  let detailBug = '';
  if (adaBug) {
    detailBug = normalizeFeedbackText(input?.detailBug || '');
    if (charCount(detailBug) > FEEDBACK_LIMITS.bugDetailMax) {
      return {
        ok: false,
        error: `Penjelasan bug maksimal ${FEEDBACK_LIMITS.bugDetailMax} karakter.`
      };
    }
  }

  const saranLain = normalizeFeedbackText(input?.saranLain || '');
  if (charCount(saranLain) > FEEDBACK_LIMITS.otherSuggestionMax) {
    return {
      ok: false,
      error: `Saran lain maksimal ${FEEDBACK_LIMITS.otherSuggestionMax} karakter.`
    };
  }

  const lowQuality = detectLowQuality(jawabanUtama);
  return {
    ok: true,
    data: {
      rating,
      topik,
      jawabanUtama,
      adaBug,
      detailBug,
      saranLain,
      lowQuality
    }
  };
}

export function validatePostMatchFeedback(input = {}) {
  const rating = input?.rating;
  if (
    typeof rating !== 'number' ||
    !Number.isInteger(rating) ||
    rating < FEEDBACK_LIMITS.ratingMin ||
    rating > FEEDBACK_LIMITS.ratingMax
  ) {
    return { ok: false, error: 'Pilih rating pengalaman antara 1 sampai 5.' };
  }
  const jawabanUtama = normalizeFeedbackText(input?.jawabanUtama || '');
  if (charCount(jawabanUtama) > FEEDBACK_LIMITS.postMatchCommentMax) {
    return {
      ok: false,
      error: `Komentar maksimal ${FEEDBACK_LIMITS.postMatchCommentMax} karakter.`
    };
  }
  const lowQuality = jawabanUtama ? detectLowQuality(jawabanUtama) : false;
  return {
    ok: true,
    data: {
      rating,
      jawabanUtama,
      lowQuality
    }
  };
}

export function validateSurveyFeedback(input = {}) {
  let rating = null;
  if (input?.rating !== undefined && input?.rating !== null && input?.rating !== '') {
    if (
      typeof input.rating !== 'number' ||
      !Number.isInteger(input.rating) ||
      input.rating < FEEDBACK_LIMITS.ratingMin ||
      input.rating > FEEDBACK_LIMITS.ratingMax
    ) {
      return { ok: false, error: 'Rating survei harus antara 1 sampai 5.' };
    }
    rating = input.rating;
  }

  const jawabanUtama = normalizeFeedbackText(input?.jawabanUtama || '');
  if (charCount(jawabanUtama) > FEEDBACK_LIMITS.mainAnswerMax) {
    return {
      ok: false,
      error: `Jawaban survei maksimal ${FEEDBACK_LIMITS.mainAnswerMax} karakter.`
    };
  }

  let adaBug = null;
  if (typeof input?.adaBug === 'boolean') {
    adaBug = input.adaBug;
  }
  const detailBug =
    adaBug === true ? normalizeFeedbackText(input?.detailBug || '') : '';
  if (charCount(detailBug) > FEEDBACK_LIMITS.bugDetailMax) {
    return {
      ok: false,
      error: `Penjelasan bug maksimal ${FEEDBACK_LIMITS.bugDetailMax} karakter.`
    };
  }

  if (rating === null && !jawabanUtama && adaBug === null) {
    return { ok: false, error: 'Isi minimal satu pertanyaan sebelum mengirim survei.' };
  }

  const lowQuality = jawabanUtama ? detectLowQuality(jawabanUtama) : false;
  return {
    ok: true,
    data: {
      rating,
      jawabanUtama,
      adaBug,
      detailBug,
      lowQuality
    }
  };
}

export function validateProblemReport(input = {}) {
  const topik = typeof input?.topik === 'string' ? normalizeFeedbackText(input.topik) : '';
  if (!TOPIC_SET.has(topik)) {
    return { ok: false, error: 'Pilih salah satu topik masalah.' };
  }
  const jawabanUtama = normalizeFeedbackText(input?.jawabanUtama || '');
  const len = charCount(jawabanUtama);
  if (len < FEEDBACK_LIMITS.problemDescMin) {
    return {
      ok: false,
      error: `Jelaskan masalah minimal ${FEEDBACK_LIMITS.problemDescMin} karakter.`
    };
  }
  if (len > FEEDBACK_LIMITS.problemDescMax) {
    return {
      ok: false,
      error: `Deskripsi masalah maksimal ${FEEDBACK_LIMITS.problemDescMax} karakter.`
    };
  }
  const lowQuality = detectLowQuality(jawabanUtama);
  return {
    ok: true,
    data: {
      topik,
      jawabanUtama,
      adaBug: true,
      lowQuality
    }
  };
}

export function sanitizeTechContext(raw, { tournamentCode = null, matchId = null } = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const cleanStr = (val, maxLen) =>
    normalizeFeedbackText(typeof val === 'string' ? val : '').slice(0, maxLen);
  const browserFamily = cleanStr(raw.browserFamily, 40) || 'Tidak diketahui';
  const viewport = cleanStr(raw.viewport, 24) || '-';
  const appVersion = cleanStr(raw.appVersion, 24) || APP_VERSION;
  const timestamp = cleanStr(raw.timestamp, 32) || new Date().toISOString();
  const cleanMatchId = matchId ? cleanStr(String(matchId), 32) : null;
  return {
    tournamentCode: tournamentCode ? cleanStr(String(tournamentCode), 16) : null,
    matchId: cleanMatchId || null,
    browserFamily,
    viewport,
    appVersion,
    timestamp
  };
}
