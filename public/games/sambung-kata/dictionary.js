let browserDictionaryPromise = null;

/**
 * Membangun struktur kamus offline dari teks daftar kata (1 kata per baris).
 */
export function createDictionaryFromText(rawText) {
  const words = [];
  const wordSet = new Set();
  const byPrefix1 = new Map();
  const byPrefix2 = new Map();

  for (const rawLine of String(rawText || '').split(/\r?\n/)) {
    const word = rawLine.trim().toLowerCase();
    if (!word || !/^[a-z]{3,12}$/.test(word) || wordSet.has(word)) continue;
    wordSet.add(word);
    words.push(word);

    const p1 = word.slice(0, 1);
    if (!byPrefix1.has(p1)) byPrefix1.set(p1, []);
    byPrefix1.get(p1).push(word);

    const p2 = word.slice(0, 2);
    if (!byPrefix2.has(p2)) byPrefix2.set(p2, []);
    byPrefix2.get(p2).push(word);
  }

  const starterWords = words.filter((word) => {
    if (word.length < 4 || word.length > 7) return false;
    const tail1 = word.slice(-1);
    const tail2 = word.slice(-2);
    return (byPrefix1.get(tail1)?.length || 0) >= 25 && (byPrefix2.get(tail2)?.length || 0) >= 15;
  });

  function getBucket(prefix) {
    if (!prefix) return [];
    if (prefix.length === 1) return byPrefix1.get(prefix) || [];
    if (prefix.length === 2) return byPrefix2.get(prefix) || [];
    const base = byPrefix2.get(prefix.slice(0, 2)) || [];
    return base.filter((w) => w.startsWith(prefix));
  }

  function has(word) {
    return wordSet.has(String(word || '').trim().toLowerCase());
  }

  function getCandidates(prefix, usedSet = new Set(), minLen = 3) {
    const cleanPrefix = String(prefix || '').trim().toLowerCase();
    const bucket = getBucket(cleanPrefix);
    if (!bucket.length) return [];
    const effectiveMin = Math.max(3, Number(minLen) || 3);
    const out = [];
    for (let i = 0; i < bucket.length; i += 1) {
      const candidate = bucket[i];
      if (candidate.length >= effectiveMin && !usedSet.has(candidate)) {
        out.push(candidate);
      }
    }
    return out;
  }

  function hasContinuation(prefix, usedSet = new Set(), minLen = 3) {
    const cleanPrefix = String(prefix || '').trim().toLowerCase();
    const bucket = getBucket(cleanPrefix);
    const effectiveMin = Math.max(3, Number(minLen) || 3);
    for (let i = 0; i < bucket.length; i += 1) {
      const candidate = bucket[i];
      if (candidate.length >= effectiveMin && !usedSet.has(candidate)) {
        return true;
      }
    }
    return false;
  }

  function pickStarter(usedSet = new Set(), rng = Math.random, prefixLen = 1) {
    const minNextLen = Math.max(3, prefixLen + 1);
    const preferred = starterWords.filter((w) => {
      if (usedSet.has(w)) return false;
      return hasContinuation(w.slice(-prefixLen), usedSet, minNextLen);
    });
    const pool = preferred.length
      ? preferred
      : words.filter((w) => !usedSet.has(w) && hasContinuation(w.slice(-prefixLen), usedSet, minNextLen));

    if (pool.length) {
      const idx = Math.floor(rng() * pool.length) % pool.length;
      return pool[idx];
    }
    const fallbackPool = starterWords.length ? starterWords : words;
    if (!fallbackPool.length) return 'meja';
    const idx = Math.floor(rng() * fallbackPool.length) % fallbackPool.length;
    return fallbackPool[idx];
  }

  return {
    words,
    wordSet,
    byPrefix1,
    byPrefix2,
    starterWords,
    size: words.length,
    has,
    getCandidates,
    hasContinuation,
    pickStarter
  };
}

/**
 * Memuat kamus Sambung Kata di browser dengan cache memoized.
 */
export async function loadBrowserDictionary(url = '/games/sambung-kata/words.txt?v=1') {
  if (!browserDictionaryPromise) {
    browserDictionaryPromise = fetch(url, { cache: 'force-cache' })
      .then((res) => {
        if (!res.ok) throw new Error('Gagal memuat kamus Sambung Kata.');
        return res.text();
      })
      .then((text) => createDictionaryFromText(text))
      .catch((err) => {
        browserDictionaryPromise = null;
        throw err;
      });
  }
  return browserDictionaryPromise;
}
