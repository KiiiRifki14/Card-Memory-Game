// Indeks biner kompak SKBI v1 untuk Sambung Kata (berfungsi di Node.js & Browser/Web Worker).
// Format dirancang untuk menyimpan ratusan ribu kata dalam beberapa MB RAM
// dengan binary search prefix (alphaOnly) dan paritas 100% terhadap matchesModeConfig().

import { AVAILABLE_CATEGORIES, SANTAI_CATEGORIES } from './dictionary.js';

const MAGIC = [0x53, 0x4b, 0x42, 0x49]; // 'SKBI'
const FORMAT_VERSION = 1;
const HEADER_FIXED_BYTES = 20;
const MAX_CATEGORIES = 64;

const FLAG_SLANG = 1 << 0;
const FLAG_PROPER_NOUN = 1 << 1;
const FLAG_NON_ID_LANGUAGE = 1 << 2;
const FLAG_HAS_SPACE = 1 << 3;
const FLAG_HAS_HYPHEN = 1 << 4;

const GEOGRAPHY_CATEGORIES = ['GEOGRAPHY', 'CITY', 'PROVINCE', 'COUNTRY'];

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toAlphaOnly(word) {
  return String(word || '').toLowerCase().replace(/[^a-z]/g, '');
}

function normalizeInputWord(raw) {
  return String(raw || '').trim().toLowerCase();
}

function compareBytes(a, b) {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

function compareSliceToKey(blob, start, end, keyBytes) {
  const sliceLen = end - start;
  const len = Math.min(sliceLen, keyBytes.length);
  for (let i = 0; i < len; i++) {
    const diff = blob[start + i] - keyBytes[i];
    if (diff !== 0) return diff;
  }
  return sliceLen - keyBytes.length;
}

function sliceStartsWith(blob, start, end, prefixBytes) {
  if (end - start < prefixBytes.length) return false;
  for (let i = 0; i < prefixBytes.length; i++) {
    if (blob[start + i] !== prefixBytes[i]) return false;
  }
  return true;
}

function align4(n) {
  return (n + 3) & ~3;
}

function buildCategoryMask(categoryIds, catIndexMap) {
  let lo = 0;
  let hi = 0;
  for (const rawId of categoryIds) {
    const id = String(rawId || '').trim().toUpperCase();
    if (!id) continue;
    const bit = catIndexMap.get(id);
    if (bit === undefined) continue;
    if (bit < 32) lo = (lo | (1 << bit)) >>> 0;
    else hi = (hi | (1 << (bit - 32))) >>> 0;
  }
  return [lo >>> 0, hi >>> 0];
}

/**
 * Mengkodekan daftar entri kamus VERIFIED menjadi Uint8Array berformat SKBI v1.
 */
export function encodeBinaryIndex(rawEntries = [], {
  categories = AVAILABLE_CATEGORIES,
  exportedAt = new Date().toISOString(),
  lastSeq = null
} = {}) {
  const mergedByWord = new Map();

  for (const raw of rawEntries) {
    if (!raw) continue;
    const obj = typeof raw === 'string'
      ? { word: raw, normalizedWord: raw, categories: ['STANDARD_ID'], language: 'id', status: 'VERIFIED' }
      : raw;
    const status = String(obj.status || 'VERIFIED').toUpperCase();
    if (status !== 'VERIFIED' || Boolean(obj.isOffensive)) continue;

    const norm = normalizeInputWord(obj.normalizedWord ?? obj.normalized_word ?? obj.word);
    if (!norm) continue;
    const alpha = toAlphaOnly(norm);
    if (alpha.length < 3 || alpha.length > 24) continue;

    const rawCats = Array.isArray(obj.categories)
      ? obj.categories
      : typeof obj.categories === 'string'
        ? JSON.parse(obj.categories || '[]')
        : ['STANDARD_ID'];
    const cats = rawCats.length
      ? Array.from(new Set(rawCats.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)))
      : ['STANDARD_ID'];

    const isSlang = Boolean(obj.isSlang ?? obj.is_slang) || cats.includes('SLANG');
    const isProperNoun = Boolean(obj.isProperNoun ?? obj.is_proper_noun);
    const language = String(obj.language || 'id').trim().toLowerCase() || 'id';

    const existing = mergedByWord.get(norm);
    if (existing) {
      for (const c of cats) {
        if (!existing.categories.includes(c)) existing.categories.push(c);
      }
      existing.isSlang = existing.isSlang || isSlang;
      existing.isProperNoun = existing.isProperNoun || isProperNoun;
      if (existing.language === 'id' && language && language !== 'id') {
        existing.language = language;
      }
      continue;
    }

    mergedByWord.set(norm, {
      norm,
      alpha,
      categories: cats,
      isSlang,
      isProperNoun,
      language
    });
  }

  // Kumpulkan daftar kategori terurut stabil (kategori bawaan + kategori tambahan dari entri)
  const categoryList = [];
  const catIndexMap = new Map();
  const pushCategory = (rawId) => {
    const id = String(typeof rawId === 'string' ? rawId : rawId?.id || '').trim().toUpperCase();
    if (!id || catIndexMap.has(id)) return;
    if (categoryList.length >= MAX_CATEGORIES) {
      throw new Error(`Jumlah kategori melebihi batas SKBI v1 (${MAX_CATEGORIES} kategori): ${id}`);
    }
    catIndexMap.set(id, categoryList.length);
    categoryList.push(id);
  };

  for (const cat of AVAILABLE_CATEGORIES) pushCategory(cat);
  for (const cat of categories || []) pushCategory(cat);

  const records = [];
  let alphaTotalBytes = 0;
  let wordTotalBytes = 0;

  for (const item of mergedByWord.values()) {
    for (const c of item.categories) pushCategory(c);
    const alphaBytes = textEncoder.encode(item.alpha);
    const wordBytes = textEncoder.encode(item.norm);
    alphaTotalBytes += alphaBytes.length;
    wordTotalBytes += wordBytes.length;
    records.push({ ...item, alphaBytes, wordBytes });
  }

  // Urutkan berdasarkan byte UTF-8 alphaOnly, lalu normalizedWord
  records.sort((a, b) => compareBytes(a.alphaBytes, b.alphaBytes) || compareBytes(a.wordBytes, b.wordBytes));

  const wordCount = records.length;
  const headerJsonBytes = textEncoder.encode(JSON.stringify({
    exportedAt,
    lastSeq,
    categories: categoryList
  }));
  const paddedHeaderLen = align4(headerJsonBytes.length);

  const u32OffsetsBytes = (wordCount + 1) * 4;
  const u32WordsBytes = wordCount * 4;
  const totalBytes = HEADER_FIXED_BYTES
    + paddedHeaderLen
    + u32OffsetsBytes * 2
    + u32WordsBytes * 2
    + wordCount
    + alphaTotalBytes
    + wordTotalBytes;

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  out[0] = MAGIC[0];
  out[1] = MAGIC[1];
  out[2] = MAGIC[2];
  out[3] = MAGIC[3];
  view.setUint16(4, FORMAT_VERSION, true);
  view.setUint16(6, 0, true);
  view.setUint32(8, wordCount, true);
  view.setUint16(12, categoryList.length, true);
  view.setUint16(14, 0, true);
  view.setUint32(16, headerJsonBytes.length, true);
  out.set(headerJsonBytes, HEADER_FIXED_BYTES);

  let cursor = HEADER_FIXED_BYTES + paddedHeaderLen;
  const alphaOffsets = new Uint32Array(out.buffer, cursor, wordCount + 1);
  cursor += u32OffsetsBytes;
  const wordOffsets = new Uint32Array(out.buffer, cursor, wordCount + 1);
  cursor += u32OffsetsBytes;
  const catLo = new Uint32Array(out.buffer, cursor, wordCount);
  cursor += u32WordsBytes;
  const catHi = new Uint32Array(out.buffer, cursor, wordCount);
  cursor += u32WordsBytes;
  const flags = new Uint8Array(out.buffer, cursor, wordCount);
  cursor += wordCount;
  const alphaBlobStart = cursor;
  const wordBlobStart = alphaBlobStart + alphaTotalBytes;

  let aOff = 0;
  let wOff = 0;
  for (let i = 0; i < wordCount; i++) {
    const rec = records[i];
    alphaOffsets[i] = aOff;
    wordOffsets[i] = wOff;
    out.set(rec.alphaBytes, alphaBlobStart + aOff);
    out.set(rec.wordBytes, wordBlobStart + wOff);
    aOff += rec.alphaBytes.length;
    wOff += rec.wordBytes.length;

    const [lo, hi] = buildCategoryMask(rec.categories, catIndexMap);
    catLo[i] = lo;
    catHi[i] = hi;

    let f = 0;
    if (rec.isSlang) f |= FLAG_SLANG;
    if (rec.isProperNoun) f |= FLAG_PROPER_NOUN;
    if (rec.language !== 'id') f |= FLAG_NON_ID_LANGUAGE;
    if (rec.norm.includes(' ')) f |= FLAG_HAS_SPACE;
    if (rec.norm.includes('-')) f |= FLAG_HAS_HYPHEN;
    flags[i] = f;
  }
  alphaOffsets[wordCount] = aOff;
  wordOffsets[wordCount] = wOff;

  return out;
}

/**
 * Mendekode Uint8Array SKBI v1 menjadi objek indeks baca-saja berkecepatan tinggi.
 */
export function decodeBinaryIndex(rawBuffer) {
  const input = rawBuffer instanceof Uint8Array ? rawBuffer : new Uint8Array(rawBuffer);
  // Pastikan alignment 4-byte agar Uint32Array view selalu aman
  const aligned = input.byteOffset % 4 === 0 ? input : input.slice();
  if (aligned.byteLength < HEADER_FIXED_BYTES) {
    throw new Error('Header indeks biner terlalu pendek.');
  }
  if (aligned[0] !== MAGIC[0] || aligned[1] !== MAGIC[1] || aligned[2] !== MAGIC[2] || aligned[3] !== MAGIC[3]) {
    throw new Error('Magic bytes indeks biner bukan SKBI.');
  }
  const view = new DataView(aligned.buffer, aligned.byteOffset, aligned.byteLength);
  const version = view.getUint16(4, true);
  if (version !== FORMAT_VERSION) {
    throw new Error(`Versi indeks biner tidak didukung: ${version}`);
  }
  const wordCount = view.getUint32(8, true);
  const categoryCount = view.getUint16(12, true);
  const headerJsonLen = view.getUint32(16, true);
  const paddedHeaderLen = align4(headerJsonLen);
  if (HEADER_FIXED_BYTES + paddedHeaderLen > aligned.byteLength) {
    throw new Error('Header JSON indeks biner korup.');
  }
  const headerMeta = JSON.parse(
    textDecoder.decode(aligned.subarray(HEADER_FIXED_BYTES, HEADER_FIXED_BYTES + headerJsonLen))
  );
  const categories = Array.isArray(headerMeta.categories) ? headerMeta.categories : [];
  if (categories.length !== categoryCount) {
    throw new Error('Jumlah kategori pada header indeks biner tidak cocok.');
  }

  let cursor = aligned.byteOffset + HEADER_FIXED_BYTES + paddedHeaderLen;
  const u32OffsetsBytes = (wordCount + 1) * 4;
  const u32WordsBytes = wordCount * 4;
  const alphaOffsets = new Uint32Array(aligned.buffer, cursor, wordCount + 1);
  cursor += u32OffsetsBytes;
  const wordOffsets = new Uint32Array(aligned.buffer, cursor, wordCount + 1);
  cursor += u32OffsetsBytes;
  const catLo = new Uint32Array(aligned.buffer, cursor, wordCount);
  cursor += u32WordsBytes;
  const catHi = new Uint32Array(aligned.buffer, cursor, wordCount);
  cursor += u32WordsBytes;
  const localFlagsOffset = cursor - aligned.byteOffset;
  const flags = aligned.subarray(localFlagsOffset, localFlagsOffset + wordCount);
  const alphaStart = localFlagsOffset + wordCount;
  const alphaLen = alphaOffsets[wordCount];
  const wordLen = wordOffsets[wordCount];
  const alphaBlob = aligned.subarray(alphaStart, alphaStart + alphaLen);
  const wordBlob = aligned.subarray(alphaStart + alphaLen, alphaStart + alphaLen + wordLen);

  const catIndexMap = new Map(categories.map((id, idx) => [id, idx]));
  const [santaiLo, santaiHi] = buildCategoryMask(SANTAI_CATEGORIES, catIndexMap);
  const [geoLo, geoHi] = buildCategoryMask(GEOGRAPHY_CATEGORIES, catIndexMap);
  const standardMask = buildCategoryMask(['STANDARD_ID'], catIndexMap);
  const regionalMask = buildCategoryMask(['REGIONAL'], catIndexMap);

  function hasCategoryBit(idx, mask) {
    return ((catLo[idx] & mask[0]) !== 0) || ((catHi[idx] & mask[1]) !== 0);
  }

  function lowerBoundAlpha(keyBytes) {
    let lo = 0;
    let hi = wordCount;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const cmp = compareSliceToKey(alphaBlob, alphaOffsets[mid], alphaOffsets[mid + 1], keyBytes);
      if (cmp < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  function findIndex(rawWord) {
    const norm = normalizeInputWord(rawWord);
    if (!norm) return -1;
    const alpha = toAlphaOnly(norm);
    if (alpha.length < 3 || alpha.length > 24) return -1;
    const alphaKey = textEncoder.encode(alpha);
    const wordKey = textEncoder.encode(norm);
    let idx = lowerBoundAlpha(alphaKey);
    while (idx < wordCount && compareSliceToKey(alphaBlob, alphaOffsets[idx], alphaOffsets[idx + 1], alphaKey) === 0) {
      if (compareSliceToKey(wordBlob, wordOffsets[idx], wordOffsets[idx + 1], wordKey) === 0) {
        return idx;
      }
      idx++;
    }
    return -1;
  }

  function matchesMode(idx, config = null) {
    if (idx < 0 || idx >= wordCount) return false;
    const f = flags[idx];
    if (!config) return (f & (FLAG_HAS_SPACE | FLAG_HAS_HYPHEN)) === 0;

    if ((f & FLAG_HAS_SPACE) && !config.allowMultiWord) return false;
    if ((f & FLAG_HAS_HYPHEN) && !config.allowHyphen) return false;

    const gameMode = String(config.gameMode || 'bebas').trim().toLowerCase();

    if (gameMode === 'klasik') {
      return hasCategoryBit(idx, standardMask) && (f & FLAG_SLANG) === 0;
    }

    if (gameMode === 'santai') {
      return ((catLo[idx] & santaiLo) !== 0) || ((catHi[idx] & santaiHi) !== 0) || ((f & FLAG_SLANG) !== 0);
    }

    if (gameMode === 'kategori') {
      const selected = Array.isArray(config.allowedCategories) ? config.allowedCategories : [];
      if (!selected.length) return true;
      const mask = buildCategoryMask(selected, catIndexMap);
      return hasCategoryBit(idx, mask);
    }

    if (config.allowSlang === false && (f & FLAG_SLANG)) return false;
    if (config.allowRegional === false && (hasCategoryBit(idx, regionalMask) || (f & FLAG_NON_ID_LANGUAGE))) {
      return false;
    }
    if (config.allowGeography === false && (((catLo[idx] & geoLo) !== 0) || ((catHi[idx] & geoHi) !== 0))) {
      return false;
    }
    if (config.allowProperNoun === false && (f & FLAG_PROPER_NOUN)) return false;

    if (gameMode === 'custom' && Array.isArray(config.allowedCategories) && config.allowedCategories.length > 0) {
      const mask = buildCategoryMask(config.allowedCategories, catIndexMap);
      if (!hasCategoryBit(idx, mask)) return false;
    }

    return true;
  }

  function getWordAt(idx) {
    if (idx < 0 || idx >= wordCount) return null;
    return textDecoder.decode(wordBlob.subarray(wordOffsets[idx], wordOffsets[idx + 1]));
  }

  function getCategoriesAt(idx) {
    if (idx < 0 || idx >= wordCount) return [];
    const lo = catLo[idx];
    const hi = catHi[idx];
    const out = [];
    for (let b = 0; b < categories.length; b++) {
      if (b < 32) {
        if ((lo & (1 << b)) !== 0) out.push(categories[b]);
      } else if ((hi & (1 << (b - 32))) !== 0) {
        out.push(categories[b]);
      }
    }
    return out;
  }

  function getFlagsAt(idx) {
    if (idx < 0 || idx >= wordCount) return null;
    const f = flags[idx];
    return {
      isSlang: Boolean(f & FLAG_SLANG),
      isProperNoun: Boolean(f & FLAG_PROPER_NOUN),
      isNonIdLanguage: Boolean(f & FLAG_NON_ID_LANGUAGE),
      hasSpace: Boolean(f & FLAG_HAS_SPACE),
      hasHyphen: Boolean(f & FLAG_HAS_HYPHEN)
    };
  }

  function findByPrefix(prefix, config = null, limit = 100) {
    const cleanPrefix = toAlphaOnly(prefix);
    if (!cleanPrefix) return [];
    const keyBytes = textEncoder.encode(cleanPrefix);
    const out = [];
    for (let idx = lowerBoundAlpha(keyBytes); idx < wordCount; idx++) {
      if (!sliceStartsWith(alphaBlob, alphaOffsets[idx], alphaOffsets[idx + 1], keyBytes)) break;
      if (matchesMode(idx, config)) {
        out.push(getWordAt(idx));
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  function countByPrefix(prefix, config = null) {
    const cleanPrefix = toAlphaOnly(prefix);
    if (!cleanPrefix) return 0;
    const keyBytes = textEncoder.encode(cleanPrefix);
    let count = 0;
    for (let idx = lowerBoundAlpha(keyBytes); idx < wordCount; idx++) {
      if (!sliceStartsWith(alphaBlob, alphaOffsets[idx], alphaOffsets[idx + 1], keyBytes)) break;
      if (matchesMode(idx, config)) count++;
    }
    return count;
  }

  return {
    version,
    size: wordCount,
    categories,
    meta: {
      exportedAt: headerMeta.exportedAt || null,
      lastSeq: headerMeta.lastSeq ?? null
    },
    findIndex,
    has(word) {
      return findIndex(word) !== -1;
    },
    hasWord(word, config = null) {
      const idx = findIndex(word);
      return idx !== -1 && matchesMode(idx, config);
    },
    getWordAt,
    getCategoriesAt,
    getFlagsAt,
    matchesMode,
    findByPrefix,
    countByPrefix
  };
}
