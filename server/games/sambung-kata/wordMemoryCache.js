import { createHash } from 'node:crypto';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { searchWordPage, sortWordExport } from '../../shared/wordPage.js';
const gzipAsync = promisify(gzip);
import { rowToDictionaryWord } from './dictionaryDb.js';
import { AVAILABLE_CATEGORIES, createDictionaryFromEntries } from '../../../public/games/sambung-kata/dictionary.js';

// Only words being edited enter the small SQLite mutation workspace.
// The complete catalogue and gameplay indexes stay in JavaScript memory.
export async function createWordMemoryCache(remoteRows, localDb) {
  const words = new Map(), ids = new Map();
  const dictionary = createDictionaryFromEntries([]);
  let snapshot = null;
  let compressedSnapshot = null;
  let compressionPending = null;
  const byStatus = Object.create(null), byLanguage = Object.create(null), byCategory = Object.create(null);
  let discoveredWords = 0;
  function count(entry, delta) {
    if (!entry) return;
    for (const [counts, keys] of [[byStatus, [entry.status]], [byLanguage, [entry.language]], [byCategory, entry.categories]]) {
      for (const key of keys) {
        counts[key] = (counts[key] || 0) + delta;
        if (!counts[key]) delete counts[key];
      }
    }
    if (entry.verificationMethod?.includes('smart') || entry.source === 'player-discovery') discoveredWords += delta;
  }
  const localRow = row => ({ ...row, categories: typeof row.categories === 'string' ? row.categories : JSON.stringify(row.categories || []), aliases: typeof row.aliases === 'string' ? row.aliases : JSON.stringify(row.aliases || []), is_slang: Number(!!row.is_slang), is_proper_noun: Number(!!row.is_proper_noun), is_offensive: Number(!!row.is_offensive) });
  function put(row) {
    if (!row) return;
    const entry = rowToDictionaryWord(localRow(row));
    const previous = words.get(entry.normalizedWord);
    const indexChanged = !previous || ['word','language','region','meaning','isSlang','isProperNoun','isOffensive','status'].some(key=>previous[key]!==entry[key])
      || JSON.stringify(previous.categories)!==JSON.stringify(entry.categories);
    count(previous, -1);
    count(entry, 1);
    if (previous && previous.id !== entry.id) ids.delete(previous.id);
    words.set(entry.normalizedWord, entry); ids.set(entry.id, entry);
    if (indexChanged) {
      // addVerifiedEntry merges metadata. An edit must replace old metadata so
      // removed categories cannot remain playable. Usage-only writes skip this.
      if (previous) dictionary.removeWord(previous.normalizedWord);
      if (entry.status === 'VERIFIED' && !entry.isOffensive) dictionary.addVerifiedEntry(entry);
      snapshot = null;
      compressedSnapshot = null;
    }
  }
  function remove(normalizedWord) {
    const key = String(normalizedWord || '').trim().toLowerCase();
    if (!key) return false;
    const existing = words.get(key);
    if (!existing) return false;
    count(existing, -1);
    words.delete(key);
    if (ids.get(existing.id) === existing) ids.delete(existing.id);
    dictionary.removeWord(existing.normalizedWord);
    snapshot = null;
    compressedSnapshot = null;
    return true;
  }
  for (let i = 0; i < remoteRows.length; i++) {
    put(remoteRows[i]);
    if (i % 500 === 0) await yieldTurn();
  }
  function hydrate(key) {
    const entry = ids.get(key) || words.get(String(key).trim().toLowerCase());
    if (!entry || localDb.getWord(entry.normalizedWord)) return;
    const row = localRow(Object.fromEntries(Object.entries(entry).map(([key, value]) => [key.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`), value instanceof Date ? value.toISOString() : value])));
    const columns = Object.keys(row);
    localDb.db.prepare(`INSERT OR IGNORE INTO dictionary_words (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(c => row[c]));
    const insertCategory = localDb.db.prepare('INSERT OR IGNORE INTO dictionary_word_categories (word_id,category) VALUES (?,?)');
    for (const category of entry.categories) insertCategory.run(entry.id, category);
  }
  function growth() {
    return { totalWords: words.size, verifiedInMemory: dictionary.size, discoveredWords, byStatus: { ...byStatus }, byLanguage: { ...byLanguage }, byCategory: { ...byCategory }, datasets: localDb.getGrowthStats().datasets };
  }
  function categories() {
    const catalog = new Map([...AVAILABLE_CATEGORIES, ...localDb.getConfig('availableCategories', [])].map(c => [c.id, { ...c, count: 0 }]));
    for (const [id, count] of Object.entries(byCategory)) catalog.set(id, { id, label: catalog.get(id)?.label || id, count });
    return [...catalog.values()];
  }
  const api = {
    dictionary,
    getWord: key => words.get(String(key).trim().toLowerCase()) || null,
    getWordById: id => ids.get(id) || null,
    exportWords: () => [...words.values()].sort((a,b) => a.normalizedWord.localeCompare(b.normalizedWord)),
    exportWordsAsync: () => sortWordExport(words.values()),
    getGrowthStats: growth,
    getAvailableCategories: categories,
    getSnapshotPayload: () => snapshot ||= { version: 2, totalWords: dictionary.size, categories: categories(), entries: dictionary.exportCompactSnapshot() },
    async getCompressedSnapshot() {
      if (!compressedSnapshot) {
        if (compressionPending) return compressionPending;
        const payload = api.getSnapshotPayload();
        compressionPending = (async () => {
        const jsonBuf = Buffer.from(JSON.stringify(payload), 'utf8');
        const gzipBuffer = await gzipAsync(jsonBuf, { level: 6 });
        const etag = `"${createHash('sha256').update(gzipBuffer).digest('hex').slice(0, 24)}"`;
        const result = { gzipBuffer, etag, rawLength: jsonBuf.length };
        if (snapshot === payload) compressedSnapshot = result;
        return result;
        })().finally(() => { compressionPending = null; });
        return compressionPending;
      }
      return compressedSnapshot;
    },
    searchWordsAsync: options => searchWordPage(words.values(), options),
    searchWords({ q = '', status = '', category = '', language = '', firstLetter = '', limit = 50, offset = 0 } = {}) {
      const query = q.toLowerCase();
      const items = [...words.values()].filter(e => (!query || e.normalizedWord.includes(query) || e.meaning?.toLowerCase().includes(query)) && (!status || e.status === status.toUpperCase()) && (!category || e.categories.includes(category.toUpperCase())) && (!language || e.language === language) && (!firstLetter || e.firstLetter === firstLetter));
      items.sort((a,b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING') || String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.normalizedWord.localeCompare(b.normalizedWord));
      const start = Math.max(0, Number(offset) || 0);
      return { total: items.length, items: items.slice(start, start + Math.max(1, Math.min(1000, Number(limit) || 50))) };
    }
  };
  return { api, hydrate, put, remove, invalidateSnapshot() { snapshot = null; compressedSnapshot = null; } };
}
