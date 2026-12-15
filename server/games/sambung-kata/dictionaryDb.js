import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  AVAILABLE_CATEGORIES,
  createDictionaryFromEntries
} from '../../../public/games/sambung-kata/dictionary.js';
import { normalizeWordInput } from '../../../public/games/sambung-kata/normalizer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../../..');

export const DEFAULT_DB_PATH = path.join(ROOT_DIR, 'data', 'sambung-kata-dictionary.sqlite');
export const DEFAULT_WORDS_TXT_PATH = path.join(ROOT_DIR, 'public', 'games', 'sambung-kata', 'words.txt');
export const DEFAULT_SEEDS_DIR = path.join(ROOT_DIR, 'data', 'sambung-kata', 'seeds');

export const DEFAULT_ADMIN_STREAK_CONFIG = Object.freeze({
  enabled: true,
  maxBonusPerAnswer: 50,
  resetOnWrongAnswer: false,
  resetOnTimeout: true,
  resetOnSkip: true,
  contributionRewardPoints: 5,
  tiers: [
    { minStreak: 1, bonusPoints: 0, label: 'Normal' },
    { minStreak: 3, bonusPoints: 5, label: 'Nice Streak' },
    { minStreak: 5, bonusPoints: 10, label: 'On Fire' },
    { minStreak: 10, bonusPoints: 20, label: 'Unstoppable' },
    { minStreak: 15, bonusPoints: 30, label: 'Legendary' },
    { minStreak: 20, bonusPoints: 50, label: 'Godlike' }
  ]
});

export const ACHIEVEMENT_DEFS = Object.freeze([
  { id: 'first_word', title: 'First Word', desc: 'Jawaban benar pertama di Sambung Kata' },
  { id: 'on_fire', title: 'On Fire', desc: 'Mencapai streak 5 jawaban benar beruntun' },
  { id: 'word_master', title: 'Word Master', desc: 'Mencapai streak 10 jawaban benar beruntun' },
  { id: 'legendary_streak', title: 'Legendary Streak', desc: 'Mencapai streak 20 jawaban benar beruntun' },
  { id: 'word_explorer', title: 'Word Explorer', desc: 'Menemukan 10 kata baru tervalidasi' },
  { id: 'dictionary_builder', title: 'Dictionary Builder', desc: 'Menyumbangkan 100 kata tervalidasi' },
  { id: 'polyglot', title: 'Polyglot', desc: 'Menggunakan kosakata dari minimal 3 bahasa berbeda' },
  { id: 'geography_master', title: 'Geography Master', desc: 'Menjawab 15 kata bertema geografi, kota, atau negara' },
  { id: 'animal_expert', title: 'Animal Expert', desc: 'Menjawab 15 nama hewan dengan benar' }
]);

const ALLOWED_STATUSES = new Set(['PENDING', 'VERIFIED', 'REJECTED', 'BLOCKED']);

function safeJsonParse(raw, fallback) {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function rowToDictionaryWord(row) {
  if (!row) return null;
  return {
    id: row.id,
    word: row.word,
    normalizedWord: row.normalized_word,
    firstLetter: row.first_letter,
    lastLetter: row.last_letter,
    length: Number(row.length),
    categories: safeJsonParse(row.categories, ['STANDARD_ID']),
    language: row.language || 'id',
    region: row.region || null,
    meaning: row.meaning || null,
    aliases: safeJsonParse(row.aliases, []),
    isSlang: Boolean(row.is_slang),
    isProperNoun: Boolean(row.is_proper_noun),
    isOffensive: Boolean(row.is_offensive),
    status: row.status,
    confidenceScore: row.confidence_score === null || row.confidence_score === undefined
      ? null
      : Number(row.confidence_score),
    source: row.source,
    verificationMethod: row.verification_method || null,
    submittedBy: row.submitted_by || null,
    usageCount: Number(row.usage_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    verifiedAt: row.verified_at || null
  };
}

function buildWordRecord(raw, nowIso) {
  const norm = normalizeWordInput(String(raw.word || raw.normalizedWord || ''), {
    allowMultiWord: true,
    allowHyphen: true,
    maxLength: 32
  });
  if (!norm.ok) return null;

  const categories = Array.isArray(raw.categories) && raw.categories.length
    ? Array.from(new Set(raw.categories.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)))
    : ['STANDARD_ID'];
  const status = ALLOWED_STATUSES.has(String(raw.status || 'VERIFIED').toUpperCase())
    ? String(raw.status || 'VERIFIED').toUpperCase()
    : 'VERIFIED';

  return {
    id: raw.id || `skw_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    word: norm.displayWord,
    normalizedWord: norm.normalizedWord,
    firstLetter: norm.firstLetter,
    lastLetter: norm.lastLetter,
    length: norm.length,
    categories,
    language: String(raw.language || 'id').trim().toLowerCase() || 'id',
    region: raw.region ? String(raw.region).trim() : null,
    meaning: raw.meaning ? String(raw.meaning).trim() : null,
    aliases: Array.isArray(raw.aliases)
      ? Array.from(new Set(raw.aliases.map((a) => String(a || '').trim().toLowerCase()).filter(Boolean)))
      : [],
    isSlang: Boolean(raw.isSlang) || categories.includes('SLANG'),
    isProperNoun: Boolean(raw.isProperNoun),
    isOffensive: Boolean(raw.isOffensive),
    status,
    confidenceScore: raw.confidenceScore === null || raw.confidenceScore === undefined
      ? null
      : Number(raw.confidenceScore),
    source: String(raw.source || 'meja-main').trim() || 'meja-main',
    verificationMethod: raw.verificationMethod ? String(raw.verificationMethod).trim() : null,
    submittedBy: raw.submittedBy ? String(raw.submittedBy).trim().slice(0, 48) : null,
    usageCount: Math.max(0, Number(raw.usageCount || 0)),
    createdAt: raw.createdAt || nowIso,
    updatedAt: nowIso,
    verifiedAt: status === 'VERIFIED' ? (raw.verifiedAt || nowIso) : (raw.verifiedAt || null)
  };
}

function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations').all();
  const applied = new Set(appliedRows.map((r) => Number(r.version)));

  const migrations = [
    {
      version: 1,
      name: 'init_dictionary_schema',
      sql: `
        CREATE TABLE IF NOT EXISTS dictionary_words (
          id TEXT PRIMARY KEY,
          word TEXT NOT NULL,
          normalized_word TEXT NOT NULL UNIQUE,
          first_letter TEXT NOT NULL,
          last_letter TEXT NOT NULL,
          length INTEGER NOT NULL,
          categories TEXT NOT NULL DEFAULT '["STANDARD_ID"]',
          language TEXT NOT NULL DEFAULT 'id',
          region TEXT,
          meaning TEXT,
          aliases TEXT NOT NULL DEFAULT '[]',
          is_slang INTEGER NOT NULL DEFAULT 0,
          is_proper_noun INTEGER NOT NULL DEFAULT 0,
          is_offensive INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'VERIFIED',
          confidence_score REAL,
          source TEXT NOT NULL DEFAULT 'meja-main',
          verification_method TEXT,
          submitted_by TEXT,
          usage_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          verified_at TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_dict_status_first_len
          ON dictionary_words (status, first_letter, length);
        CREATE INDEX IF NOT EXISTS idx_dict_status_last
          ON dictionary_words (status, last_letter);
        CREATE INDEX IF NOT EXISTS idx_dict_language
          ON dictionary_words (language);
        CREATE INDEX IF NOT EXISTS idx_dict_status
          ON dictionary_words (status);

        CREATE TABLE IF NOT EXISTS dictionary_word_categories (
          word_id TEXT NOT NULL,
          category TEXT NOT NULL,
          PRIMARY KEY (word_id, category),
          FOREIGN KEY (word_id) REFERENCES dictionary_words(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS idx_word_cats_cat
          ON dictionary_word_categories (category);

        CREATE TABLE IF NOT EXISTS dictionary_datasets (
          dataset_id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          source TEXT NOT NULL,
          license TEXT NOT NULL,
          version TEXT NOT NULL,
          entry_count INTEGER NOT NULL DEFAULT 0,
          imported_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS dictionary_audit_logs (
          id TEXT PRIMARY KEY,
          word_id TEXT,
          normalized_word TEXT,
          action TEXT NOT NULL,
          actor TEXT NOT NULL,
          prev_status TEXT,
          next_status TEXT,
          details TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_audit_created
          ON dictionary_audit_logs (created_at DESC);

        CREATE TABLE IF NOT EXISTS dictionary_config (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS validation_cache (
          normalized_word TEXT PRIMARY KEY,
          decision TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_val_cache_exp
          ON validation_cache (expires_at);

        CREATE TABLE IF NOT EXISTS player_stats (
          player_key TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          total_correct INTEGER NOT NULL DEFAULT 0,
          total_wrong INTEGER NOT NULL DEFAULT 0,
          highest_streak INTEGER NOT NULL DEFAULT 0,
          total_streak_bonus INTEGER NOT NULL DEFAULT 0,
          new_words_found INTEGER NOT NULL DEFAULT 0,
          approved_contributions INTEGER NOT NULL DEFAULT 0,
          total_points INTEGER NOT NULL DEFAULT 0,
          personal_best INTEGER NOT NULL DEFAULT 0,
          games_won INTEGER NOT NULL DEFAULT 0,
          games_played INTEGER NOT NULL DEFAULT 0,
          categories_json TEXT NOT NULL DEFAULT '{}',
          languages_json TEXT NOT NULL DEFAULT '{}',
          achievements_json TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL
        );
      `
    }
  ];

  const insertMigration = db.prepare(
    'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)'
  );
  for (const mig of migrations) {
    if (applied.has(mig.version)) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(mig.sql);
      insertMigration.run(mig.version, mig.name, new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }
}

export function createSambungKataDictionaryDb({
  dbPath = process.env.NODE_TEST_CONTEXT ? ':memory:' : (process.env.SAMBUNG_KATA_DB_PATH || DEFAULT_DB_PATH),
  wordsTxtPath = DEFAULT_WORDS_TXT_PATH,
  seedsDir = DEFAULT_SEEDS_DIR,
  autoBootstrap = true
} = {}) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (dir) fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    try {
      db.exec('PRAGMA journal_mode = WAL;');
    } catch {
      // Fallback safely if environment doesn't support WAL
    }
  }
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);

  const stmts = {
    getByNorm: db.prepare('SELECT * FROM dictionary_words WHERE normalized_word = ?'),
    getById: db.prepare('SELECT * FROM dictionary_words WHERE id = ?'),
    insertWord: db.prepare(`
      INSERT INTO dictionary_words (
        id, word, normalized_word, first_letter, last_letter, length,
        categories, language, region, meaning, aliases,
        is_slang, is_proper_noun, is_offensive, status, confidence_score,
        source, verification_method, submitted_by, usage_count,
        created_at, updated_at, verified_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    updateWord: db.prepare(`
      UPDATE dictionary_words SET
        word = ?, categories = ?, language = ?, region = ?, meaning = ?, aliases = ?,
        is_slang = ?, is_proper_noun = ?, is_offensive = ?, status = ?, confidence_score = ?,
        source = ?, verification_method = ?, updated_at = ?, verified_at = ?
      WHERE id = ?
    `),
    insertCategory: db.prepare(
      'INSERT OR IGNORE INTO dictionary_word_categories (word_id, category) VALUES (?, ?)'
    ),
    deleteWordCategories: db.prepare(
      'DELETE FROM dictionary_word_categories WHERE word_id = ?'
    ),
    upsertDataset: db.prepare(`
      INSERT INTO dictionary_datasets (dataset_id, name, source, license, version, entry_count, imported_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(dataset_id) DO UPDATE SET
        name = excluded.name,
        source = excluded.source,
        license = excluded.license,
        version = excluded.version,
        entry_count = excluded.entry_count,
        imported_at = excluded.imported_at
    `),
    insertAudit: db.prepare(`
      INSERT INTO dictionary_audit_logs (
        id, word_id, normalized_word, action, actor, prev_status, next_status, details, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `),
    incUsage: db.prepare(`
      UPDATE dictionary_words
      SET usage_count = usage_count + 1, updated_at = ?
      WHERE normalized_word = ?
    `),
    getConfig: db.prepare('SELECT value_json FROM dictionary_config WHERE key = ?'),
    setConfig: db.prepare(`
      INSERT INTO dictionary_config (key, value_json, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
    `),
    getValCache: db.prepare('SELECT * FROM validation_cache WHERE normalized_word = ?'),
    setValCache: db.prepare(`
      INSERT INTO validation_cache (normalized_word, decision, payload_json, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(normalized_word) DO UPDATE SET
        decision = excluded.decision,
        payload_json = excluded.payload_json,
        expires_at = excluded.expires_at,
        created_at = excluded.created_at
    `),
    listVerified: db.prepare("SELECT * FROM dictionary_words WHERE status = 'VERIFIED' AND is_offensive = 0")
  };

  let hotDictionary = createDictionaryFromEntries([]);
  let snapshotCache = null;

  function rebuildHotDictionary() {
    const rows = stmts.listVerified.all();
    const entries = rows.map(rowToDictionaryWord);
    hotDictionary = createDictionaryFromEntries(entries);
    snapshotCache = null;
    return hotDictionary;
  }

  function syncCategoriesTable(wordId, categories) {
    stmts.deleteWordCategories.run(wordId);
    for (const cat of categories) {
      stmts.insertCategory.run(wordId, cat);
    }
  }

  function writeAudit({ wordId = null, normalizedWord = null, action, actor = 'system', prevStatus = null, nextStatus = null, details = null }) {
    stmts.insertAudit.run(
      `aud_${randomUUID().replace(/-/g, '').slice(0, 14)}`,
      wordId,
      normalizedWord,
      action,
      String(actor || 'system').slice(0, 64),
      prevStatus,
      nextStatus,
      details ? JSON.stringify(details) : null,
      new Date().toISOString()
    );
  }

  function batchImportEntries(entries = [], datasetMeta = {}, actor = 'batch-import') {
    const changedWords = new Set();
    const nowIso = new Date().toISOString();
    let inserted = 0;
    let updated = 0;
    let skipped = 0;

    db.exec('BEGIN IMMEDIATE');
    try {
      for (const raw of entries) {
        const input = typeof raw === 'string'
          ? { word: raw, categories: ['STANDARD_ID'], language: 'id', status: 'VERIFIED', source: datasetMeta.source || 'batch-import' }
          : { ...raw, source: raw.source || datasetMeta.source || 'batch-import' };
        const rec = buildWordRecord(input, nowIso);
        if (!rec) {
          skipped += 1;
          continue;
        }
        changedWords.add(rec.normalizedWord);
        const existingRow = stmts.getByNorm.get(rec.normalizedWord);
        if (!existingRow) {
          stmts.insertWord.run(
            rec.id, rec.word, rec.normalizedWord, rec.firstLetter, rec.lastLetter, rec.length,
            JSON.stringify(rec.categories), rec.language, rec.region, rec.meaning, JSON.stringify(rec.aliases),
            rec.isSlang ? 1 : 0, rec.isProperNoun ? 1 : 0, rec.isOffensive ? 1 : 0, rec.status, rec.confidenceScore,
            rec.source, rec.verificationMethod || 'dataset', rec.submittedBy, rec.usageCount,
            rec.createdAt, rec.updatedAt, rec.verifiedAt
          );
          syncCategoriesTable(rec.id, rec.categories);
          inserted += 1;
        } else {
          // Jangan hapus/timpa data admin yang sudah diblokir; perkaya kategori, arti, dan wilayah bila masih kurang
          const prev = rowToDictionaryWord(existingRow);
          const mergedCats = Array.from(new Set([...prev.categories, ...rec.categories]));
          const mergedAliases = Array.from(new Set([...prev.aliases, ...rec.aliases]));
          const nextMeaning = prev.meaning || rec.meaning;
          const nextRegion = prev.region || rec.region;
          const nextLang = prev.language === 'id' && rec.language !== 'id' ? rec.language : prev.language;
          const nextIsSlang = prev.isSlang || rec.isSlang;
          const nextIsProper = prev.isProperNoun || rec.isProperNoun;

          stmts.updateWord.run(
            prev.word,
            JSON.stringify(mergedCats),
            nextLang,
            nextRegion,
            nextMeaning,
            JSON.stringify(mergedAliases),
            nextIsSlang ? 1 : 0,
            nextIsProper ? 1 : 0,
            prev.isOffensive ? 1 : 0,
            prev.status,
            prev.confidenceScore ?? rec.confidenceScore,
            prev.source,
            prev.verificationMethod || rec.verificationMethod,
            nowIso,
            prev.verifiedAt,
            prev.id
          );
          syncCategoriesTable(prev.id, mergedCats);
          updated += 1;
        }
      }

      if (datasetMeta?.datasetId) {
        stmts.upsertDataset.run(
          datasetMeta.datasetId,
          datasetMeta.name || datasetMeta.datasetId,
          datasetMeta.source || 'meja-main',
          datasetMeta.license || 'Specified in repository',
          datasetMeta.version || '1.0.0',
          inserted + updated,
          nowIso
        );
      }
      writeAudit({
        action: 'BATCH_IMPORT',
        actor,
        details: { datasetId: datasetMeta?.datasetId || null, inserted, updated, skipped }
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    for (const word of changedWords) {
      const entry = rowToDictionaryWord(stmts.getByNorm.get(word));
      if (entry.status === 'VERIFIED' && !entry.isOffensive) hotDictionary.addVerifiedEntry(entry);
    }
    snapshotCache = null;
    return { inserted, updated, skipped };
  }

  function bootstrapDatasets() {
    const summary = { datasets: [] };
    if (wordsTxtPath && fs.existsSync(wordsTxtPath)) {
      const rawText = fs.readFileSync(wordsTxtPath, 'utf8');
      const lines = rawText
        .split(/\r?\n/)
        .map((l) => l.trim().toLowerCase())
        .filter((w) => /^[a-z]{3,12}$/.test(w));
      const res = batchImportEntries(
        lines,
        {
          datasetId: 'wordnet_bahasa_v1',
          name: 'Wordnet Bahasa (Dasar Baku & Umum)',
          source: 'Wordnet Bahasa (wn-msa)',
          license: 'MIT License',
          version: '1.0.0'
        },
        'bootstrap'
      );
      summary.datasets.push({ datasetId: 'wordnet_bahasa_v1', ...res });
    }

    if (seedsDir && fs.existsSync(seedsDir)) {
      const files = fs.readdirSync(seedsDir).filter((f) => f.endsWith('.json')).sort();
      for (const file of files) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(seedsDir, file), 'utf8'));
          if (Array.isArray(parsed?.entries) && parsed.entries.length > 0) {
            const res = batchImportEntries(
              parsed.entries,
              {
                datasetId: parsed.datasetId || path.basename(file, '.json'),
                name: parsed.name || file,
                source: parsed.source || file,
                license: parsed.license || 'CC0-1.0',
                version: parsed.version || '1.0.0'
              },
              'bootstrap'
            );
            summary.datasets.push({ datasetId: parsed.datasetId || file, ...res });
          }
        } catch (err) {
          // Tetap lanjut bila satu file seed gagal
          summary.datasets.push({ datasetId: file, error: err.message });
        }
      }
    }

    setConfig('streakConfig', getConfig('streakConfig', null) || DEFAULT_ADMIN_STREAK_CONFIG, 'bootstrap');
    setConfig('availableCategories', AVAILABLE_CATEGORIES, 'bootstrap');
    // Initial seed imports add words incrementally; finalize starter eligibility
    // once after all buckets exist, just as reopening an existing database does.
    rebuildHotDictionary();
    return summary;
  }

  function bootstrapIfEmpty() {
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM dictionary_words').get();
    if (Number(countRow?.cnt || 0) === 0) {
      return bootstrapDatasets();
    }
    // Pastikan dataset seed baru ikut terimpor bila belum tercatat
    const existingDatasets = new Set(
      db.prepare('SELECT dataset_id FROM dictionary_datasets').all().map((r) => r.dataset_id)
    );
    if (seedsDir && fs.existsSync(seedsDir)) {
      const files = fs.readdirSync(seedsDir).filter((f) => f.endsWith('.json')).sort();
      let ranAny = false;
      for (const file of files) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(seedsDir, file), 'utf8'));
          const dId = parsed?.datasetId || path.basename(file, '.json');
          if (!existingDatasets.has(dId) && Array.isArray(parsed?.entries)) {
            batchImportEntries(parsed.entries, {
              datasetId: dId,
              name: parsed.name || file,
              source: parsed.source || file,
              license: parsed.license || 'CC0-1.0',
              version: parsed.version || '1.0.0'
            }, 'bootstrap-sync');
            ranAny = true;
          }
        } catch {
          // Ignore malformed seed
        }
      }
      if (!ranAny) rebuildHotDictionary();
    } else {
      rebuildHotDictionary();
    }
    if (!stmts.getConfig.get('streakConfig')) {
      setConfig('streakConfig', DEFAULT_ADMIN_STREAK_CONFIG, 'bootstrap');
    }
    const storedCats = getConfig('availableCategories', null);
    const storedIds = new Set(Array.isArray(storedCats) ? storedCats.map((c) => c?.id) : []);
    if (!Array.isArray(storedCats) || AVAILABLE_CATEGORIES.some((c) => !storedIds.has(c.id))) {
      setConfig('availableCategories', AVAILABLE_CATEGORIES, 'bootstrap');
    }
    return { skipped: true };
  }

  function getWord(normalizedWord) {
    const key = String(normalizedWord || '').trim().toLowerCase();
    if (!key) return null;
    return rowToDictionaryWord(stmts.getByNorm.get(key));
  }

  function getWordById(id) {
    if (!id) return null;
    return rowToDictionaryWord(stmts.getById.get(id));
  }

  /**
   * Mendaftarkan kata temuan baru secara atomik memakai transaksi IMMEDIATE
   * agar hanya penemu pertama yang berhak atas contribution bonus.
   */
  function registerDiscoveredWordAtomic(rawEntry, actor = 'smart-validator') {
    const nowIso = new Date().toISOString();
    const rec = buildWordRecord(rawEntry, nowIso);
    if (!rec) {
      return { ok: false, error: 'Format kata tidak valid.', isFirstDiscoverer: false, entry: null };
    }

    let isFirstDiscoverer = false;
    let savedEntry = null;

    db.exec('BEGIN IMMEDIATE');
    try {
      const existingRow = stmts.getByNorm.get(rec.normalizedWord);
      if (!existingRow) {
        stmts.insertWord.run(
          rec.id, rec.word, rec.normalizedWord, rec.firstLetter, rec.lastLetter, rec.length,
          JSON.stringify(rec.categories), rec.language, rec.region, rec.meaning, JSON.stringify(rec.aliases),
          rec.isSlang ? 1 : 0, rec.isProperNoun ? 1 : 0, rec.isOffensive ? 1 : 0, rec.status, rec.confidenceScore,
          rec.source, rec.verificationMethod || 'smart-validation', rec.submittedBy, 0,
          rec.createdAt, rec.updatedAt, rec.verifiedAt
        );
        syncCategoriesTable(rec.id, rec.categories);
        writeAudit({
          wordId: rec.id,
          normalizedWord: rec.normalizedWord,
          action: `DISCOVER_${rec.status}`,
          actor,
          prevStatus: null,
          nextStatus: rec.status,
          details: { source: rec.source, method: rec.verificationMethod, submittedBy: rec.submittedBy }
        });
        isFirstDiscoverer = rec.status === 'VERIFIED';
        savedEntry = rowToDictionaryWord(stmts.getByNorm.get(rec.normalizedWord));
      } else {
        const prev = rowToDictionaryWord(existingRow);
        // Jika sebelumnya PENDING dan kini terverifikasi penuh, promosikan menjadi VERIFIED
        if (prev.status === 'PENDING' && rec.status === 'VERIFIED') {
          const mergedCats = Array.from(new Set([...prev.categories, ...rec.categories]));
          stmts.updateWord.run(
            prev.word,
            JSON.stringify(mergedCats),
            rec.language || prev.language,
            rec.region || prev.region,
            rec.meaning || prev.meaning,
            JSON.stringify(prev.aliases),
            (prev.isSlang || rec.isSlang) ? 1 : 0,
            (prev.isProperNoun || rec.isProperNoun) ? 1 : 0,
            prev.isOffensive ? 1 : 0,
            'VERIFIED',
            rec.confidenceScore ?? prev.confidenceScore,
            rec.source || prev.source,
            rec.verificationMethod || prev.verificationMethod,
            nowIso,
            nowIso,
            prev.id
          );
          syncCategoriesTable(prev.id, mergedCats);
          writeAudit({
            wordId: prev.id,
            normalizedWord: prev.normalizedWord,
            action: 'PROMOTE_PENDING_TO_VERIFIED',
            actor,
            prevStatus: prev.status,
            nextStatus: 'VERIFIED',
            details: { submittedBy: rec.submittedBy }
          });
          isFirstDiscoverer = true;
          savedEntry = rowToDictionaryWord(stmts.getById.get(prev.id));
        } else {
          isFirstDiscoverer = false;
          savedEntry = prev;
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    if (savedEntry?.status === 'VERIFIED' && !savedEntry.isOffensive) {
      hotDictionary.addVerifiedEntry(savedEntry);
      snapshotCache = null;
    }

    return { ok: true, isFirstDiscoverer, entry: savedEntry };
  }

  function addWordAdmin(rawEntry, actor = 'admin') {
    const nowIso = new Date().toISOString();
    const rec = buildWordRecord(rawEntry, nowIso);
    if (!rec) {
      return { ok: false, error: 'Kata tidak valid atau mengandung karakter terlarang.' };
    }
    const existing = stmts.getByNorm.get(rec.normalizedWord);
    if (existing) {
      return { ok: false, error: `Kata "${rec.normalizedWord}" sudah terdaftar di kamus.` };
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      stmts.insertWord.run(
        rec.id, rec.word, rec.normalizedWord, rec.firstLetter, rec.lastLetter, rec.length,
        JSON.stringify(rec.categories), rec.language, rec.region, rec.meaning, JSON.stringify(rec.aliases),
        rec.isSlang ? 1 : 0, rec.isProperNoun ? 1 : 0, rec.isOffensive ? 1 : 0, rec.status, rec.confidenceScore,
        rec.source || 'admin-panel', rec.verificationMethod || 'admin-manual', rec.submittedBy || actor, 0,
        rec.createdAt, rec.updatedAt, rec.status === 'VERIFIED' ? nowIso : null
      );
      syncCategoriesTable(rec.id, rec.categories);
      writeAudit({
        wordId: rec.id,
        normalizedWord: rec.normalizedWord,
        action: 'ADMIN_ADD_WORD',
        actor,
        prevStatus: null,
        nextStatus: rec.status
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    const saved = rowToDictionaryWord(stmts.getById.get(rec.id));
    if (saved.status === 'VERIFIED' && !saved.isOffensive) {
      hotDictionary.addVerifiedEntry(saved);
      snapshotCache = null;
    }
    return { ok: true, entry: saved };
  }

  function updateWordAdmin(idOrNormalized, patch = {}, actor = 'admin') {
    const existingRow = stmts.getById.get(idOrNormalized) || stmts.getByNorm.get(String(idOrNormalized || '').toLowerCase());
    if (!existingRow) {
      return { ok: false, error: 'Entri kata tidak ditemukan.' };
    }
    const prev = rowToDictionaryWord(existingRow);
    const nowIso = new Date().toISOString();

    const nextStatus = patch.status !== undefined
      ? (ALLOWED_STATUSES.has(String(patch.status).toUpperCase()) ? String(patch.status).toUpperCase() : prev.status)
      : prev.status;

    const nextCategories = Array.isArray(patch.categories) && patch.categories.length
      ? Array.from(new Set(patch.categories.map((c) => String(c || '').trim().toUpperCase()).filter(Boolean)))
      : prev.categories;
    const nextMeaning = patch.meaning !== undefined ? (patch.meaning ? String(patch.meaning).trim() : null) : prev.meaning;
    const nextRegion = patch.region !== undefined ? (patch.region ? String(patch.region).trim() : null) : prev.region;
    const nextLang = patch.language !== undefined ? (String(patch.language || 'id').trim().toLowerCase() || 'id') : prev.language;
    const nextAliases = Array.isArray(patch.aliases)
      ? Array.from(new Set(patch.aliases.map((a) => String(a || '').trim().toLowerCase()).filter(Boolean)))
      : prev.aliases;
    const nextIsSlang = patch.isSlang !== undefined ? Boolean(patch.isSlang) : (prev.isSlang || nextCategories.includes('SLANG'));
    const nextIsProper = patch.isProperNoun !== undefined ? Boolean(patch.isProperNoun) : prev.isProperNoun;
    const nextIsOffensive = patch.isOffensive !== undefined ? Boolean(patch.isOffensive) : (nextStatus === 'BLOCKED' ? true : prev.isOffensive);
    const nextVerifiedAt = nextStatus === 'VERIFIED' ? (prev.verifiedAt || nowIso) : prev.verifiedAt;

    db.exec('BEGIN IMMEDIATE');
    try {
      stmts.updateWord.run(
        patch.word ? String(patch.word).trim() : prev.word,
        JSON.stringify(nextCategories),
        nextLang,
        nextRegion,
        nextMeaning,
        JSON.stringify(nextAliases),
        nextIsSlang ? 1 : 0,
        nextIsProper ? 1 : 0,
        nextIsOffensive ? 1 : 0,
        nextStatus,
        patch.confidenceScore !== undefined ? patch.confidenceScore : prev.confidenceScore,
        patch.source || prev.source,
        patch.verificationMethod || 'admin-edit',
        nowIso,
        nextVerifiedAt,
        prev.id
      );
      syncCategoriesTable(prev.id, nextCategories);
      writeAudit({
        wordId: prev.id,
        normalizedWord: prev.normalizedWord,
        action: nextStatus !== prev.status ? `ADMIN_STATUS_${nextStatus}` : 'ADMIN_UPDATE_WORD',
        actor,
        prevStatus: prev.status,
        nextStatus,
        details: { categories: nextCategories, meaning: nextMeaning }
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }

    const updated = rowToDictionaryWord(stmts.getById.get(prev.id));
    if (updated.status === 'VERIFIED' && !updated.isOffensive) {
      hotDictionary.removeWord(updated.normalizedWord);
      hotDictionary.addVerifiedEntry(updated);
    } else {
      hotDictionary.removeWord(updated.normalizedWord);
    }
    snapshotCache = null;
    return { ok: true, entry: updated };
  }

  function bulkModerate(ids = [], status, actor = 'admin') {
    const cleanStatus = String(status || '').toUpperCase();
    if (!ALLOWED_STATUSES.has(cleanStatus)) {
      return { ok: false, error: 'Status moderasi tidak valid.' };
    }
    let updatedCount = 0;
    for (const id of ids) {
      const res = updateWordAdmin(id, {
        status: cleanStatus,
        isOffensive: cleanStatus === 'BLOCKED'
      }, actor);
      if (res.ok) updatedCount += 1;
    }
    return { ok: true, updatedCount };
  }

  function searchWords({ q = '', status = '', category = '', language = '', firstLetter = '', limit = 50, offset = 0 } = {}) {
    const clauses = [];
    const params = [];

    if (q && String(q).trim()) {
      const like = `%${String(q).trim().toLowerCase()}%`;
      clauses.push('(normalized_word LIKE ? OR LOWER(COALESCE(meaning, \'\')) LIKE ?)');
      params.push(like, like);
    }
    if (status && ALLOWED_STATUSES.has(String(status).toUpperCase())) {
      clauses.push('status = ?');
      params.push(String(status).toUpperCase());
    }
    if (language && String(language).trim()) {
      clauses.push('language = ?');
      params.push(String(language).trim().toLowerCase());
    }
    if (firstLetter && /^[a-z]$/i.test(String(firstLetter).trim())) {
      clauses.push('first_letter = ?');
      params.push(String(firstLetter).trim().toLowerCase());
    }
    if (category && String(category).trim()) {
      clauses.push('EXISTS (SELECT 1 FROM dictionary_word_categories c WHERE c.word_id = dictionary_words.id AND c.category = ?)');
      params.push(String(category).trim().toUpperCase());
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const clampedLimit = Math.max(1, Math.min(1000, Number(limit) || 50));
    const clampedOffset = Math.max(0, Number(offset) || 0);

    const totalRow = db.prepare(`SELECT COUNT(*) AS cnt FROM dictionary_words ${where}`).get(...params);
    const rows = db.prepare(`
      SELECT * FROM dictionary_words ${where}
      ORDER BY CASE status WHEN 'PENDING' THEN 0 ELSE 1 END, updated_at DESC, normalized_word ASC
      LIMIT ? OFFSET ?
    `).all(...params, clampedLimit, clampedOffset);

    return {
      total: Number(totalRow?.cnt || 0),
      items: rows.map(rowToDictionaryWord)
    };
  }

  function incrementUsage(normalizedWord) {
    const key = String(normalizedWord || '').trim().toLowerCase();
    if (!key) return;
    stmts.incUsage.run(new Date().toISOString(), key);
  }

  function getConfig(key, fallback = null) {
    const row = stmts.getConfig.get(key);
    return row ? safeJsonParse(row.value_json, fallback) : fallback;
  }

  function setConfig(key, value, actor = 'admin') {
    const nowIso = new Date().toISOString();
    stmts.setConfig.run(key, JSON.stringify(value), nowIso);
    writeAudit({
      action: `CONFIG_${key}`,
      actor,
      details: value
    });
    return value;
  }

  function getValidationCache(normalizedWord) {
    const key = String(normalizedWord || '').trim().toLowerCase();
    const row = stmts.getValCache.get(key);
    if (!row) return null;
    if (Number(row.expires_at) <= Date.now()) return null;
    return {
      normalizedWord: row.normalized_word,
      decision: row.decision,
      payload: safeJsonParse(row.payload_json, null),
      expiresAt: Number(row.expires_at)
    };
  }

  function setValidationCache(normalizedWord, decision, payload, ttlMs = 3600_000) {
    const key = String(normalizedWord || '').trim().toLowerCase();
    stmts.setValCache.run(
      key,
      decision,
      JSON.stringify(payload || {}),
      Date.now() + Math.max(60_000, Number(ttlMs) || 3600_000),
      new Date().toISOString()
    );
  }

  function getGrowthStats() {
    const totalRow = db.prepare('SELECT COUNT(*) AS total FROM dictionary_words').get();
    const byStatusRows = db.prepare('SELECT status, COUNT(*) AS cnt FROM dictionary_words GROUP BY status').all();
    const byLanguageRows = db.prepare('SELECT language, COUNT(*) AS cnt FROM dictionary_words GROUP BY language ORDER BY cnt DESC').all();
    const byCategoryRows = db.prepare('SELECT category, COUNT(*) AS cnt FROM dictionary_word_categories GROUP BY category ORDER BY cnt DESC').all();
    const datasets = db.prepare('SELECT * FROM dictionary_datasets ORDER BY imported_at DESC').all();
    const discoveredRow = db.prepare("SELECT COUNT(*) AS cnt FROM dictionary_words WHERE verification_method LIKE '%smart%' OR source = 'player-discovery'").get();

    const byStatus = {};
    for (const r of byStatusRows) byStatus[r.status] = Number(r.cnt);
    const byLanguage = {};
    for (const r of byLanguageRows) byLanguage[r.language] = Number(r.cnt);
    const byCategory = {};
    for (const r of byCategoryRows) byCategory[r.category] = Number(r.cnt);

    return {
      totalWords: Number(totalRow?.total || 0),
      verifiedInMemory: hotDictionary.size,
      discoveredWords: Number(discoveredRow?.cnt || 0),
      byStatus,
      byLanguage,
      byCategory,
      datasets
    };
  }

  function getAuditLogs(limit = 50) {
    const clamped = Math.max(1, Math.min(200, Number(limit) || 50));
    const rows = db.prepare('SELECT * FROM dictionary_audit_logs ORDER BY created_at DESC LIMIT ?').all(clamped);
    return rows.map((r) => ({
      ...r,
      details: safeJsonParse(r.details, null)
    }));
  }

  function evaluateAchievements(stats) {
    const unlocked = new Set(stats.achievements || []);
    if (stats.totalCorrect >= 1) unlocked.add('first_word');
    if (stats.highestStreak >= 5) unlocked.add('on_fire');
    if (stats.highestStreak >= 10) unlocked.add('word_master');
    if (stats.highestStreak >= 20) unlocked.add('legendary_streak');
    if (stats.newWordsFound >= 10) unlocked.add('word_explorer');
    if (stats.approvedContributions >= 100) unlocked.add('dictionary_builder');
    if (Object.keys(stats.languages || {}).length >= 3) unlocked.add('polyglot');
    const geoCount =
      Number(stats.categories?.GEOGRAPHY || 0) +
      Number(stats.categories?.CITY || 0) +
      Number(stats.categories?.PROVINCE || 0) +
      Number(stats.categories?.COUNTRY || 0);
    if (geoCount >= 15) unlocked.add('geography_master');
    if (Number(stats.categories?.ANIMAL || 0) >= 15) unlocked.add('animal_expert');
    return Array.from(unlocked);
  }

  function getPlayerStats(playerKey) {
    const key = String(playerKey || '').trim().toLowerCase().slice(0, 64);
    if (!key) return null;
    const row = db.prepare('SELECT * FROM player_stats WHERE player_key = ?').get(key);
    if (!row) {
      return {
        playerKey: key,
        displayName: key,
        totalCorrect: 0,
        totalWrong: 0,
        accuracy: 0,
        highestStreak: 0,
        totalStreakBonus: 0,
        newWordsFound: 0,
        approvedContributions: 0,
        totalPoints: 0,
        personalBest: 0,
        gamesWon: 0,
        gamesPlayed: 0,
        categories: {},
        languages: {},
        topCategory: null,
        achievements: [],
        achievementCatalog: ACHIEVEMENT_DEFS
      };
    }
    const categories = safeJsonParse(row.categories_json, {});
    const languages = safeJsonParse(row.languages_json, {});
    const achievements = safeJsonParse(row.achievements_json, []);
    const totalAttempts = Number(row.total_correct) + Number(row.total_wrong);
    const topCategory = Object.entries(categories).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    return {
      playerKey: row.player_key,
      displayName: row.display_name,
      totalCorrect: Number(row.total_correct),
      totalWrong: Number(row.total_wrong),
      accuracy: totalAttempts > 0 ? Math.round((Number(row.total_correct) / totalAttempts) * 100) : 0,
      highestStreak: Number(row.highest_streak),
      totalStreakBonus: Number(row.total_streak_bonus),
      newWordsFound: Number(row.new_words_found),
      approvedContributions: Number(row.approved_contributions),
      totalPoints: Number(row.total_points),
      personalBest: Number(row.personal_best),
      gamesWon: Number(row.games_won),
      gamesPlayed: Number(row.games_played),
      categories,
      languages,
      topCategory,
      achievements,
      achievementCatalog: ACHIEVEMENT_DEFS
    };
  }

  function recordMatchStats(playerKey, displayName, summary = {}) {
    const key = String(playerKey || displayName || '').trim().toLowerCase().slice(0, 64);
    if (!key) return null;
    const current = getPlayerStats(key);
    const mergedCats = { ...current.categories };
    for (const [cat, cnt] of Object.entries(summary.categoriesUsed || {})) {
      mergedCats[cat] = Number(mergedCats[cat] || 0) + Number(cnt || 0);
    }
    const mergedLangs = { ...current.languages };
    for (const [lang, cnt] of Object.entries(summary.languagesUsed || {})) {
      mergedLangs[lang] = Number(mergedLangs[lang] || 0) + Number(cnt || 0);
    }

    const nextStats = {
      displayName: String(displayName || current.displayName || key).slice(0, 32),
      totalCorrect: current.totalCorrect + Math.max(0, Number(summary.totalCorrectAnswers || 0)),
      totalWrong: current.totalWrong + Math.max(0, Number(summary.totalWrongAnswers || 0)),
      highestStreak: Math.max(current.highestStreak, Number(summary.highestStreak || 0)),
      totalStreakBonus: current.totalStreakBonus + Math.max(0, Number(summary.totalStreakBonus || 0)),
      newWordsFound: current.newWordsFound + Math.max(0, Number(summary.newWordsFound || 0)),
      approvedContributions: current.approvedContributions + Math.max(0, Number(summary.newWordsFound || 0)),
      totalPoints: current.totalPoints + Math.max(0, Number(summary.score || 0)),
      personalBest: Math.max(current.personalBest, Number(summary.score || 0)),
      gamesWon: current.gamesWon + (summary.won ? 1 : 0),
      gamesPlayed: current.gamesPlayed + 1,
      categories: mergedCats,
      languages: mergedLangs,
      achievements: current.achievements
    };
    nextStats.achievements = evaluateAchievements(nextStats);

    db.prepare(`
      INSERT INTO player_stats (
        player_key, display_name, total_correct, total_wrong, highest_streak,
        total_streak_bonus, new_words_found, approved_contributions, total_points,
        personal_best, games_won, games_played, categories_json, languages_json,
        achievements_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(player_key) DO UPDATE SET
        display_name = excluded.display_name,
        total_correct = excluded.total_correct,
        total_wrong = excluded.total_wrong,
        highest_streak = excluded.highest_streak,
        total_streak_bonus = excluded.total_streak_bonus,
        new_words_found = excluded.new_words_found,
        approved_contributions = excluded.approved_contributions,
        total_points = excluded.total_points,
        personal_best = excluded.personal_best,
        games_won = excluded.games_won,
        games_played = excluded.games_played,
        categories_json = excluded.categories_json,
        languages_json = excluded.languages_json,
        achievements_json = excluded.achievements_json,
        updated_at = excluded.updated_at
    `).run(
      key,
      nextStats.displayName,
      nextStats.totalCorrect,
      nextStats.totalWrong,
      nextStats.highestStreak,
      nextStats.totalStreakBonus,
      nextStats.newWordsFound,
      nextStats.approvedContributions,
      nextStats.totalPoints,
      nextStats.personalBest,
      nextStats.gamesWon,
      nextStats.gamesPlayed,
      JSON.stringify(nextStats.categories),
      JSON.stringify(nextStats.languages),
      JSON.stringify(nextStats.achievements),
      new Date().toISOString()
    );

    return getPlayerStats(key);
  }

  function getSnapshotPayload() {
    if (!snapshotCache) {
      snapshotCache = {
        version: 2,
        totalWords: hotDictionary.size,
        categories: getAvailableCategories(),
        entries: hotDictionary.exportCompactSnapshot()
      };
    }
    return snapshotCache;
  }

  function getAvailableCategories() {
    const catalog = new Map(AVAILABLE_CATEGORIES.map((c) => [c.id, { ...c, count: 0 }]));
    for (const c of getConfig('availableCategories', [])) {
      if (c && /^[A-Z][A-Z0-9_]{0,47}$/.test(c.id)) catalog.set(c.id, { id: c.id, label: String(c.label || c.id).slice(0, 80), count: 0 });
    }
    for (const row of db.prepare('SELECT category, COUNT(*) AS count FROM dictionary_word_categories GROUP BY category').all()) {
      if (!catalog.has(row.category)) catalog.set(row.category, { id: row.category, label: row.category, count: 0 });
      catalog.get(row.category).count = Number(row.count);
    }
    return [...catalog.values()];
  }

  function registerCategories(categories, actor = 'admin') {
    const catalog = new Map(getAvailableCategories().map((c) => [c.id, { id: c.id, label: c.label }]));
    for (const c of categories || []) {
      if (!c || !/^[A-Z][A-Z0-9_]{0,47}$/.test(c.id)) throw new Error('ID kategori tidak valid.');
      if (!catalog.has(c.id) || (c.label && c.label !== c.id)) catalog.set(c.id, { id: c.id, label: String(c.label || c.id).trim().slice(0, 80) });
    }
    setConfig('availableCategories', [...catalog.values()], actor);
    snapshotCache = null;
  }

  function exportWords() {
    return db.prepare('SELECT * FROM dictionary_words ORDER BY normalized_word ASC').all().map(rowToDictionaryWord);
  }

  function close() {
    db.close();
  }

  if (autoBootstrap) {
    bootstrapIfEmpty();
  } else {
    rebuildHotDictionary();
  }

  return {
    db,
    get dictionary() {
      return hotDictionary;
    },
    bootstrapIfEmpty,
    bootstrapDatasets,
    batchImportEntries,
    getWord,
    getWordById,
    registerDiscoveredWordAtomic,
    addWordAdmin,
    updateWordAdmin,
    bulkModerate,
    searchWords,
    incrementUsage,
    getConfig,
    setConfig,
    getValidationCache,
    setValidationCache,
    getGrowthStats,
    getAuditLogs,
    getPlayerStats,
    recordMatchStats,
    getSnapshotPayload,
    getAvailableCategories,
    registerCategories,
    exportWords,
    rebuildHotDictionary,
    close
  };
}
