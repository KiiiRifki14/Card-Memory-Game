# Handoff Teknis Fase 1 & Skema Kamus Sambung Kata (Untuk Architect Agent)

> **Catatan Keamanan:** Dokumen ini **tidak** memuat kredensial, API key, atau connection string produksi. Berisi skema tabel PostgreSQL aktual, ringkasan struktur file `durableDictionary.js` dan `wordMemoryCache.js`, serta antarmuka kunci agar perancangan Fase 1 & Fase 2 akurat 100% terhadap kode.

---

## 1. Skema Tabel PostgreSQL (`public.*`, semua RLS enabled)

Didefinisikan di `server/games/sambung-kata/durableDictionary.js`:

```sql
CREATE TABLE IF NOT EXISTS public.sambung_kata_words (
  id text NOT NULL UNIQUE,
  word text NOT NULL,
  normalized_word text PRIMARY KEY,
  first_letter text NOT NULL,
  last_letter text NOT NULL,
  length integer NOT NULL,
  categories jsonb NOT NULL DEFAULT '["STANDARD_ID"]'::jsonb,
  language text NOT NULL DEFAULT 'id',
  region text,
  meaning text,
  aliases jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_slang boolean NOT NULL DEFAULT false,
  is_proper_noun boolean NOT NULL DEFAULT false,
  is_offensive boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'VERIFIED',
  confidence_score double precision,
  source text NOT NULL,
  verification_method text,
  submitted_by text,
  usage_count integer NOT NULL DEFAULT 0,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  verified_at text
);

-- Index baru (Fase 1) untuk delta boot cepat:
CREATE INDEX IF NOT EXISTS idx_sambung_kata_words_updated_at
  ON public.sambung_kata_words (updated_at);

CREATE TABLE IF NOT EXISTS public.sambung_kata_categories (
  id text PRIMARY KEY,
  label text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.sambung_kata_datasets (
  dataset_id text PRIMARY KEY,
  name text NOT NULL,
  source text NOT NULL,
  license text NOT NULL,
  version text NOT NULL,
  entry_count integer NOT NULL DEFAULT 0,
  imported_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.sambung_kata_config (
  key text PRIMARY KEY,
  value_json jsonb NOT NULL,
  updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.sambung_kata_player_stats (
  player_key text PRIMARY KEY,
  display_name text NOT NULL,
  total_correct integer NOT NULL DEFAULT 0,
  total_wrong integer NOT NULL DEFAULT 0,
  highest_streak integer NOT NULL DEFAULT 0,
  total_streak_bonus integer NOT NULL DEFAULT 0,
  new_words_found integer NOT NULL DEFAULT 0,
  approved_contributions integer NOT NULL DEFAULT 0,
  total_points integer NOT NULL DEFAULT 0,
  personal_best integer NOT NULL DEFAULT 0,
  games_won integer NOT NULL DEFAULT 0,
  games_played integer NOT NULL DEFAULT 0,
  categories_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  languages_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  achievements_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS public.sambung_kata_audit_logs (
  id text PRIMARY KEY,
  word_id text,
  normalized_word text,
  action text NOT NULL,
  actor text NOT NULL,
  prev_status text,
  next_status text,
  details text,
  created_at text NOT NULL
);

-- Tabel legacy compatibility (masih di-double-write saat ini, target dihapus di Fase 2):
CREATE TABLE IF NOT EXISTS public.sambung_kata_overlay (
  scope text NOT NULL,
  record_key text NOT NULL,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, record_key)
);
```

---

## 2. Kontrak File Inti Saat Ini

### A. `server/games/sambung-kata/durableDictionary.js`
- **Pool:** `pg.Pool` (`max: 2`, TLS CA `server/certs/supabase-prod-ca-2021.crt`, `connectionTimeoutMillis: 10_000`, `idleTimeoutMillis: 30_000`, `statement_timeout: 15_000`, `query_timeout: 20_000`).
- **Jalur Bootstrap (`loadPagedCatalogue`, dipakai saat `memoryWords: true`):**
  1. **Jalur Baru Fase 1 (`snapshotPath`):** Jika file snapshot `.json.gz` lokal tersedia, dekompresi dan muat semua kata ke `wordCache` (yield tiap 500 baris), lalu hanya query delta `WHERE updated_at >= $1` dari Supabase (1–5 query, < 100 KB egress).
  2. **Kill-switch (`disableFullBootstrap` / `SAMBUNG_KATA_DISABLE_FULL_BOOTSTRAP=true`):** Jika tidak ada snapshot lokal, tolak full scan 502 halaman dengan kode `DICTIONARY_BOOTSTRAP_DISABLED` agar egress Supabase = 0 byte.
  3. **Fallback Paged:** Jika full bootstrap diizinkan, scan keyset `LIMIT pageSize` (default 250) + yield, audit `LIMIT 200`, overlay hanya record missing/newer. (Upload `baselinePath` JSONB dimatikan secara default di `server.js` agar tidak membakar kuota 5 GB Render.)
- **Jalur Write (`writeRecords` & `overrides`):**
  - `incrementUsage(word)`: jika `pauseUsageWrites` / `SAMBUNG_KATA_PAUSE_USAGE_WRITES=true`, hanya update di memori lokal tanpa menulis ke Supabase (`dirtyUsage` tidak diisi).
  - Semua mutasi admin (`addWordAdmin`, `updateWordAdmin`, `bulkModerate`, `batchImportEntries`, `registerDiscoveredWordAtomic`, `setConfig`, `registerCategories`) berjalan di workspace SQLite `:memory:` terlebih dahulu, meng-update `wordCache`, lalu `enqueue()` + `durableFlush()` sebelum HTTP mengembalikan `200/201`.
  - `durableStatus()` / `durableRecover()`: mengembalikan status writable + errorClass dan memutar ulang `outstanding` Map secara idempoten (UPSERT per 250 baris).

### B. `server/games/sambung-kata/wordMemoryCache.js`
- Menyimpan:
  - `words` Map (`normalizedWord -> entry`) & `ids` Map (`id -> entry`) — objek penuh 23 field (target diganti indeks biner di Fase 2).
  - `dictionary` (`createDictionaryFromEntries([])` dari `public/games/sambung-kata/dictionary.js`) — indeks gameplay (`entriesByWord`, `wordSet`, `words`, `byPrefix1`, `byPrefix2`, `starterWords`).
  - `byStatus`, `byLanguage`, `byCategory`, `discoveredWords` untuk `getGrowthStats()` & `getAvailableCategories()`.
  - **Snapshot terkompresi (Fase 1):** `getCompressedSnapshot()` membangun dan men-cache `{ jsonBuffer, gzipBuffer, etag }` (SHA-256) secara lazy dan membatalkannya saat ada mutasi kata/konfigurasi — menghindari `JSON.stringify` berulang dan memotong ukuran kirim dari ~15 MB menjadi ~1–2 MB + mendukung `304 Not Modified`.

### C. Ketergantungan Aturan Gameplay (`public/games/sambung-kata/dictionary.js`)
- `matchesModeConfig(entry, config)` memeriksa:
  - `entry.status === 'VERIFIED' && !entry.isOffensive`
  - `allowMultiWord` (`normalizedWord.includes(' ')`), `allowHyphen` (`normalizedWord.includes('-')`)
  - `gameMode`: `'klasik'` (`STANDARD_ID && !isSlang`), `'santai'` (subset `SANTAI_CATEGORIES || isSlang`), `'kategori'` (irisan `allowedCategories`), `'bebas'`/`'custom'` (`allowSlang`, `allowRegional` mengecek `REGIONAL || language !== 'id'`, `allowGeography`, `allowProperNoun`, `allowedCategories`).
- Prefix lookup (`byPrefix1`, `byPrefix2`) memakai `alphaOnly = normalizedWord.replace(/[^a-z]/g, '')`.

### D. File Sumber Lengkap di Repositori (Siap Dibaca Agent)
- `server/games/sambung-kata/durableDictionary.js`
- `server/games/sambung-kata/wordMemoryCache.js`
- `server/games/sambung-kata/dictionaryLifecycle.js`
- `server/games/sambung-kata/routes.js`
- `server/games/sambung-kata/dictionaryDb.js`
- `public/games/sambung-kata/dictionary.js`
- `server.js`
