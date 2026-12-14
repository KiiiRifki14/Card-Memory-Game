# Brief Permasalahan Sistem & Arsitektur — Meja Main (14 Desember 2026)

> **Tujuan Dokumen:** Menjelaskan secara menyeluruh kondisi infrastruktur, arsitektur, database, bukti insiden produksi, perbaikan taktis yang sudah dibuat lokal, serta masalah struktural yang **masih tersisa** agar AI Agent / Systems Architect lain dapat merancang solusi sistem jangka panjang yang stabil, hemat RAM/CPU, hemat egress, dan siap skala untuk **121.100+ kata** (dan terus bertambah).
>
> **Repositori:** `https://github.com/KiiiRifki14/Card-Memory-Game`  
> **Domain Produksi:** `https://mejamain.web.id` (+ 2 domain alias)  
> **Commit Live di Produksi saat Insiden:** `5c1312a85c4726a30b1138970c96231c90c74dd9` (`main`)  
> **Branch Patch Lokal (Belum Deploy):** `codex/incident-backend-2026-12-14`

---

## 1. Gambaran Produk & Cakupan Fitur

**Meja Main** adalah platform web multi-permainan meja & adu otak berbahasa Indonesia berbasis **HTML5 Canvas 2D + Vanilla ES Modules** (SPA tanpa framework/bundler, tanpa login wajib).

### Daftar Permainan & Modul
1. **Meja Memori** (`meja-memori`) — Memory card matching (4–200 kartu, 12 skill taktis). Mode: Solo, Lokal, Online.
2. **UNO Klasik / No Mercy / Kustom** (`uno-klasik`) — 2–6 pemain + Bot AI. Mode: Solo, Lokal, Online.
3. **Catur Kayu** (`catur`) — FIDE lengkap + Bot AI (Web Worker di browser & server-side) + Post-Game Analyzer. Mode: Solo, Lokal, Online.
4. **Ludo Kayu** (`ludo-kayu`) — 2–4 pemain + Bot AI. Mode: Solo, Lokal, Online.
5. **Ular Tangga Klasik** (`ular-tangga`) — 2–6 pemain, 7 preset peta + Bot AI. Mode: Solo, Lokal, Online.
6. **Urut Kilat** (`urut-kilat`) — Adu ingatan pola & nada. Mode: Solo, Lokal, Online.
7. **Sambung Kata** (`sambung-kata`) — Adu cepat menyambung kata Bahasa Indonesia (awalan 1/2 huruf/smart, 40+ kategori, timer akselerasi, Bot AI sampai level Master, Solo/Lokal, Online 2–6 pemain, Smart Word Validation eksternal, profil statistik pemain, dan Panel Admin Kamus dengan pencarian, moderasi, impor CSV bulk, dan ekspor CSV/XLSX). **Saat ini memiliki ~121.100 kata di Supabase dan terus bertambah.**
8. **Meja Properti** (`meja-properti`) — Permainan papan properti (dikembangkan di backend Rust `backend-rust/src/games/property/`, belum ada di Node.js).
9. **Fitur Lintas-Game:**
   - **Mini Turnamen** (pendaftaran Email OTP, bracket/poin otomatis, room turnamen, dispute, klaim hadiah terenkripsi AES-256-GCM).
   - **Fitur Sosial In-Room:** Live Chat, Emote, WebRTC Voice Chat (signaling via server, audio P2P via STUN/TURN).
   - **Feedback & Pelaporan Masalah** + Panel Admin Feedback.
   - **Server Browser** (daftar room publik aktif lintas game).

---

## 2. Inventaris Lengkap Infrastruktur, Server, Database & Layanan

### 2.1 Compute / Hosting (Produksi Saat Ini)
- **Provider:** **Render** — Web Service (`render.yaml`, tipe `web`, `runtime: docker`).
- **Paket:** **Render Free Plan**
  - **RAM:** batas keras **512 MiB**
  - **CPU:** shared **~0.1 vCPU** (`WEB_CONCURRENCY=1`)
  - **Filesystem:** **Ephemeral** (hilang setiap restart, crash, sleep, atau redeploy)
  - **Idle Behavior:** Auto **spin-down / sleep setelah ~15 menit tidak ada traffic**, sehingga sering mengalami **cold start** berulang kali setiap hari
  - **Outbound Bandwidth:** kuota 100 GB/bulan (terpakai saat insiden: ~3,57 GB/bulan)
  - **Port:** `PORT=10000` (di-inject oleh Render), bind `0.0.0.0`
  - **Health Check:** Render Health Check Path = `GET /api/health` + Docker `HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3`

### 2.2 Runtime Container Produksi Aktif (Node.js)
- **Dockerfile:** `Dockerfile` (`node:22-alpine`, non-root user `node`, `CMD ["node", "server.js"]`).
- **Context Image:** ~127,58 MB saat build Docker (termasuk `public/`, `data/`, `server/`, `server.js`).
- **Dependensi (`package.json`):**
  - `engines`: `node >=20.0.0` (`"type": "module"`)
  - `pg`: `^8.16.3` (klien PostgreSQL ke Supabase)
  - `exceljs`: `4.4.0` (ekspor kamus `.xlsx` di admin)
  - Built-in Node.js `node:sqlite` (`DatabaseSync` — memunculkan warning `ExperimentalWarning: SQLite is an experimental feature`, non-fatal).
- **Arsitektur Proses Node.js (`server.js`):**
  - **MONOLIT SINGLE-PROCESS / SINGLE-THREADED EVENT LOOP**: 1 proses Node.js menangani sekaligus:
    1. Static file server (`public/`, **tanpa gzip/brotli compression** di Node.js) + dynamic OG meta tag SSR pada `index.html`.
    2. HTTP REST + **Server-Sent Events (SSE)** (maks. 500 koneksi global, 10/IP) untuk seluruh 7 game online.
    3. Seluruh state room in-memory untuk 7 game (`RoomManager`, `UnoRoomManager`, `CaturRoomManager`, `LudoRoomManager`, `UlarTanggaRoomManager`, `SequenceRoomManager`, `SambungKataRoomManager`).
    4. Timer global (`tournamentTickTimer` tiap 2 detik, `cleanupInterval` tiap 15 menit, `runtimeMonitor` tiap 10 detik, `dictionaryRecovery` tiap 60 detik, plus turn/bot timer per room).
    5. Kamus Sambung Kata in-memory (**121.100+ kata**) + koneksi PostgreSQL Supabase + Smart Word Validation + Admin CSV/XLSX import/export.

### 2.3 Dual-Backend di Repositori (Penting untuk Konteks Solusi)
Di repositori sebenarnya ada **dua backend**:
1. **Backend Node.js (`server.js` + `server/`) — AKTIF LIVE DI RENDER:**
   - Memakai HTTP POST + SSE.
   - Satu-satunya backend yang terhubung ke **Supabase PostgreSQL** untuk kamus dinamis 121K Sambung Kata, Smart Word Validation, dan Admin Kamus.
   - Tidak punya gzip/brotli compression.
2. **Backend Rust (`backend-rust/`, Axum 0.8 + Tokio + DashMap + `Dockerfile.rust` + GitHub Actions GHCR):**
   - Mendukung WebSocket multiplexed `/ws`, `CompressionLayer` (gzip/br), multi-threaded Tokio, footprint RAM sangat kecil, dan sudah mendukung **Meja Properti**.
   - **Keterbatasan saat ini:** `backend-rust/src/games/sambung_kata.rs` masih memuat kamus statis yang di-compile ke binary (`include_str!` dari `words.txt` 175 KB & `dictionary-snapshot.json` 390 KB) dan **belum** punya integrasi Supabase / kamus dinamis 121K / Admin Kamus / Smart Validation.
   - Frontend (`public/js/core/app.js`) sudah mendukung auto-detect backend lewat `GET /api/health` (`ws: true` → WebSocket Rust, jika tidak → HTTP+SSE Node.js).

### 2.4 Database & Penyimpanan Data

#### A. Supabase PostgreSQL — **Free Plan** (Durable Store untuk Sambung Kata)
- **Kuota Free Plan:** Egress **5 GB/bulan**, Database size 500 MB.
- **Koneksi:** Via `SAMBUNG_KATA_DATABASE_URL` (Supavisor Session/Transaction Pooler), TLS diverifikasi dengan CA cert `server/certs/supabase-prod-ca-2021.crt`, `pg.Pool` max 2 koneksi.
- **Tabel-tabel (`public.*`, semua RLS enabled):**
  1. `public.sambung_kata_words` — **~121.100 baris** (`Page 1 of 1.212` × 100 rows; PK `normalized_word`, UNIQUE `id`, 23 kolom termasuk `categories jsonb`, `aliases jsonb`, `meaning text`, `status`, `usage_count`, `created_at`, `updated_at`, `verified_at`, dll.).
  2. `public.sambung_kata_categories` — katalog 40+ kategori (`id`, `label`).
  3. `public.sambung_kata_datasets` — metadata impor dataset.
  4. `public.sambung_kata_config` — konfigurasi JSONB (streak config, available categories).
  5. `public.sambung_kata_player_stats` — statistik & achievement per pemain.
  6. `public.sambung_kata_audit_logs` — seluruh histori log audit moderasi/impor (terus tumbuh).
  7. `public.sambung_kata_overlay` — tabel jurnal kompatibilitas legacy (`scope`, `record_key`, `payload jsonb`, `updated_at`) yang **masih di-double-write** pada setiap mutasi (`durableDictionary.js:writeRecords`).

#### B. SQLite Bundled di Repositori / Image Docker
- **Lokasi:** `data/sambung-kata-dictionary.sqlite` (**9,38 MB**).
- **Isi saat ini:** Hanya **19.635 kata** (~16% dari total 121.100 kata di Supabase — tertinggal ~101.500 kata!).
- **Peran di Node.js saat `SAMBUNG_KATA_DATABASE_URL` aktif:**
  - Di runtime, server membuka workspace SQLite kosong di `:memory:` (`autoBootstrap: false`) untuk mirror/mutasi.
  - Di patch lokal terbaru, file `data/sambung-kata-dictionary.sqlite` dibaca readonly per halaman sebagai baseline pembanding cold-start.

#### C. Penyimpanan Ephemeral Lokal (BELUM Durable!)
- `data/tournaments.json` — penyimpanan Mini Turnamen (hilang saat container rebuild/restart!).
- `data/feedback.jsonl` — penyimpanan feedback pengguna (hilang saat container rebuild/restart!).
- Semua room game aktif & antrean `pendingMatchStats` — in-memory only.

#### D. Aset Statis Kamus di `public/`
- `public/games/sambung-kata/words.txt` (175 KB)
- `public/games/sambung-kata/dictionary-snapshot.json` (390 KB)

### 2.5 Layanan Eksternal & Environment Variables
- **Email Transaksional (OTP Turnamen):** Resend API (`RESEND_API_KEY`) atau Brevo API (`BREVO_API_KEY`) atau Console (`EMAIL_PROVIDER`, `EMAIL_FROM`, `PUBLIC_BASE_URL`).
- **WebRTC Voice Chat:** Google STUN + opsional TURN (`TURN_URLS`, `TURN_SHARED_SECRET`).
- **Smart Word Validation (Sambung Kata — untuk kata baru belum ada di kamus):**
  - Wiktionary Indonesia (`id.wiktionary.org/w/api.php`)
  - Wikipedia Indonesia (`id.wikipedia.org/w/api.php`)
  - Opsional LLM: Gemini API (`GEMINI_API_KEY`, `SAMBUNG_KATA_GEMINI_MODEL`) atau OpenAI API (`OPENAI_API_KEY`, `SAMBUNG_KATA_OPENAI_MODEL`), toggle `SAMBUNG_KATA_EXTERNAL_REF`.
- **Auth & Keamanan:** `FEEDBACK_ADMIN_KEY`, `TOURNAMENT_ADMIN_KEY`, `PAYOUT_ENCRYPTION_KEY`, `FEEDBACK_STORE_PATH`, `TOURNAMENT_STORE_PATH`, `SAMBUNG_KATA_DATABASE_URL`, `NODE_ENV`, `PORT`.
- **Frontend External:** Google AdSense, Google Fonts (`Baloo 2`, `Nunito`).

---

## 3. Kronologi & Bukti Nyata Insiden Produksi (12–14 Desember 2026)

Pada commit `5c1312a` yang masih live di Render, terjadi **crash-loop beruntun** yang melumpuhkan **seluruh situs `mejamain.web.id` (semua 7 game, bukan hanya Sambung Kata)**:

### 3.1 Bukti Log Render Produksi
```text
08:22:09Z Meja Main berjalan di http://localhost:10000
08:22:20Z Server resource pressure: { maxDelayMs: 1094, rssMiB: 134, uptimeSeconds: 14 }
08:22:30Z Server resource pressure: { maxDelayMs: 1509, rssMiB: 174, uptimeSeconds: 24 }
08:22:40Z Server resource pressure: { maxDelayMs: 2206, rssMiB: 214, uptimeSeconds: 34 }
[60 detik hening total — event loop beku!]
08:23:40Z ==> Instance srv-dc82nuu8bjmc73d9gt6g-2xdj2 restarted
```
Pada salah satu siklus yang sempat lolos sedikit lebih lama sebelum dibunuh:
```text
08:10:38Z Server resource pressure: { maxDelayMs: 1205, rssMiB: 212, uptimeSeconds: 24 }
08:11:47Z Server resource pressure: { maxDelayMs: 59727, rssMiB: 313, uptimeSeconds: 93 }
```
- **Event loop membeku hampir 60 detik penuh (`maxDelayMs: 59727 ms`)** dan RSS langsung meroket ke **262–313 MiB** hanya dalam 34–93 detik sejak boot (tanpa ada pemain sama sekali!).
- **Render Event Timeline:** `Instance failed` berulang setiap **1–2 menit** (`12:58 PM`, `1:02 PM`, `1:12 PM`, `1:13 PM`, `1:15 PM`, ..., `2:25 PM`, `2:27 PM`, `2:28 PM`, `2:30 PM`).

### 3.2 Bukti Dampak ke Pengguna & Billing
1. **Semua 7 Game Error & Lag Total:**
   - Pengunjung mendapat **`HTTP ERROR 503`** di `https://mejamain.web.id` dan **`HTTP 502`** di panel admin.
   - Semua game online (UNO, Catur, Ludo, Meja Memori, Ular Tangga, Urut Kilat, Sambung Kata) ikut lag, putus koneksi, dan mati bersamaan karena berbagi 1 proses Node.js.
2. **Egress Supabase Meledak ke 20,60 GB (Kuota Gratis = 5 GB, Overage = 15,60 GB):**
   - 12 Des: ~4 GB | 13 Des: ~9,6 GB | 14 Des: ~5 GB → Total **20,60 GB** dalam 3 hari!
   - Penyebab langsung: crash-loop restart tiap ~90 detik → tiap restart server langsung men-download ulang **seluruh 121.100 kata + overlay + seluruh audit logs** dari Supabase → beku → dibunuh Render → ulang terus 24 jam.
3. **Panel Admin Kamus Sambung Kata Kena `HTTP 429` & `HTTP 502`:**
   - Di `5c1312a`, endpoint admin berbagi bucket rate limiter publik (`http:${ip}` 300/menit & `api:${ip}` 240/menit), sehingga traffic/retry dari IP yang sama memblokir admin.

---

## 4. Bedah Lengkap SEMUA Permasalahan Sistem (Lama & Struktural)

Berikut **daftar lengkap seluruh masalah** tanpa terkecuali — dibagi antara masalah yang sudah ditangani secara taktis di patch lokal vs **masalah arsitektur mendasar yang MASIH TERSISA** di skala 121.100+ kata:

### Masalah 1 — [SUDAH DIPATCH LOKAL, BELUM DEPLOY] Bootstrap Full-Table Blocking & Crash-Loop
- **Di live `5c1312a`:** `createDurableDictionaryDb` menarik seluruh `sambung_kata_words`, `sambung_kata_overlay`, dan seluruh `sambung_kata_audit_logs` sekaligus tanpa `LIMIT`, lalu menjalankan transaksi SQLite sinkron `BEGIN IMMEDIATE` dengan `PRAGMA table_info` + `db.prepare()` di dalam loop per baris tanpa yield.
- **Dampak:** Event loop beku ~60 detik → `/api/health` timeout → Render kill & restart tiap ~90 detik → Egress Bomb 20,60 GB + seluruh 7 game mati.
- **Patch lokal:** Sudah diubah ke keyset pagination (250 baris), `yieldTurn()`, cache prepared statement, audit `LIMIT 200`, replay overlay hanya missing/newer, `dictionaryLifecycle.js` (single-flight + backoff + stop retry untuk `quota/auth/schema/capacity/deadline`), serta streaming baseline SQLite readonly + adaptive low-hit bailout.

### Masalah 2 — [MASALAH ARSITEKTUR BESAR — BELUM TERSELESAIKAN SEPENUHNYA] Cold-Start 121.100 Kata vs Kuota Supabase Free (5 GB/bulan) & Render Free (Auto-Sleep 15 Menit)
- **Fakta terukur (benchmark lokal 121.100 kata pada patch terbaru):**
  - Estimasi transfer per cold start (tanpa baseline cocok): **~42,8 MB** (bisa lebih besar di produksi jika kolom `meaning` banyak terisi).
  - Jumlah round-trip query per cold start (`pageSize=250`): **~502 query berurutan** → di jaringan nyata Render ↔ Supabase (~100 ms/query) butuh **50–80 detik** untuk `ready` setiap bangun dari sleep!
  - **Render Free Plan sleep setiap ~15 menit idle.** Jika server bangun hanya 10× sehari: `10 × 43 MB ≈ 430 MB/hari ≈ 13 GB/bulan` — **MASIH MENJEBOL kuota Supabase Free 5 GB/bulan!**
- **Kelemahan pendekatan baseline SQLite saat ini:**
  - `data/sambung-kata-dictionary.sqlite` di Git baru berisi **19.635 kata** (~16%), sedangkan Supabase punya **121.100 kata** (~84% miss!).
  - Menaruh 121.100+ kata (~60–80 MB SQLite) ke dalam Git repo setiap kali admin impor kata tidak sustainable (membengkakkan Git & Docker build context).
  - Mekanisme pembanding `to_jsonb(w) = to_jsonb(jsonb_populate_record(...))` juga harus **mengunggah seluruh baseline JSON** dari Render ke Supabase pada setiap cold start, rentan terhadap mismatch `usage_count` (satu kali kata dipakai pemain langsung membuat record beda!) serta perbedaan collation (`en_US.UTF-8` PostgreSQL vs `BINARY` SQLite).
- **Inti Masalah Arsitektur:** *Memuat ulang seluruh 121.100+ baris katalog mentah dari PostgreSQL ke RAM setiap kali container ephemeral bangun dari sleep adalah anti-pattern untuk kombinasi Render Free + Supabase Free.*

### Masalah 3 — [MASALAH ARSITEKTUR BESAR] Blast Radius Monolit Single-Process (1 Game Rusak = 7 Game Mati)
- Semua 7 game (termasuk game ringan yang **tidak butuh database sama sekali** seperti Meja Memori, UNO, Catur, Ludo, Ular Tangga, Urut Kilat) berada dalam **1 proses Node.js yang sama** dengan beban berat Sambung Kata (121K kata in-memory, PostgreSQL sync, ExcelJS export, Bot Master search).
- Begitu Sambung Kata memicu lonjakan RAM (OOM 512 MiB) atau CPU spike di 0.1 vCPU, **seluruh platform `mejamain.web.id` langsung down (502/503)** dan seluruh pemain di 6 game lain terputus.

### Masalah 4 — [MASALAH TINGGI — BELUM DIPATCH] Bom RAM, CPU & Bandwidth pada Endpoint Runtime 121.100 Kata
1. **`GET /api/sambung-kata/dictionary/snapshot` (Kritis untuk 121K kata!):**
   - Di `public/games/sambung-kata/dictionary.js:484`, setiap pemain yang membuka Sambung Kata Solo/Lokal melakukan `fetch('/api/sambung-kata/dictionary/snapshot', { cache: 'no-cache' })`.
   - Di `server.js:183`, `sendJson()` memaksa `'Cache-Control': 'no-store'` dan **Node.js tidak punya kompresi gzip/brotli** serta **tidak punya ETag / 304 Not Modified**.
   - Di `wordMemoryCache.js:70`, `getSnapshotPayload()` menyimpan seluruh 121.100 entri di variabel `snapshot` di RAM, lalu `JSON.stringify()` membuat string raksasa **~10–25 MB** secara sinkron di main thread pada **setiap request**!
   - **Dampak:** Bisa membuat RAM melonjak tajam (+50–100 MiB mendadak), memblokir event loop saat serialisasi, menghabiskan kuota bandwidth Render, dan membuat browser HP pemain berat/lemot saat parsing 121K kata!
2. **`GET /api/sambung-kata/admin/export?format=xlsx` (Risiko OOM 512 MiB):**
   - `routes.js:115` memakai `exceljs` membangun seluruh workbook **121.100 baris** di RAM sekaligus (`createSambungKataWorkbook(dictDb.exportWords(), catalog)`). Di container 512 MiB (yang sudah terpakai ~226 MiB oleh kamus), satu klik Export Excel berisiko langsung memicu **OOM Kill** seluruh server!
3. **`GET /api/sambung-kata/admin/words` (CPU Blocking saat Admin Search):**
   - `wordMemoryCache.js:71` menyalin seluruh 121.100 objek `[...words.values()]`, mem-filter substring di JS, lalu men-sortir ulang seluruh hasil secara sinkron di event loop pada setiap pencarian admin.
4. **Duplikasi Objek Kamus di RAM (`wordMemoryCache.js` + `dictionary.js`):**
   - `wordMemoryCache` menyimpan 121.100 objek penuh (`meaning`, `aliases`, `source`, `submittedBy`, `createdAt`, `updatedAt`, `verifiedAt`, dll.) di `words` Map dan `ids` Map.
   - `createDictionaryFromEntries` (`dictionary.js:220`) memanggil `normalizeEntry()` yang **membuat salinan objek baru lagi** untuk setiap kata VERIFIED, plus `wordSet`, `words` array, `byPrefix1`, `byPrefix2`, `starterWords`.
   - Pada 121.100 kata, RSS sudah **226 MiB** hanya saat diam — padahal guard `maxRssMiB = 350` dan batas keras Render Free **512 MiB**. Jika kamus tumbuh ke 200.000+ kata, server tidak lagi muat di 512 MiB!

### Masalah 5 — [MASALAH MENENGAH-TINGGI — BELUM DIPATCH] Double-Write & Beban Tabel Legacy `sambung_kata_overlay`
- Di `durableDictionary.js:619-631`, setiap kali ada mutasi (termasuk update `usage_count` setiap selesai ronde!), server melakukan:
  1. `UPSERT` ke tabel relasional (`sambung_kata_words` / mirror), **DAN**
  2. `UPSERT` seluruh payload JSONB ke `public.sambung_kata_overlay`.
- Akibatnya storage Supabase dobel, write IOPS dobel, dan query `NOT EXISTS` overlay saat bootstrap terus melambat seiring membesarnya tabel.
- Selain itu, setiap kata yang dipakai saat bermain mengubah `usage_count` → memicu write ke Supabase dan sekaligus "mengotori" baris tersebut sehingga baseline comparison selalu menganggap baris berubah.

### Masalah 6 — [MASALAH MENENGAH — SUDAH DIPATCH LOKAL, PERLU PERHATIAN SKALA] Bot AI Master & Statistik Match
- **Bot AI Master:** Sebelumnya memblokir event loop **12.239 ms** pada fixture 100K kata. Patch lokal sudah mengubahnya ke cooperative generator + memoization (`442 ms` total, max jeda `29 ms`). Tetap perlu dicermati bila banyak room bot berjalan paralel di 0.1 vCPU.
- **Timer Statistik:** Sebelumnya melempar uncaught exception jika Supabase down. Patch lokal sudah menampung di antrean `pendingMatchStats` dengan backpressure batas 1.000.

### Masalah 7 — [MASALAH MENENGAH — BELUM DIPATCH] Data Non-Sambung Kata Ephemeral & Drift Dual-Backend (Node vs Rust)
- `data/tournaments.json` dan `data/feedback.jsonl` masih disimpan di disk lokal container Render → **hilang setiap redeploy / restart container**.
- Repositori memelihara dua backend (`server.js` Node.js vs `backend-rust/` Rust) secara paralel:
  - Rust jauh lebih hemat RAM/CPU, punya WebSocket `/ws`, punya gzip/brotli, dan punya game baru **Meja Properti**.
  - Namun produksi masih terpaksa memakai Node.js karena seluruh fitur kamus Sambung Kata 121K + Supabase + Admin Panel + Smart Validation hanya ada di Node.js.

### Masalah 8 — [MASALAH MENENGAH — SEBAGIAN DIPATCH] Rate Limiting & Proxy / Transaksi Supavisor
- **Rate limit 429:** Patch lokal sudah memisahkan kuota admin (`dictionary_admin:${ip}` 120/menit) + header `X-RateLimit-Source: mejamain` dan `X-Request-ID`. Masih in-memory per IP (pengguna satu Wi-Fi/NAT berbagi kuota, dan reset setiap restart).
- **Supavisor Compatibility:** Query bootstrap saat ini menjalankan transaksi `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` selama ~502 halaman query + startup option `statement_timeout: 15_000`. **Belum diuji terhadap Supavisor produksi** (baik mode Session port 5432 maupun Transaction port 6543).

---

## 5. Status Patch Lokal Saat Ini (Baseline Sebelum Redesign)

Pada branch lokal `codex/incident-backend-2026-12-14` (belum di-commit/deploy):
- **Sudah diperbaiki secara taktis:**
  - Paged bootstrap 250 baris + `yieldTurn()` + cache statement SQLite + audit `LIMIT 200` + overlay missing/newer.
  - Streaming baseline SQLite readonly per halaman (tidak lagi menumpuk 2 salinan penuh di RAM) + adaptive low-hit bailout (< 25% setelah 1.000 kata).
  - Lifecycle recovery single-flight (`dictionaryLifecycle.js`) + circuit stop untuk `quota/auth/schema/capacity/deadline`.
  - Cooperative Bot Master search (`botSearch.js`) + epoch cancellation.
  - Non-crashing match stats queue + backpressure (`roomManager.js`).
  - Kuota rate limit terpisah untuk admin kamus + logging diagnostik (`server.js`).
- **Hasil verifikasi lokal:**
  - `npm test`: **233 tests, 231 passed, 0 failed, 2 skipped**.
  - Benchmark 121.100 kata (`node scripts/incident-dictionary-bench.mjs 121100`): `peakRssMiB: 226 MiB`, `eventLoopMaxMs: 24 ms`, `queries: 502`, `jsonResponseBytesEstimate: 42,8 MB`.
- **Kesimpulan Jujur:** Patch lokal ini cukup untuk **menghentikan crash-loop 502/503 sementara**, tetapi **BELUM menyelesaikan** masalah struktural: egress Supabase 43 MB/cold-start di 121K kata, ketiadaan cache/kompresi pada snapshot 121K, risiko OOM pada Excel export/pertumbuhan 200K+ kata, blast radius monolit 1 proses, data turnamen/feedback ephemeral, dan fragmentasi Node.js vs Rust.

---

## 6. Kebutuhan & Batasan untuk Solusi Arsitektur Baru

Setiap solusi sistem yang diusulkan **HARUS** memenuhi syarat berikut:
1. **Budget:** Prioritaskan **100% Free Tier** (atau alternatif sangat murah jika ada komponen yang tidak masuk akal di Free Tier — jelaskan secara transparan tradeoff-nya).
2. **Isolasi Blast Radius:** Gangguan pada kamus Sambung Kata atau database eksternal **TIDAK BOLEH** membuat 6–7 game lainnya (Meja Memori, UNO, Catur, Ludo, Ular Tangga, Urut Kilat, Meja Properti) ikut lag, disconnect, atau 502/503.
3. **Skala Kamus 121.100 → 300.000+ Kata:**
   - **Cold-start egress ke database < 1 MB** (bahkan jika server sleep & bangun 20–50× sehari!).
   - **RAM server steady-state & peak aman jauh di bawah 512 MiB** (target < 150–200 MiB).
   - Validasi kata saat bermain tetap cepat (**< 50 ms**), mendukung 40+ kategori, mode 1/2 huruf/smart, Bot AI level Master, dan Solo/Lokal di browser (termasuk HP low-end) **tanpa** mengirim 20 MB JSON uncompressed setiap buka game.
   - Mutasi Admin (tambah/edit/moderasi/bulk CSV import/export) tetap **durable** (tidak hilang saat container restart) dan langsung tercermin di permainan.
4. **Penyimpanan Durable untuk Semua Data Penting:** Berikan solusi juga untuk `tournaments.json` dan `feedback.jsonl` agar tidak hilang saat redeploy/restart.
5. **Strategi Backend (Node.js vs Rust vs Split Architecture):** Rekomendasikan jalur migrasi paling realistis (apakah tetap Node.js dengan redesign penyimpanan/snapshot, pindah penuh ke Rust, atau memisahkan layanan / menggunakan Object Storage + CDN seperti Cloudflare R2 / GitHub Releases / Supabase Storage / Turso / Neon / Fly.io / Koyeb / dll.).
6. **Pragmatis & Bertahap:** Solusi harus bisa diimplementasikan secara bertahap (Fase 1 Darurat/Quick Wins → Fase 2 Redesign Data & Snapshot → Fase 3 Skalabilitas & Isolasi Jangka Panjang) tanpa mematikan game yang sedang berjalan.

---

## 7. Prompt Siap Pakai untuk AI Agent Perancang Solusi

Salin dan kirimkan prompt di bawah ini bersama file `docs/architecture-problem-brief-2026-12-14.md` kepada AI Agent pilihan Anda:

```markdown
Kamu adalah Principal Systems Architect & Backend Infrastructure Engineer yang berpengalaman membangun sistem real-time multiplayer berskala ratusan ribu record di lingkungan Free Tier / Low-Cost Cloud.

Tolong baca secara teliti seluruh dokumen konteks masalah di `docs/architecture-problem-brief-2026-12-14.md` (jangan lewatkan satu bagian pun, termasuk spesifikasi server Render Free 512MB/0.1 vCPU, Supabase Free 5GB egress, skala 121.100+ kata Sambung Kata, dual-backend Node.js vs Rust, endpoint snapshot/export, dan data ephemeral turnamen/feedback).

Tugasmu BUKAN menambal gejala kecil, melainkan merancang **arsitektur sistem terbaik jangka panjang** agar insiden crash-loop, freeze, 502/503 lintas-game, OOM, dan ledakan egress database TIDAK PERNAH terjadi lagi — bahkan jika kamus tumbuh dari 121.100 kata menjadi 300.000–500.000 kata dan server Render sering sleep/cold-start puluhan kali sehari.

Berikan analisis dan rancangan yang konkret, realistis, dan bisa langsung dieksekusi dengan struktur berikut:

1. **Evaluasi Kritis Arsitektur Saat Ini**:
   - Apa kesalahan desain paling fundamental dari arsitektur sekarang (selain bug yang sudah dipatch lokal)?
   - Hitung estimasi kasar RAM, CPU, dan Egress/bulan pada 121K kata dan 300K kata agar keputusan berbasis angka, bukan asumsi.

2. **Rekomendasi Arsitektur Target Terbaik (Bandingkan 2–3 Opsi, Lalu Pilih 1 Pemenang)**:
   - Contoh dimensi yang perlu dievaluasi:
     - **Penyimpanan & Distribusi Kamus 121K–500K Kata**: bagaimana menyimpan source-of-truth durable + bagaimana server & browser (Solo/Lokal) memuatnya dengan **egress DB mendekati 0 MB saat cold start** (mis. versioned immutable snapshot di Object Storage/CDN seperti Cloudflare R2 / static artifact + delta log kecil, atau query langsung ke DB/SQLite/FTS/Turso/SQLite-in-R2, atau pemisahan read-only gameplay index vs write/admin metadata).
     - **Struktur Memori & Query Gameplay vs Admin**: apakah 121K metadata penuh (`meaning`, `audit`, dll.) benar-benar perlu di RAM, atau cukup compact gameplay index di RAM/SQLite + admin search/export langsung query ke DB secara streaming?
     - **Isolasi Blast Radius & Pilihan Runtime**: tetap 1 service Node.js, migrasi ke backend Rust (`backend-rust/`), atau memisah layanan (mis. game real-time vs dictionary/admin service, atau CDN/Edge Worker di depan)?
     - **Penyimpanan Durable Turnamen & Feedback**: bagaimana mengamankan `tournaments.json` dan `feedback.jsonl` tanpa meledakkan kuota DB.
     - **Alternatif Platform Hosting / DB (Jika Perlu)**: apakah kombinasi Render Free + Supabase Free masih layak dengan arsitektur baru, atau ada kombinasi Free/Murah lain yang jauh lebih cocok (mis. Cloudflare Workers/R2 + Neon/Turso/Supabase, Fly.io, Koyeb, VPS murah, dll.) — bandingkan pro/kontra dan biaya bulanan pastinya.

3. **Desain Aliran Data Detail untuk Opsi Pemenang**:
   - Alur Cold Start server (target waktu, RAM, dan byte egress).
   - Alur Gameplay Sambung Kata Online (validasi kata + Bot Master + update `usage_count` tanpa memicu write storm).
   - Alur Solo/Lokal di browser (menggantikan `/api/sambung-kata/dictionary/snapshot` 121K uncompressed).
   - Alur Admin Panel (search, edit, moderasi, bulk import CSV, export CSV/XLSX tanpa OOM).

4. **Roadmap Migrasi Bertahap (Zero-Drama)**:
   - **Fase 1 (Hari 1–2 — Quick Wins di Stack Sekarang):** perubahan paling berdampak agar aman deploy segera dan egress langsung anjlok.
   - **Fase 2 (Minggu 1–2 — Redesign Penyimpanan Kamus, Snapshot & Durability):** perubahan inti agar tahan 300K+ kata dan puluhan cold start/hari.
   - **Fase 3 (Jangka Panjang — Isolasi, Konsolidasi Rust/Node, & Observability).**

5. **Risiko, Edge Cases & Checklist Pengujian Sebelum Produksi**:
   - Sertakan potensi kegagalan tersembunyi (mis. konsistensi cache saat admin edit, Supavisor pooling, browser cache invalidation, OOM saat import/export) dan cara memverifikasinya secara terukur.

Jawab dalam Bahasa Indonesia yang terstruktur, lugas, teknis, dan langsung ke solusi nyata (hindari jawaban generik).
```
