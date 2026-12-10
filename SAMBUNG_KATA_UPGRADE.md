# Dokumentasi Teknis: Upgrade Sambung Kata — Meja Main

## 1. Ringkasan Arsitektur

Upgrade Sambung Kata memperluas kamus, validasi, bot AI, mode lobi, statistik/achievement, dan moderasi admin dengan tetap menjaga kompatibilitas penuh seluruh fitur existing:
- **Database Kamus (`node:sqlite`)**: `server/games/sambung-kata/dictionaryDb.js` mengelola basis data SQLite WAL (`data/sambung-kata-dictionary.sqlite`) dengan migrasi berversi (`schema_migrations`), indeks huruf awal/akhir/panjang/status/kategori/bahasa, cache validasi, audit log, konfigurasi dinamis, serta statistik & prestasi pemain.
- **Hot In-Memory Index (`public/games/sambung-kata/dictionary.js`)**: Menyinkronkan seluruh entri berstatus `VERIFIED` secara otomatis untuk pencarian awalan berkecepatan konstan (`byPrefix1`, `byPrefix2`) serta pengiriman snapshot terkompresi ke browser (`/api/sambung-kata/dictionary/snapshot`) dengan fallback otomatis ke `/games/sambung-kata/words.txt`.
- **Normalisasi & Anti-Poisoning (`public/games/sambung-kata/normalizer.js`)**: Menormalisasi NFC Unicode, membedakan `displayWord` dari `normalizedWord`, mengontrol kata majemuk/tanda hubung lewat aturan lobi, serta memblokir karakter kontrol/BiDi/XSS/SQL, gibberish, spam karakter berulang, dan pola prompt-injection.
- **Smart Word Validation (`server/games/sambung-kata/wordValidator.js`)**: Validasi bertingkat:
  1. Validasi aturan permainan & normalisasi (`engine.js` / `normalizer.js`).
  2. Pencarian kamus lokal SQLite (`VERIFIED` -> terima sesuai filter mode, `BLOCKED` / `REJECTED` -> tolak).
  3. Verifikasi eksternal bertahap dengan in-flight deduplication, per-player rate limit, cache TTL, dan circuit breaker (3 kegagalan -> buka 60 detik):
     - Referensi eksternal Wiktionary Indonesia (`id.wiktionary.org`) & Wikipedia Indonesia (`id.wikipedia.org`).
     - AI semantic validation opsional (`GEMINI_API_KEY` atau `OPENAI_API_KEY`) dengan isolasi `<UNTRUSTED_WORD>` serta validasi schema JSON ketat.
  - Kebijakan penyimpanan: bukti kuat -> `VERIFIED` (atomik penemu pertama via transaksi `BEGIN IMMEDIATE`), ragu-ragu -> `PENDING` (admin review), palsu/typo -> `REJECTED`, berbahaya -> `BLOCKED`, gangguan layanan eksternal -> status sementara `VALIDATION_UNAVAILABLE` tanpa memutus streak.
- **Streak & Scoring (`public/games/sambung-kata/engine.js`, `backend-rust/src/games/sambung_kata.rs`)**:
  - Mempertahankan formula dasar (`basePoints = 10`, `lengthBonus`, `speedBonus` Kilat `<4 detik`).
  - Menambahkan bonus streak berjenjang:
    - `1–2`: `+0` (`Normal`)
    - `3–4`: `+5` (`Nice Streak`)
    - `5–9`: `+10` (`On Fire`)
    - `10–14`: `+20` (`Unstoppable`)
    - `15–19`: `+30` (`Legendary`)
    - `20+`: `+50` (`Godlike`, max bonus cap 50 poin default)
  - Rumus: `totalEarnedPoints = basePoints + lengthBonus + speedBonus + streakBonus + eligibleContributionBonus`.
  - Streak bertahan antar giliran dan reconnect; reset hanya saat timeout/menyerah sesuai kebijakan konfigurasi.

## 2. Dataset & Lisensi

| Dataset ID | Sumber | Lisensi | Cakupan |
|---|---|---|---|
| `wordnet_bahasa_v1` | `public/games/sambung-kata/words.txt` (Wordnet Bahasa `wn-msa`) | MIT License (`WORDNET-LICENSE.txt`) | 18.279 kata standar & umum Bahasa Indonesia |
| `slang_daily_id_v1` | `data/sambung-kata/seeds/slang_daily.json` | CC0-1.0 / Public Cultural Vocabulary | Bahasa gaul, slang, percakapan harian, digital & gaming |
| `regional_indonesia_v1` | `data/sambung-kata/seeds/regional_id.json` | CC0-1.0 / Cultural Heritage Lexicon | Jawa, Sunda, Betawi, Cirebon, Dermayon, Madura, Bali, Minangkabau, Batak, Bugis, Banjar, Aceh, Sasak |
| `fauna_flora_v1` | `data/sambung-kata/seeds/fauna_flora.json` | CC0-1.0 / Common Taxonomy | Hewan, ikan, burung, serangga, reptil, tumbuhan, bunga, buah, sayur, jamur |
| `geography_id_world_v1` | `data/sambung-kata/seeds/geography.json` | CC0-1.0 / Geographic Lexicon | Negara, benua, provinsi Indonesia, kota/kabupaten, pulau, gunung, sungai, danau |
| `culture_science_food_v1` | `data/sambung-kata/seeds/culture_science_food.json` | CC0-1.0 / Thematic Lexicon | Kuliner, teknologi, olahraga, profesi, musik, kendaraan, warna, budaya, sains, astronomi, anatomi, mitologi |

Script batch import ulang:
```bash
node scripts/import-sambung-kata-dict.mjs
```

## 3. Environment Variables

| Variabel | Wajib | Default / Keterangan |
|---|---|---|
| `SAMBUNG_KATA_DB_PATH` | Opsional | Default `data/sambung-kata-dictionary.sqlite` |
| `SAMBUNG_KATA_EXTERNAL_REF` | Opsional | Default aktif (`!= 'false'`), query Wiktionary/Wikipedia ID |
| `GEMINI_API_KEY` | Opsional | API key server untuk validasi semantik Gemini opsional |
| `SAMBUNG_KATA_GEMINI_MODEL` | Opsional | Default `gemini-2.5-flash` |
| `OPENAI_API_KEY` | Opsional | API key server alternatif OpenAI |
| `SAMBUNG_KATA_OPENAI_MODEL` | Opsional | Default `gpt-4o-mini` |
| `FEEDBACK_ADMIN_KEY` | Disarankan (Prod) | Kunci admin (`x-admin-key`) untuk endpoint Admin Kamus (`/api/sambung-kata/admin/*`) |
