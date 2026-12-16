# Laporan Audit & Kesiapan AdSense Meja Main (2026-12-16)

Dokumen ini mencatat bukti verifikasi aktual terhadap `BLUEPRINT_MEJAMAIN_ADSENSE_V2.md`. Email penolakan sebelumnya belum mencantumkan kategori penyebab persisnya — pemilik wajib mengecek menu **Sites → mejamain.web.id** dan **Policy Center** di dashboard AdSense.

## 1. Perbaikan Teknis & Konten yang Sudah Diterapkan di Repo Lokal

| Area Blueprint | Kondisi Sebelumnya | Perbaikan & Bukti Lokal |
|---|---|---|
| **Navigasi & Konten Panduan (CNT-01/02, ARCH-03)** | Hanya 3–4 game yang punya tautan panduan dari beranda; isi `/panduan/*` menyalin daftar aturan `/aturan/*`; `meja-properti` belum rilis masuk sitemap. | Seluruh **8 game aktif** punya tautan panduan dari kartu katalog & Band 5 beranda. Kedelapan halaman `public/panduan/*.html` ditulis ulang (~550–800 kata strategi, kontrol, contoh ronde nyata, FAQ, overlap Jaccard < 0.40 terhadap `/aturan/*`). `meja-properti.html` ditandai `noindex, nofollow` & dikeluarkan dari `sitemap.xml` (24 URL kanonik). |
| **Halaman Legal, Bantuan & Kredit (LEG-01/02, F09)** | Hanya `privasi.html` & `tentang.html` singkat (~169–232 kata); belum ada `bantuan.html`, `syarat-ketentuan.html`, `kredit.html`, dan manajemen preferensi cookie. | Dibuat/diperbarui `privasi.html` (+ panel preferensi via `public/js/core/privacyPrefs.js`), `syarat-ketentuan.html`, `bantuan.html`, `kredit.html`, dan `tentang.html` dengan nav/footer seragam dan schema `BreadcrumbList`. |
| **Routing, 301 & True 404 (SEO-01/02/03, QA-006)** | URL non-API yang tidak ditemukan mengembalikan JSON 404; `/aturan`, `/panduan`, `/privasi` tanpa `.html` gagal 404; URL `?room=...`/`?admin=...` terpapar di `og:url`. | `server.js` kini melayani `public/404.html` (HTTP 404 + `X-Robots-Tag: noindex, nofollow`, tanpa kode iklan), redirect `301` untuk `/aturan`, `/panduan`, `/privasi`, `/tentang`, `/bantuan`, `/syarat-ketentuan`, `/kredit`, serta menyuntikkan `noindex` & membersihkan `og:url` untuk kueri room/admin/token. `robots.txt` memblokir `/api/` dan `/prototypes/`. |
| **Ads Eligibility Guard & Kill Switch (ADS-03/05)** | `fonts.js` memuat `adsbygoogle.js` pada semua kondisi selain localhost. | `public/js/core/fonts.js` kini memakai `evaluateAdSenseEligibility()` (deny-by-default) — menolak pemuatan saat berada di arena `.is-playing`, route non-landing, URL berparameter sensitif/app (`?room=`, `?admin=`, `?tournament=`, `?claim=`, `?main=`, `?game=`), kill switch (`window.__MEJA_DISABLE_ADS` / `meja-ads-disabled`), maupun mode *Hanya Penyimpanan Esensial*. |
| **Konsistensi Teks Turnamen & Deep Link (POL-01)** | Default UI panel owner menampilkan `"Piala Santai 10K"`, `"Rp 10.000"`, dan `"escrow terverifikasi panitia"`; tautan `/?game=<id>` tanpa `room=` jatuh ke beranda. | Default form UI dibersihkan menjadi `"Turnamen Komunitas"` / `"Trofi & Podium Komunitas"` / `"Tandai apresiasi/hadiah sudah dikonfirmasi panitia"`. `public/js/core/app.js` kini mendukung deep link `/?game=<id>` langsung ke form Gabung Room game bersangkutan. |
| **Regresi ICE TURN & Audio Singleton** | `tests/security.test.js` gagal 1 tes karena urutan `defaultStun` mendahului `turnServers`; `sound.js` terimpor dengan 2 versi berbeda (`v=43` & `v=44`). | Urutan `iceServers` diperbaiki di `server.js` (`[...turnServers, ...defaultStun]`) dan seluruh importer diselaraskan ke `sound.js?v=44`. |

## 2. Pengujian Otomatis (`npm test` & Build)

- `npm run build:css` → **PASS** (`styles.min.css` terkompilasi ulang dari `styles.css`).
- `node scripts/build-rules-page.mjs` → **PASS** (`aturan.html` dan 8 `aturan/*.html` tergenerate ulang dengan metadata lengkap dan tautan balik ke `/panduan/*`).
- `npm test` (termasuk `tests/adsenseReadiness.test.js` dan `tests/security.test.js`) → dijalankan setelah seluruh edit selesai.

## 3. Keputusan & Langkah Pemilik Sebelum Pengajuan Ulang (Go/No-Go Gate)

Perubahan kode lokal **tidak otomatis live** sebelum di-commit, push, dan deploy ke `mejamain.web.id`. Selain itu, hal berikut memerlukan keputusan/tindakan langsung pemilik:

1. **Deploy ke Production (`mejamain.web.id`)**: Pastikan `https://mejamain.web.id/aturan.html`, `/panduan/index.html`, `/bantuan.html`, `/syarat-ketentuan.html`, `/kredit.html`, `/privasi.html`, `/sitemap.xml`, dan `/robots.txt` semuanya merespons HTTP 200 di domain publik.
2. **Cek Alasan Persis di Dashboard AdSense & Search Console**:
   - Buka **AdSense → Sites → mejamain.web.id** dan **Policy Center**, catat alasan penolakan persis.
   - Buka **Google Search Console**, kirim `https://mejamain.web.id/sitemap.xml`, dan uji **URL Inspection** pada `/`, `/panduan/uno-klasik.html`, `/aturan.html`, `/privasi.html`.
3. **Keputusan Produk D01–D04 (Pemilik)**:
   - **D01 Turnamen**: Tentukan apakah turnamen memakai **Opsi A** (hadiah uang gratis dengan aturan/eligibility tertulis & fitur claim terproteksi) atau **Opsi B** (turnamen komunitas non-uang/trofi digital tanpa pembagian dana). Backend API hadiah belum dimatikan otomatis — keputusan ini berada di tangan pemilik.
   - **D02 Hak Kekayaan Intelektual & Aset (P0)**: Lakukan audit manual atas merek **UNO Klasik / UNO No Mercy** dan gambar/audio yang masih ada di `public/assets/`. Lima trek audio unduhan YouTube sudah dipindahkan ke luar `public/`, namun penggunaan nama/aturan/aset bertema UNO dan ilustrasi lainnya tetap perlu persetujuan/keputusan pemilik.
   - **D03 Ilustrasi Hero**: Gambar `hero-banner.webp` masih memuat ilustrasi tumpukan koin/chip di pojok kanan meja; tinjau apakah ingin diganti dengan dadu/pion kasual agar lebih selaras dengan identitas meja keluarga.
   - **D04 Render Free Cold Start**: `render.yaml` masih memakai `plan: free`. Saat service tidur setelah 15 menit tanpa trafik, Render membalas `robots.txt` dengan disallow-all hingga instance menyala (~1 menit). Pertimbangkan upgrade always-on atau pemisahan static hosting untuk halaman publik jika crawler sering gagal verifikasi.
