# Stabilitas runtime — 15 Desember 2026

Implementasi mengikuti `architecture-target-2026-12-14.md`.

## Perubahan dan file

| Area | File | Hasil |
| --- | --- | --- |
| Timer bersama | `server/shared/roomBase.js`, `server/shared/safeTimer.js` | Menangkap exception sinkron dan Promise rejection; log hanya kelas error. |
| Timer game lama | `server/games/meja-memori/roomManager.js`, `server/games/uno-klasik/roomManager.js` | Callback setTimeout memakai pembungkus aman. |
| Validasi | `server/shared/asyncDeadline.js`, `server/games/sambung-kata/roomManager.js`, `server/games/sambung-kata/wordValidator.js` | Batas gameplay 6 detik, tunggu penyimpanan maksimal 1,5 detik. Kata VERIFIED yang sudah tersedia melewati antrean tulis bersama. Kompensasi waktu di finally hanya untuk giliran yang sama; jawaban terlambat tidak mengubah pertandingan. |
| SSE | `server/shared/sseWriter.js`, `server/shared/routeHelper.js`, `server/games/meja-memori/routes.js`, `server/games/uno-klasik/routes.js` | Putus koneksi saat write menolak buffer atau buffer/frame melampaui 128 KiB. Bersihkan subscription, heartbeat dan slot sekali. Klien dapat reconnect untuk snapshot baru. |
| Admin dan snapshot | `server/shared/wordPage.js`, `server/games/sambung-kata/wordMemoryCache.js`, `server/games/sambung-kata/routes.js` | Pencarian HTTP memakai top-K dan yield per 250 entri; pengurutan ekspor memakai merge bertahap. Gzip asinkron dan kompresi bersamaan berbagi hasil. ETag dan 304 dipertahankan. |
| Delta runtime | `server/games/sambung-kata/durableDictionary.js`, `server.js` | Timer 5 menit hanya saat pertandingan Sambung Kata aktif. Satu halaman maksimum 250 delta per pemeriksaan. Utamakan seq; fallback timestamp memakai cursor dan overlap. Kegagalan tidak mengubah status kesiapan atau membuang cache permainan. |
| Isolasi tes | `server/games/sambung-kata/dictionaryDb.js` | Default database saat node test runner adalah memori. Bootstrap seed memfinalisasi indeks pemantik sekali setelah semua seed tersedia. |
| Tes | `tests/runtimeStability.test.js`, `tests/sambungKataDurableDictionary.test.js` | Regresi timer async, error/timeout validasi, jawaban terlambat, SSE lambat, pencarian, kompresi, antrean tulis, throttling delta dan fail-open. Tes pemanggil snapshot diperbarui untuk API kompresi async. |

## Proteksi yang dipertahankan

- Konfigurasi produksi overlay=false, separate usage=true, full-bootstrap kill-switch, serta fallback snapshot tidak diubah.
- Penambahan sync tidak melakukan full scan: maksimal 250 perubahan, interval minimum 5 menit; tidak berjalan tanpa pertandingan aktif.
- Tidak menambah persistence room per giliran atau mengubah endpoint health maupun kompresi aset statis.
- Proteksi XLSX katalog besar dan jalur CSV tetap tersedia.
- Tidak mengubah env atau database produksi. TURN tetap menjadi pekerjaan terpisah.
- `git status` dan diff memastikan `data/sambung-kata-dictionary.sqlite` tidak berubah.

## Verifikasi

`npm test`: 251 tes, 249 lolos, 0 gagal, 2 dilewati. Termasuk suite durable dictionary, binary index, durable app stores, dan incident HTTP.

`git diff --check`: lolos.

Kegagalan pertama setelah isolasi tes menunjukkan pemantik seed belum difinalisasi. Implementasi diperbaiki, lalu seluruh suite diulang sampai hasil di atas.

## Batas hasil

- Ini hasil tes lokal; belum membuktikan latensi di mesin Render 0,1 vCPU atau pengamatan uptime produksi.
- Delta diproses bertahap. Backlog besar tidak langsung terlihat seluruhnya pada satu interval.
- Timeout membatasi penantian gameplay. Pekerjaan penyedia validasi yang sudah berjalan dapat selesai kemudian, tetapi hasil terlambat tidak diterapkan ke giliran.
- Perlindungan timer mencegah exception callback menjatuhkan proses; tidak menjamin callback yang gagal berhasil menyelesaikan aksi game tersebut.
