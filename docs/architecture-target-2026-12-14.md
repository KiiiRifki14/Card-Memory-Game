# Arsitektur Target & Rencana Migrasi — Meja Main (14 Desember 2026)

> **Status:** Disetujui sebagai arsitektur target jangka panjang (Opsi A — Snapshot-First + Delta Log).  
> **Konteks Masalah Lengkap:** [architecture-problem-brief-2026-12-14.md](./architecture-problem-brief-2026-12-14.md)  
> **Audit Insiden Awal:** [incident-2026-12-14.md](./incident-2026-12-14.md)

---

## 1. Koreksi Batasan Infrastruktur (Terverifikasi)

| Provider | Paket | Batas Keras | Posisi Saat Insiden | Implikasi Desain |
|---|---|---|---|---|
| **Render** | Free (Hobby) | **5 GB outbound bandwidth/bulan** (bukan 100 GB!), 512 MiB RAM, ~0,1 vCPU, ephemeral disk, sleep 15 menit, 750 jam/bulan per workspace, 2 custom domain | **3,57 GB (~71%)** — sisa ~1,43 GB sebelum suspend! | **DILARANG** mengunggah baseline JSON dari Render ke Supabase; **WAJIB** gzip + ETag pada aset statis & snapshot; pindahkan aset berat ke CDN/R2; redirect domain alias ke-3 di Cloudflare |
| **Supabase** | Free | **5 GB egress/bulan**, **500 MB ukuran database** | **20,60 GB** (overage 15,60 GB) | Database berhenti jadi media distribusi cold-start; pisah tabel `usage_count`; hentikan double-write `sambung_kata_overlay`; terapkan retensi/arsip `audit_logs` |
| **Cloudflare** | Free | Workers 100K req/hari (10 ms CPU/req), R2 10 GB storage + 10M read + 1M write + **$0 egress** (alternatif tanpa kartu: Workers Static Assets ≤25 MiB/file atau GitHub Release asset untuk build-time) | Belum dimanfaatkan untuk snapshot | Media distribusi snapshot immutable + cache edge |

---

## 2. Arsitektur Target: Opsi A (Snapshot-First + Delta Log)

```text
Browser ──> Cloudflare / CDN: aset statis + snapshot immutable (core.bin.gz / snapshot.json.gz)
   │
   └──────> Render (Node.js sekarang -> Rust di Fase 3):
               - 7/8 game rooms, SSE/WS, validasi kata instan dari snapshot + delta kecil
               - /api/health independen (0 query DB)
               - Flush usage_count terbatch + simpan Turnamen & Feedback
                 │  (delta kecil, tulis mutasi, turnamen, feedback)
                 v
            Supabase PostgreSQL (Source of Truth: < 0,5 GB egress/bulan)
                 ^
GitHub Actions ──┘ Builder (scheduled + webhook admin): snapshot lama + dict_changes -> versi baru -> R2/CDN
Panel Admin ─────> Query langsung ke DB (paginated, streaming CSV, XLSX di browser Web Worker)
```

### Prinsip Desain Utama
1. **Pisahkan Distribusi dari Database:** Cold start memuat snapshot terkompresi lokal/CDN + hanya menarik **delta** perubahan terbaru dari Supabase (< 1 MB/boot, target < 100 KB).
2. **Pisahkan Data Panas dari Data Dingin:** `usage_count` tidak boleh memodifikasi baris `sambung_kata_words` setiap giliran.
3. **Pisahkan RAM Gameplay dari Metadata Admin:** Server game hanya menyimpan indeks ringkas untuk validasi & Bot AI; `meaning`, `audit_logs`, `source`, `submitted_by`, dan pencarian admin tinggal di database / dipecah per prefix.
4. **Lindungi Bandwidth Render 5 GB/bulan:** Semua aset teks/JS/CSS/JSON/SVG wajib mendukung gzip + ETag (`304 Not Modified`), dan snapshot browser wajib terkompresi + di-cache (lalu pindah ke R2/Cloudflare di Fase 2).
5. **Lindungi RAM 512 MiB:** Matikan pembuatan XLSX in-memory di server untuk katalog besar; gunakan CSV streaming per halaman.

---

## 3. Penyesuaian Wajib Khusus Codebase `Meja Main`

Agar rancangan indeks biner & delta kompatibel **100%** dengan aturan game di `public/games/sambung-kata/dictionary.js`, `engine.js`, dan `routes.js`:

1. **Urutan `alphaOnly` vs `normalizedWord` untuk Prefix 1–2 Huruf:**
   - `public/games/sambung-kata/dictionary.js` mengindeks `byPrefix1`/`byPrefix2` berdasarkan `alphaOnly` (`normalizedWord.replace(/[^a-z]/g, '')`), sedangkan lookup kata memakai `normalizedWord`.
   - Pada format biner Fase 2, pengurutan blok kata harus konsisten dengan `alphaOnly` (atau menyediakan rentang terpisah untuk kata majemuk/berstrip) agar pencarian prefix tidak melewatkan kata berspasi (`air mata`) atau bertanda hubung (`abu-abu`).
2. **Bit Flags di `flags Uint8[n]` untuk `matchesModeConfig()`:**
   Minimal 5 bit wajib tersedia per entri:
   - Bit 0: `isSlang`
   - Bit 1: `isProperNoun`
   - Bit 2: `isNonIdLanguage` (`language !== 'id'`, dipakai oleh `allowRegional === false`)
   - Bit 3: `hasSpace` (`allowMultiWord === false`)
   - Bit 4: `hasHyphen` (`allowHyphen === false`)
3. **Tabel Kategori Dinamis (Maks 64 Kategori di `catLo`/`catHi`):**
   - Header snapshot menyimpan daftar ID kategori terurut (`categories[]`). Karena admin bisa menambah kategori baru (`registerCategories`), validasi eksplisit batas 64 kategori (atau perluas bitset bila suatu saat > 64).
4. **Fase 1 Timestamp Delta (`updated_at`):**
   - Pastikan indeks `CREATE INDEX IF NOT EXISTS idx_sk_words_updated_at ON public.sambung_kata_words (updated_at)` aktif di Supabase.
   - Query delta memakai batas aman `updated_at >= exportedAt` (dengan overlap 5 detik) agar edit di detik yang sama dengan proses export tidak pernah terlewat.
   - Tahan hard-delete kata sampai Fase 2 (`dict_changes` dengan trigger `trg_dict_change`); gunakan moderasi status `BLOCKED`/`REJECTED`.

---

## 4. Roadmap Implementasi 3 Fase

### Fase 1 — Stabilisasi Darurat & Penghematan Bandwidth/Egress (DIKERJAKAN SEKARANG)
- [x] Matikan upload baseline JSON dari Render ke Supabase secara default di `server.js` (menyelamatkan sisa kuota 5 GB Render).
- [x] Tambah mode **snapshot-only (bisa jalan 100% TANPA Supabase)** lewat `createSnapshotDictionaryDb` + mode **snapshot + delta opsional (`WHERE updated_at >= exportedAt`)** via `SAMBUNG_KATA_SNAPSHOT_PATH` / `data/sambung-kata-snapshot.json.gz`. Jika Supabase 402/dibatasi/timeout, server otomatis fallback ke snapshot lokal read-only (121K kata tetap playable, admin write tetap diblokir aman di produksi).
- [x] Tambah skrip ekspor satu kali `scripts/export-sambung-kata-snapshot.mjs` + dukungan `ARG SAMBUNG_KATA_SNAPSHOT_URL` di `Dockerfile` (bisa unduh dari GitHub Release saat build tanpa menaruh file besar di Git).
- [x] Tambah env kill-switch:
  - `SAMBUNG_KATA_DISABLE_FULL_BOOTSTRAP=true` (menolak full scan 502 halaman jika snapshot tidak ada → 0 byte egress darurat).
  - `SAMBUNG_KATA_PAUSE_USAGE_WRITES=true` (menunda tulis `usage_count` ke Supabase agar tidak mengotori `updated_at` & delta).
  - `SAMBUNG_KATA_OPTIONAL_DB_DELTA=true` (default aktif: jika delta DB gagal, tetap menyala dari snapshot lokal).
- [x] Tambah **gzip + ETag (`304 Not Modified`) + `Cache-Control`** pada `GET /api/sambung-kata/dictionary/snapshot` dan seluruh aset statis `serveStatic()` di `server.js`.
- [x] Lindungi RAM dari OOM export: nonaktifkan `format=xlsx` di produksi/katalog besar (> 25.000 kata) secara default (`SAMBUNG_KATA_ALLOW_XLSX_EXPORT=true` untuk override) dan ubah export CSV ke **streaming chunked**.
- [x] **Tindakan Darurat Pemilik Selesai:** `SAMBUNG_KATA_DATABASE_URL` diputus sementara & server aktif di mode `snapshot-only` (121.111 kata via Release asset `dict-v2026-12-14`), backup bersih tersimpan di `tmp/backup-2026-12-14/`.

**Kriteria Lulus Fase 1:** 0 restart dalam 24 jam, egress Supabase per boot < 1 MB, event loop max < 200 ms, respons snapshot/aset statis terkompresi gzip + 304 aktif.

### Fase 2 — Redesign Data, Indeks Biner & Durability Penuh (Sedang Berjalan — Skema & Inti Server Siap)
- [x] Pisahkan `usage_count` ke `sambung_kata_word_usage` + `sambung_kata_usage_batches` + SQL batch idempoten per 5 menit (`separateUsageTable = true` di `server.js` & `durableDictionary.js`).
- [x] Buat tabel `sambung_kata_dict_changes` + trigger `trg_sambung_kata_dict_change` (`pg_advisory_xact_lock`) & dukungan delta berbasis `lastSeq` (`upsert` + `delete`) pada snapshot Format 2 & `durableDictionary.js`.
- [x] Buat format indeks biner kompak `SKBI v1` (`public/games/sambung-kata/binaryIndex.js`) + builder `scripts/build-binary-index.mjs` (`data/core.bin.gz` ~1,45 MB + `data/manifest.json`) dengan paritas penuh terhadap `matchesModeConfig()`.
- [x] Buat skrip restore bersih untuk akun Supabase baru (`scripts/restore-sambung-kata-supabase.mjs`) tanpa tabel warisan `sambung_kata_overlay`.
- [x] Pindahkan `tournaments.json` dan `feedback.jsonl` agar sinkron durable ke `meja_main_tournaments` & `meja_main_feedback` (`server/shared/durableAppStores.js`).
- [x] Hentikan double-write `sambung_kata_overlay` secara default di `server.js` (`SAMBUNG_KATA_WRITE_OVERLAY=true` hanya bila diperlukan kompatibilitas lama) serta tahan `42P01` bila tabel `overlay` tidak ada.
- [ ] Publikasikan `core.bin.gz` + `manifest.json` via GitHub Actions ke Cloudflare R2 / CDN, jalankan *shadow mode*, lalu pindahkan browser Solo/Lokal ke Web Worker + Cache Storage dan hapus `/api/sambung-kata/dictionary/snapshot`.
- [ ] Ubah Panel Admin menjadi query SQL langsung (`pg_trgm`, keyset pagination, streaming CSV DB, XLSX dibuat di browser Web Worker) & tambahkan retensi `audit_logs` agar DB tetap < 350 MB / 500 MB.

### Fase 3 — Isolasi, Konsolidasi Rust & Observability (Jangka Panjang)
- [ ] Pindahkan aset statis `public/` ke Cloudflare dan redirect domain alias ke-3 di Cloudflare.
- [ ] Pindahkan API Admin ke Cloudflare Worker (atau service terpisah) agar server game murni ringan.
- [ ] Konsolidasi runtime ke backend Rust (`backend-rust/` — WebSocket `/ws`, gzip/br, RAM sangat rendah, termasuk Meja Properti) yang cukup membaca indeks biner + delta, lalu pensiunkan backend Node.js setelah paritas 100%.
- [ ] Pasang alarm kuota di 50% dan 80% untuk Render Bandwidth, Supabase Egress, dan Supabase DB Size.
