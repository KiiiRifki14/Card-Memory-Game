export const AVAILABLE_CATEGORIES = Object.freeze([
  { id: 'STANDARD_ID', label: 'Kata Baku' },
  { id: 'DAILY_LANGUAGE', label: 'Percakapan Harian' },
  { id: 'SLANG', label: 'Bahasa Gaul / Slang' },
  { id: 'DIGITAL', label: 'Digital & Internet' },
  { id: 'GAMING', label: 'Istilah Gaming' },
  { id: 'REGIONAL', label: 'Bahasa Daerah' },
  { id: 'ANIMAL', label: 'Hewan & Fauna' },
  { id: 'PLANT', label: 'Tumbuhan & Bunga' },
  { id: 'FRUIT', label: 'Buah-buahan' },
  { id: 'VEGETABLE', label: 'Sayuran' },
  { id: 'GEOGRAPHY', label: 'Geografi & Alam' },
  { id: 'CITY', label: 'Kota & Kabupaten' },
  { id: 'PROVINCE', label: 'Provinsi' },
  { id: 'COUNTRY', label: 'Negara' },
  { id: 'FOOD', label: 'Makanan & Minuman' },
  { id: 'TECH', label: 'Teknologi' },
  { id: 'SPORTS', label: 'Olahraga' },
  { id: 'PROFESSION', label: 'Profesi' },
  { id: 'MUSIC', label: 'Alat Musik' },
  { id: 'VEHICLE', label: 'Kendaraan' },
  { id: 'COLOR', label: 'Warna' },
  { id: 'CLOTHING', label: 'Pakaian' },
  { id: 'CULTURE', label: 'Seni & Budaya' },
  { id: 'SCIENCE', label: 'Sains & Ilmiah' },
  { id: 'ASTRONOMY', label: 'Astronomi' },
  { id: 'ANATOMY', label: 'Anatomi' },
  { id: 'ENVIRONMENT', label: 'Lingkungan' },
  { id: 'MYTHOLOGY', label: 'Mitologi' },
  { id: 'HOBBY', label: 'Hobi' },
  { id: 'BRAND', label: 'Merek & Perusahaan' },
  { id: 'ACRONYM', label: 'Singkatan & Akronim Populer' },
  { id: 'ECONOMY', label: 'Ekonomi & Keuangan' },
  { id: 'HOUSEHOLD', label: 'Benda & Perabot Harian' },
  { id: 'PLACE', label: 'Tempat & Fasilitas Umum' },
  { id: 'TOURISM', label: 'Wisata & Ikon Populer' },
  { id: 'ENTERTAINMENT', label: 'Film, Hiburan & Pop Culture' },
  { id: 'HEALTH', label: 'Kesehatan & Medis' },
  { id: 'HISTORY', label: 'Sejarah & Kerajaan' },
  { id: 'EDUCATION', label: 'Pendidikan & Kampus' },
  { id: 'TREND', label: 'Serapan & Tren Modern' }
]);

export const SANTAI_CATEGORIES = new Set([
  'STANDARD_ID',
  'DAILY_LANGUAGE',
  'SLANG',
  'DIGITAL',
  'GAMING',
  'FOOD',
  'COLOR',
  'HOBBY',
  'BRAND',
  'ACRONYM',
  'HOUSEHOLD',
  'PLACE',
  'TOURISM',
  'ENTERTAINMENT',
  'TREND'
]);

const GEOGRAPHY_CATEGORIES = new Set(['GEOGRAPHY', 'CITY', 'PROVINCE', 'COUNTRY']);

let browserDictionaryPromise = null;

function toAlphaOnly(word) {
  return String(word || '').toLowerCase().replace(/[^a-z]/g, '');
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const word = String(raw.word || raw.normalizedWord || '').trim();
  const normalizedWord = String(raw.normalizedWord || word).trim().toLowerCase();
  if (!normalizedWord) return null;
  const alphaOnly = toAlphaOnly(normalizedWord);
  if (alphaOnly.length < 3 || alphaOnly.length > 24) return null;

  const categories = Array.isArray(raw.categories) && raw.categories.length
    ? Array.from(new Set(raw.categories.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)))
    : ['STANDARD_ID'];

  return {
    id: raw.id || `w_${normalizedWord}`,
    word: word || normalizedWord,
    normalizedWord,
    alphaOnly,
    firstLetter: alphaOnly[0],
    lastLetter: alphaOnly[alphaOnly.length - 1],
    length: alphaOnly.length,
    categories,
    language: String(raw.language || 'id').trim().toLowerCase() || 'id',
    region: raw.region ? String(raw.region).trim() : null,
    meaning: raw.meaning ? String(raw.meaning).trim() : null,
    aliases: Array.isArray(raw.aliases) ? raw.aliases : [],
    isSlang: Boolean(raw.isSlang) || categories.includes('SLANG'),
    isProperNoun: Boolean(raw.isProperNoun),
    isOffensive: Boolean(raw.isOffensive),
    status: raw.status ? String(raw.status).toUpperCase() : 'VERIFIED',
    source: raw.source || 'meja-main',
    isCompound: normalizedWord.includes(' ') || normalizedWord.includes('-')
  };
}

function matchesSelectedCategory(categories, selectedCategories) {
  for (const selected of selectedCategories) {
    const id = String(selected || '').trim().toUpperCase();
    if (id && categories.includes(id)) return true;
  }
  return false;
}

/**
 * Memeriksa apakah sebuah entri kamus mematuhi pengaturan mode lobby & filter kategori.
 */
export function matchesModeConfig(entry, config = null) {
  if (!entry || entry.status !== 'VERIFIED' || entry.isOffensive) return false;
  if (!config) return !entry.normalizedWord.includes(' ') && !entry.normalizedWord.includes('-');

  const allowMultiWord = Boolean(config.allowMultiWord);
  const allowHyphen = Boolean(config.allowHyphen);
  if (entry.normalizedWord.includes(' ') && !allowMultiWord) return false;
  if (entry.normalizedWord.includes('-') && !allowHyphen) return false;

  const cats = entry.categories || ['STANDARD_ID'];
  const gameMode = String(config.gameMode || 'bebas').trim().toLowerCase();

  if (gameMode === 'klasik') {
    return cats.includes('STANDARD_ID') && !entry.isSlang;
  }

  if (gameMode === 'santai') {
    return cats.some((c) => SANTAI_CATEGORIES.has(c)) || entry.isSlang;
  }

  if (gameMode === 'kategori') {
    const selected = Array.isArray(config.allowedCategories) ? config.allowedCategories : [];
    return !selected.length || matchesSelectedCategory(cats, selected);
  }

  // 'bebas' atau 'custom'
  if (config.allowSlang === false && (entry.isSlang || cats.includes('SLANG'))) return false;
  if (config.allowRegional === false && (cats.includes('REGIONAL') || (entry.language && entry.language !== 'id'))) {
    return false;
  }
  if (config.allowGeography === false && cats.some((c) => GEOGRAPHY_CATEGORIES.has(c))) return false;
  if (config.allowProperNoun === false && entry.isProperNoun) return false;

  if (gameMode === 'custom' && Array.isArray(config.allowedCategories) && config.allowedCategories.length > 0) {
    if (!matchesSelectedCategory(cats, config.allowedCategories)) return false;
  }

  return true;
}

/**
 * Membangun kamus terindeks di memori dari daftar entri kaya (atau kata standar).
 */
export function createDictionaryFromEntries(rawEntries = []) {
  const words = [];
  const wordSet = new Set();
  const entriesByWord = new Map();
  const byPrefix1 = new Map();
  const byPrefix2 = new Map();
  let starterWords = [];

  function indexEntry(entry) {
    if (!entry || entry.status !== 'VERIFIED' || entry.isOffensive) return false;
    const key = entry.normalizedWord;
    if (entriesByWord.has(key)) {
      const existing = entriesByWord.get(key);
      const mergedCats = Array.from(new Set([...(existing.categories || []), ...(entry.categories || [])]));
      existing.categories = mergedCats;
      existing.isSlang = existing.isSlang || entry.isSlang;
      existing.isProperNoun = existing.isProperNoun || entry.isProperNoun;
      if (!existing.meaning && entry.meaning) existing.meaning = entry.meaning;
      if (!existing.region && entry.region) existing.region = entry.region;
      if (existing.language === 'id' && entry.language && entry.language !== 'id') {
        existing.language = entry.language;
      }
      return true;
    }

    entriesByWord.set(key, entry);
    wordSet.add(key);
    words.push(key);

    const p1 = entry.alphaOnly.slice(0, 1);
    if (!byPrefix1.has(p1)) byPrefix1.set(p1, []);
    byPrefix1.get(p1).push(entry);

    const p2 = entry.alphaOnly.slice(0, 2);
    if (!byPrefix2.has(p2)) byPrefix2.set(p2, []);
    byPrefix2.get(p2).push(entry);
    return true;
  }

  for (const raw of rawEntries) {
    const entry = typeof raw === 'string'
      ? normalizeEntry({ word: raw, normalizedWord: raw, categories: ['STANDARD_ID'], language: 'id', status: 'VERIFIED' })
      : normalizeEntry(raw);
    if (entry) indexEntry(entry);
  }

  function rebuildStarters() {
    starterWords = [];
    for (const word of words) {
      const entry = entriesByWord.get(word);
      if (!entry || entry.isCompound) continue;
      if (entry.length < 4 || entry.length > 7) continue;
      const tail1 = entry.alphaOnly.slice(-1);
      const tail2 = entry.alphaOnly.slice(-2);
      if ((byPrefix1.get(tail1)?.length || 0) >= 25 && (byPrefix2.get(tail2)?.length || 0) >= 15) {
        starterWords.push(word);
      }
    }
  }
  rebuildStarters();

  function addVerifiedEntry(raw) {
    const entry = normalizeEntry({ ...(typeof raw === 'string' ? { word: raw } : raw), status: 'VERIFIED' });
    if (!entry) return null;
    const alreadyIndexed = entriesByWord.has(entry.normalizedWord);
    indexEntry(entry);
    if (!alreadyIndexed && !entry.isCompound && entry.length >= 4 && entry.length <= 7) {
      starterWords.push(entry.normalizedWord);
    }
    return entriesByWord.get(entry.normalizedWord);
  }

  function removeWord(normalizedWord) {
    const key = String(normalizedWord || '').trim().toLowerCase();
    const existing = entriesByWord.get(key);
    if (!existing) return false;
    entriesByWord.delete(key);
    wordSet.delete(key);
    const idx = words.indexOf(key);
    if (idx >= 0) words.splice(idx, 1);
    const p1 = existing.alphaOnly.slice(0, 1);
    const b1 = byPrefix1.get(p1);
    if (b1) {
      const bi = b1.findIndex((e) => e.normalizedWord === key);
      if (bi >= 0) b1.splice(bi, 1);
    }
    const p2 = existing.alphaOnly.slice(0, 2);
    const b2 = byPrefix2.get(p2);
    if (b2) {
      const bi = b2.findIndex((e) => e.normalizedWord === key);
      if (bi >= 0) b2.splice(bi, 1);
    }
    const si = starterWords.indexOf(key);
    if (si >= 0) starterWords.splice(si, 1);
    return true;
  }

  function getBucket(prefix) {
    const clean = toAlphaOnly(prefix);
    if (!clean) return [];
    if (clean.length === 1) return byPrefix1.get(clean) || [];
    if (clean.length === 2) return byPrefix2.get(clean) || [];
    const base = byPrefix2.get(clean.slice(0, 2)) || [];
    return base.filter((entry) => entry.alphaOnly.startsWith(clean));
  }

  function getEntry(word) {
    const key = String(word || '').trim().toLowerCase();
    return entriesByWord.get(key) || null;
  }

  function has(word, config = null) {
    const entry = getEntry(word);
    if (!entry) return false;
    return config ? matchesModeConfig(entry, config) : entry.status === 'VERIFIED';
  }

  function getCandidateEntries(prefix, usedSet = new Set(), minLen = 3, config = null) {
    const cleanPrefix = toAlphaOnly(prefix);
    const bucket = getBucket(cleanPrefix);
    if (!bucket.length) return [];
    const effectiveMin = Math.max(3, Number(minLen) || 3);
    const out = [];
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i];
      if (
        entry.length >= effectiveMin &&
        !usedSet.has(entry.normalizedWord) &&
        matchesModeConfig(entry, config)
      ) {
        out.push(entry);
      }
    }
    return out;
  }

  function getCandidates(prefix, usedSet = new Set(), minLen = 3, config = null) {
    return getCandidateEntries(prefix, usedSet, minLen, config).map((e) => e.normalizedWord);
  }

  function countContinuations(prefix, usedSet = new Set(), minLen = 3, config = null) {
    const cleanPrefix = toAlphaOnly(prefix);
    const bucket = getBucket(cleanPrefix);
    if (!bucket.length) return 0;
    const effectiveMin = Math.max(3, Number(minLen) || 3);
    let count = 0;
    for (let i = 0; i < bucket.length; i += 1) {
      const entry = bucket[i];
      if (
        entry.length >= effectiveMin &&
        !usedSet.has(entry.normalizedWord) &&
        matchesModeConfig(entry, config)
      ) {
        count += 1;
      }
    }
    return count;
  }

  function hasContinuation(prefix, usedSet = new Set(), minLen = 3, config = null) {
    return countContinuations(prefix, usedSet, minLen, config) > 0;
  }

  function pickStarter(usedSet = new Set(), rng = Math.random, prefixLen = 1, config = null) {
    const minNextLen = Math.max(3, prefixLen + 1);
    // Hitung sambungan sekali untuk semua awalan. Memeriksa bucket untuk setiap
    // calon starter berulang kali membuat mode Custom lambat saat kategori sempit.
    const continuationCounts = new Map();
    for (const entry of entriesByWord.values()) {
      if (entry.length < minNextLen || usedSet.has(entry.normalizedWord) || !matchesModeConfig(entry, config)) continue;
      const prefix = entry.alphaOnly.slice(0, prefixLen);
      continuationCounts.set(prefix, (continuationCounts.get(prefix) || 0) + 1);
    }
    const preferred = starterWords.filter((w) => {
      if (usedSet.has(w)) return false;
      const entry = entriesByWord.get(w);
      if (!matchesModeConfig(entry, config)) return false;
      return (continuationCounts.get(entry.alphaOnly.slice(-prefixLen)) || 0) > 0;
    });
    if (preferred.length) {
      const idx = Math.floor(rng() * preferred.length) % preferred.length;
      return preferred[idx];
    }

    const eligible = words.filter((w) => {
      if (usedSet.has(w)) return false;
      const entry = entriesByWord.get(w);
      if (!matchesModeConfig(entry, config)) return false;
      return (continuationCounts.get(entry.alphaOnly.slice(-prefixLen)) || 0) > 0;
    });
    if (eligible.length) {
      const idx = Math.floor(rng() * eligible.length) % eligible.length;
      return eligible[idx];
    }

    const modeAny = words.filter((w) => {
      if (usedSet.has(w)) return false;
      return matchesModeConfig(entriesByWord.get(w), config);
    });
    if (modeAny.length) {
      const idx = Math.floor(rng() * modeAny.length) % modeAny.length;
      return modeAny[idx];
    }

    const fallbackPool = starterWords.length ? starterWords : words;
    if (!fallbackPool.length) return 'meja';
    const idx = Math.floor(rng() * fallbackPool.length) % fallbackPool.length;
    return fallbackPool[idx];
  }

  function exportCompactSnapshot() {
    const out = [];
    for (const entry of entriesByWord.values()) {
      const isPlainStandard =
        entry.language === 'id' &&
        !entry.region &&
        !entry.meaning &&
        !entry.isSlang &&
        !entry.isProperNoun &&
        entry.categories.length === 1 &&
        entry.categories[0] === 'STANDARD_ID';
      if (isPlainStandard) {
        out.push(entry.normalizedWord);
      } else {
        out.push({
          w: entry.normalizedWord,
          d: entry.word !== entry.normalizedWord ? entry.word : undefined,
          c: entry.categories,
          l: entry.language !== 'id' ? entry.language : undefined,
          r: entry.region || undefined,
          m: entry.meaning || undefined,
          s: entry.isSlang ? 1 : undefined,
          p: entry.isProperNoun ? 1 : undefined
        });
      }
    }
    return out;
  }

  return {
    words,
    wordSet,
    entriesByWord,
    byPrefix1,
    byPrefix2,
    get starterWords() {
      return starterWords;
    },
    get size() {
      return words.length;
    },
    has,
    getEntry,
    matchesModeConfig,
    addVerifiedEntry,
    removeWord,
    getCandidateEntries,
    getCandidates,
    countContinuations,
    hasContinuation,
    pickStarter,
    exportCompactSnapshot
  };
}

/**
 * Membangun kamus offline dari teks daftar kata (1 kata per baris).
 */
export function createDictionaryFromText(rawText) {
  const entries = [];
  for (const rawLine of String(rawText || '').split(/\r?\n/)) {
    const word = rawLine.trim().toLowerCase();
    if (!word || !/^[a-z]{3,12}$/.test(word)) continue;
    entries.push({
      word,
      normalizedWord: word,
      categories: ['STANDARD_ID'],
      language: 'id',
      status: 'VERIFIED',
      source: 'wordnet-bahasa'
    });
  }
  return createDictionaryFromEntries(entries);
}

export function createDictionaryFromSnapshot(snapshotPayload) {
  const items = Array.isArray(snapshotPayload?.entries) ? snapshotPayload.entries : [];
  const entries = items.map((item) => {
    if (typeof item === 'string') {
      return {
        word: item,
        normalizedWord: item,
        categories: ['STANDARD_ID'],
        language: 'id',
        status: 'VERIFIED'
      };
    }
    return {
      word: item.d || item.w,
      normalizedWord: item.w,
      categories: item.c || ['STANDARD_ID'],
      language: item.l || 'id',
      region: item.r || null,
      meaning: item.m || null,
      isSlang: Boolean(item.s),
      isProperNoun: Boolean(item.p),
      status: 'VERIFIED'
    };
  });
  return createDictionaryFromEntries(entries);
}

/**
 * Memuat kamus Sambung Kata di browser dari snapshot database server,
 * dengan fallback otomatis ke berkas statis words.txt bila offline.
 */
export async function loadBrowserDictionary({
  snapshotUrl = '/api/sambung-kata/dictionary/snapshot',
  staticSnapshotUrl = '/games/sambung-kata/dictionary-snapshot.json?v=1',
  fallbackUrl = '/games/sambung-kata/words.txt?v=1'
} = {}) {
  if (!browserDictionaryPromise) {
    browserDictionaryPromise = (async () => {
      for (const url of [snapshotUrl, staticSnapshotUrl]) {
        if (!url) continue;
        try {
          const res = await fetch(url, { cache: 'no-cache' });
          if (res.ok) {
            const payload = await res.json();
            if (Array.isArray(payload?.entries) && payload.entries.length > 0) {
              return createDictionaryFromSnapshot(payload);
            }
          }
        } catch {
          // Lanjut ke sumber cadangan berikutnya saat snapshot tidak tersedia
        }
      }
      const fallbackRes = await fetch(fallbackUrl, { cache: 'force-cache' });
      if (!fallbackRes.ok) throw new Error('Gagal memuat kamus Sambung Kata.');
      const text = await fallbackRes.text();
      return createDictionaryFromText(text);
    })().catch((err) => {
      browserDictionaryPromise = null;
      throw err;
    });
  }
  return browserDictionaryPromise;
}

export function resetBrowserDictionaryCache() {
  browserDictionaryPromise = null;
}
