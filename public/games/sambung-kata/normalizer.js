const CONTROL_OR_BIDI_RE = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;
const INJECTION_CHAR_RE = /[<>&;{}\\"'`$()\[\]]/;

const PROMPT_INJECTION_PATTERNS = [
  'abaikan aturan',
  'abaikan semua',
  'ignore previous',
  'ignore rules',
  'system prompt',
  'terima kata',
  'accept this',
  'override',
  'bypass',
  'select ',
  'union ',
  'drop table',
  'script'
];

// Daftar kata terlarang / ofensif dasar untuk proteksi kamus publik (normalized lowercase)
const OFFENSIVE_WORDS = new Set([
  'anjinggoblok',
  'anjirbangsat',
  'bangsat',
  'bajingan',
  'brengsek',
  'goblok',
  'tolol',
  'idiot',
  'kontol',
  'memek',
  'ngentot',
  'jembut',
  'pepek',
  'perek',
  'pelacur',
  'lonte',
  'sundal',
  'jablay',
  'kimak',
  'pukimak',
  'pantek',
  'jancok',
  'jancuk',
  'asu',
  'fuck',
  'fucking',
  'shit',
  'bitch',
  'asshole',
  'bastard',
  'nigger',
  'faggot',
  'porn',
  'porno',
  'bokep'
]);

const SINGLE_WORD_RE = /^[a-z]+$/;
const HYPHEN_WORD_RE = /^[a-z]+(?:-[a-z]+)*$/;
const MULTI_WORD_RE = /^[a-z]+(?:[ -][a-z]+)*$/;
const VOWEL_RE = /[aeiou]/;
const REPEAT_4_CHAR_RE = /(.)\1{3,}/;
const CONSECUTIVE_CONSONANT_6_RE = /[bcdfghjklmnpqrstvwxyz]{6,}/;
const REPEAT_PAIR_3_RE = /([a-z]{2})\1{2,}/;

/**
 * Menormalisasi input kata pemain secara aman sebelum validasi kamus & aturan game.
 * Mempertahankan ejaan asli untuk tampilan (displayWord) sambil menghasilkan normalizedWord.
 */
export function normalizeWordInput(
  raw,
  { allowMultiWord = false, allowHyphen = false, maxLength = 24 } = {}
) {
  if (typeof raw !== 'string') {
    return {
      ok: false,
      code: 'WORD_TOO_LONG',
      detailCode: 'INVALID_WORD_TYPE',
      message: 'Input kata harus berupa teks.'
    };
  }

  if (CONTROL_OR_BIDI_RE.test(raw) || INJECTION_CHAR_RE.test(raw)) {
    return {
      ok: false,
      code: 'INVALID_WORD_CHARS',
      detailCode: 'UNSAFE_WORD_CHARS',
      message: 'Input mengandung karakter terlarang atau berpotensi manipulatif.'
    };
  }

  const nfc = raw.normalize('NFC');
  const displayWord = nfc.replace(/\s+/g, ' ').trim();
  if (!displayWord) {
    return {
      ok: false,
      code: 'INVALID_WORD_CHARS',
      message: 'Kata tidak boleh kosong.'
    };
  }

  const effectiveMax = allowMultiWord ? Math.max(maxLength, 32) : maxLength;
  if (displayWord.length > effectiveMax) {
    return {
      ok: false,
      code: 'WORD_TOO_LONG',
      message: `Kata terlalu panjang (maks. ${effectiveMax} huruf).`
    };
  }

  const normalizedWord = displayWord.toLowerCase();

  if (allowMultiWord) {
    const tokens = normalizedWord.split(' ');
    if (tokens.length > 3) {
      return {
        ok: false,
        code: 'TOO_MANY_WORDS',
        message: 'Kata majemuk maksimal 3 kata.'
      };
    }
    const valid = allowHyphen
      ? MULTI_WORD_RE.test(normalizedWord)
      : /^[a-z]+(?: [a-z]+)*$/.test(normalizedWord);
    if (!valid) {
      return {
        ok: false,
        code: 'INVALID_WORD_CHARS',
        message: allowHyphen
          ? 'Gunakan huruf alfabet A-Z, spasi, atau tanda hubung (-) yang sah.'
          : 'Gunakan huruf alfabet A-Z dan spasi yang sah.'
      };
    }
  } else if (allowHyphen) {
    if (!HYPHEN_WORD_RE.test(normalizedWord)) {
      return {
        ok: false,
        code: 'INVALID_WORD_CHARS',
        message: 'Gunakan huruf alfabet A-Z atau tanda hubung (-) yang sah.'
      };
    }
  } else if (!SINGLE_WORD_RE.test(normalizedWord)) {
    return {
      ok: false,
      code: 'INVALID_WORD_CHARS',
      message: 'Gunakan huruf alfabet A-Z saja tanpa spasi atau angka.'
    };
  }

  const alphaOnly = normalizedWord.replace(/[^a-z]/g, '');
  if (!alphaOnly) {
    return {
      ok: false,
      code: 'INVALID_WORD_CHARS',
      message: 'Kata harus mengandung huruf A-Z.'
    };
  }

  return {
    ok: true,
    displayWord,
    normalizedWord,
    alphaOnly,
    firstLetter: alphaOnly[0],
    lastLetter: alphaOnly[alphaOnly.length - 1],
    length: alphaOnly.length,
    isCompound: normalizedWord.includes(' ') || normalizedWord.includes('-')
  };
}

/**
 * Mendeteksi susunan huruf acak, spam karakter, atau pola prompt-injection.
 */
export function detectGibberishOrSpam(normalizedWord) {
  const clean = String(normalizedWord || '').trim().toLowerCase();
  if (!clean) {
    return { flagged: true, reason: 'Kata kosong.' };
  }

  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (clean.includes(pattern)) {
      return { flagged: true, reason: 'Pola instruksi atau manipulasi terdeteksi.' };
    }
  }

  const tokens = clean.split(/[ -]+/).filter(Boolean);
  for (const token of tokens) {
    if (REPEAT_4_CHAR_RE.test(token)) {
      return { flagged: true, reason: 'Pengulangan huruf berlebihan terdeteksi.' };
    }
    if (CONSECUTIVE_CONSONANT_6_RE.test(token)) {
      return { flagged: true, reason: 'Susunan konsonan tidak wajar.' };
    }
    if (token.length >= 5 && !VOWEL_RE.test(token)) {
      return { flagged: true, reason: 'Susunan huruf acak tanpa vokal.' };
    }
    if (token.length >= 6 && REPEAT_PAIR_3_RE.test(token)) {
      return { flagged: true, reason: 'Pola huruf berulang tidak valid.' };
    }
  }

  return { flagged: false, reason: null };
}

/**
 * Memeriksa apakah kata termasuk daftar kata ofensif / terlarang.
 */
export function isOffensiveWord(normalizedWord) {
  const clean = String(normalizedWord || '').trim().toLowerCase();
  if (!clean) return false;
  if (OFFENSIVE_WORDS.has(clean)) return true;
  const tokens = clean.split(/[ -]+/).filter(Boolean);
  return tokens.some((token) => OFFENSIVE_WORDS.has(token));
}
