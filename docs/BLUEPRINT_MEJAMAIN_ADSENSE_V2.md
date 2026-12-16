# MASTER BLUEPRINT MEJA MAIN v2.0
## Persiapan Google AdSense, Audit Sistem, SEO, Keamanan, Performa, dan Monetisasi Web Game

**Website:** https://mejamain.web.id/  
**Tanggal revisi:** 16 Desember 2026  
**Versi dokumen:** 2.0 — rencana teknis terintegrasi untuk pemilik dan AI coding agent  
**Sifat dokumen:** spesifikasi implementasi, bukan laporan bahwa perubahan telah dilakukan  
**Dokumen asal:** `blueprint_lengkap_lolos_google_adsense_meja_main_mejamain_web_id.md`  
**Status:** siap digunakan untuk audit dan perencanaan; implementasi harus mengikuti bukti hasil pemeriksaan repository dan persetujuan pemilik.

> **Tujuan utama:** Meja Main menjadi platform permainan browser yang orisinal, benar-benar berfungsi, aman, ramah pengguna, dapat dijelajahi crawler serta memenuhi persyaratan yang berlaku untuk monetisasi. Persetujuan AdSense merupakan keputusan Google, tidak dapat dijamin oleh blueprint, jumlah kata, SEO, masa tunggu, atau skor audit.

---

## 0. Cara menggunakan dokumen

Dokumen ini sengaja dibuat lebih luas daripada strategi menulis blog. Berikan seluruh file kepada coding agent yang mempunyai akses repository Meja Main. Agent harus membaca Bab 0 terlebih dahulu, melakukan audit Bab 2, menggunakan task ID pada Bab 18, lalu mengerjakan fase yang disetujui. Jangan menjalankan seluruh daftar sekaligus secara membabi buta.

### 0.1 Navigasi dokumen

| Bab | Pembahasan |
|---|---|
| 0 | Cara menggunakan, kontrak kerja agent, istilah, batas wewenang |
| 1 | Executive summary, koreksi policy, temuan dan risiko awal |
| 2 | Phase 0: audit berbasis bukti, repository, website, dashboard |
| 3 | Turnamen, kekayaan intelektual, orisinalitas, kebijakan konten |
| 4 | Arsitektur dan route, SSR/SSG, navigasi dan migrasi aman |
| 5 | Hosting Render, Supabase, reliability, cost control |
| 6 | SEO teknis dan crawlability |
| 7 | Strategi konten, editorial, panduan game, kalender artikel |
| 8 | Legal, privasi, data pribadi, anak dan consent |
| 9 | Security engineering, Supabase RLS, autentikasi dan admin |
| 10 | Multiplayer, realtime, anti-cheat, kamus Sambung Kata |
| 11 | UGC, moderasi dan keamanan komunitas |
| 12 | UX, aksesibilitas, kenyamanan bermain dan mobile |
| 13 | Performance engineering dan Core Web Vitals |
| 14 | AdSense, Ads Manager, CMP, penempatan iklan dan H5 Games Ads |
| 15 | Analytics, monitoring, traffic, observability dan incident response |
| 16 | Testing, QA, test matrix dan quality gates |
| 17 | Deployment, backup, staging, migration, rollback |
| 18 | Master backlog: task ID, prioritas, dependensi, kriteria penerimaan |
| 19 | Roadmap, estimasi usaha, biaya dan pembagian peran |
| 20 | Checklist go/no-go, pengajuan ulang dan penolakan |
| 21 | Operasional setelah monetisasi, KPI dan eksperimen |
| 22 | Template laporan, prompt handoff dan format artefak agent |
| 23 | Referensi resmi dan kebijakan yang harus diverifikasi |

### 0.2 Kontrak kerja untuk AI coding agent (WAJIB DIBACA)

1. **Do not assume the implementation.** Periksa repository, konfigurasi deployment, framework, package manager, schema, migrasi, route, game engine, test suite dan integrasi nyata. Nama file, route, SQL, pseudocode, environment variable, arsitektur dan angka contoh dalam dokumen ini adalah proposal, bukan bukti struktur aktual.
2. **Audit sebelum edit.** Buat baseline, daftar fitur, catatan teknis dan matriks route. Jangan menganggap teks yang terlihat di DOM publik sebagai bukti bahwa data rahasia bocor atau penyebab penolakan AdSense telah diketahui.
3. **Pertahankan fitur pengguna yang berfungsi.** Jangan menghapus game, leaderboard, akun, room, statistik, koleksi kosakata, data turnamen, atau mengganti teknologi tanpa keputusan pemilik. Isolasi risiko secara nyata dengan konfigurasi/otorisasi yang sesuai, bukan dengan menyembunyikannya dari crawler.
4. **Jangan mengubah production tanpa otorisasi.** Buat branch, uji lokal/staging, siapkan rollback. Perubahan DNS, paket berbayar, project Supabase, database schema destruktif, rotasi key, penghapusan data, pengajuan AdSense, dan kebijakan turnamen/usia memerlukan keputusan pemilik.
5. **Prioritaskan perubahan kecil yang terverifikasi.** Jangan melakukan rewrite keseluruhan, menambah instance, mengganti framework, atau menambah layanan baru yang belum terjustifikasi. Perbaikan minimum yang memenuhi kriteria lebih disukai.
6. **Jangan memalsukan hasil.** Jangan mengatakan test PASS bila tidak dijalankan. Catat test gagal, belum dijalankan, akses tidak tersedia, dan mismatch konfigurasi.
7. **Proteksi rahasia.** Jangan menampilkan token, password, API key rahasia, OTP, private room token, nomor rekening, email pemain, payload lengkap webhook, dump production, atau data asli anak pada commit, tangkapan layar, laporan, URL, maupun telemetry.
8. **Kepatuhan nyata, bukan manipulasi review.** Pengalaman crawler dan pengguna harus setara secara substantif. Tidak boleh cloaking, redirect khusus reviewer, halaman SEO palsu, trafik bot, artikel massal berkualitas rendah, atau menonaktifkan fitur hanya untuk reviewer lalu memulihkannya tanpa evaluasi.
9. **Akses terbatas.** Audit dan pengujian keamanan hanya terhadap sistem Meja Main yang diizinkan serta test accounts/fixtures; load test di staging, bukan produksi tanpa izin.
10. Ulangi pemeriksaan artikel, halaman legal, dokumentasi, endpoint, serta konfigurasi iklan saat ada perubahan fitur. Sumber kebijakan dari Bab 23 perlu diperiksa lagi sebelum implementasi dan pengajuan.

**Aturan stop:** apabila alasan penolakan belum diketahui, laporkan sebagai unknown; apabila ada indikasi kebocoran data, pelanggaran lisensi, kehilangan data, manipulasi transaksi, atau perubahan yang menimbulkan biaya, hentikan pekerjaan terkait dan minta keputusan pemilik. Jangan memperlakukan akses admin front-end, robots.txt, ataupun noindex sebagai security boundary.

### 0.3 Definisi prioritas dan status

| Label | Arti |
|---|---|
| P0 | Risiko kritis keamanan, kepatuhan, integritas data, hambatan akses yang nyata; selesaikan atau mitigasi sebelum review |
| P1 | Kebutuhan utama kualitas, navigasi, aksesibilitas, reliability dan kelengkapan yang relevan |
| P2 | Optimalisasi setelah baseline; meningkatkan maintainability, trafik sehat dan kualitas |
| P3 | Fitur lanjutan setelah situs stabil/ready, bukan syarat persetujuan |
| VERIFIED | Temuan disertai bukti reproduksi yang mutakhir |
| REPORTED | Disebut di blueprint lama atau laporan pemilik, belum divalidasi pada sesi audit |
| HYPOTHESIS | Kemungkinan penyebab yang harus diuji |
| PROPOSED | Solusi/desain target yang belum diimplementasikan |
| NOT APPLICABLE | Fitur tidak ada/relevan setelah inspeksi, dengan alasan |
| BLOCKED | Pekerjaan menunggu akses/keputusan |
| PASS / FAIL / NOT RUN | Status pengujian, hanya PASS jika bukti tersedia |

### 0.4 Definisi selesai untuk setiap task

Task dianggap DONE jika: (a) bukti masalah tercatat, (b) solusi kecil dan aman diterapkan atau dinyatakan N/A beralasan, (c) automated/manual test yang relevan dijalankan, (d) hasil sebelum/sesudah terdokumentasi, (e) tidak ada regresi kritis, (f) risiko residual dan rollback tercatat, (g) pemilik menerima perubahan yang memerlukan persetujuan. Tidak cukup hanya checklist visual.

### 0.5 Yang diketahui, yang tidak diketahui

- **Diketahui dari dokumen awal:** nama platform dan domain, fokus game meja/asah otak, penggunaan Render dan Supabase menurut konteks pemilik, adanya fitur multiplayer dan Sambung Kata, dugaan SPA, beberapa panduan dan turnamen berhadiah, form verifikasi email serta UI admin.
- **Belum diperiksa langsung untuk revisi ini:** website live, source code, struktur database, RLS, konfigurasi Render, DNS, trafik, daftar game sebenarnya, aset dan lisensi, akun AdSense/Policy Center, GSC, status indeks, laporan Lighthouse, perjanjian pemrosesan data, dan aturan turnamen nyata.
- Semua kondisi teknis spesifik yang berasal dari blueprint awal berstatus **REPORTED**. Tidak ada dasar menyatakan perbaikan sudah terjadi. Kebijakan umum merujuk sumber resmi di Bab 23; penerapan lokal memerlukan verifikasi.
- Jangan meminta/menyimpan kredensial pribadi. Pemilik bisa memberikan screenshot dashboard yang telah disamarkan, export laporan, atau menjalankan checklist secara manual.

---

# 1. Executive summary dan koreksi blueprint awal

## 1.1 Sasaran dan non-sasaran

**Sasaran:** (1) konten asli dan bermanfaat; (2) game dapat dimainkan secara konsisten; (3) situs publik dapat diakses tanpa login; (4) tidak ada konten/implementasi iklan yang melanggar kebijakan; (5) data dan akses administratif aman; (6) biaya infrastruktur dapat dikontrol; (7) sistem iklan dapat dimatikan dan tidak mengganggu gameplay; (8) bukti audit dapat dipakai ketika mengajukan ulang.

**Non-sasaran:** mengejar jumlah artikel/URL palsu, menipu bot, mendapatkan status Ready secara instan, memaksa seluruh traffic masuk ke blog, menaikkan RPM dengan accidental clicks, atau melakukan migrasi total hanya demi SEO.

## 1.2 Koreksi kebijakan dan miskonsepsi

| Pernyataan blueprint awal | Koreksi v2 | Referensi Bab 23 |
|---|---|---|
| Kombinasi kartu, chip, 18+, hadiah, bank otomatis dianggap judi | Tidak ada dasar untuk menyatakan daftar kata pemicu otomatis. Evaluasi mekanisme pembayaran/taruhan, hadiah, chance/skill, usia, hukum dan Publisher Restrictions. | R03 |
| Turnamen gratis berhadiah pasti melanggar | Tidak otomatis termasuk definisi pembatasan judi online bila tidak ada sesuatu bernilai yang dibayar/dipertaruhkan; tetap perlu penilaian risiko dan hukum. | R03 |
| Hapus seluruh teks lalu aman | Fitur yang melanggar harus diperbaiki/dinonaktifkan secara nyata bagi semua, bukan disembunyikan. Disclosure harus faktual. | R02 |
| Hapus 18+ dan nyatakan ramah segala usia | Batas usia harus ditentukan dari target pengguna dan kewajiban; syarat 18+ bagi pemohon AdSense terpisah dari usia pemain. | R01, R15, R29 |
| Mengubah nama UNO/logo cukup | Audit hak atas karya, merek, aset, desain, teks, musik dan lisensi; buat identitas dan game orisinal atau dapatkan izin; jangan mengklaim bebas pelanggaran tanpa bukti. | R02 |
| SPA wajib dimigrasi ke framework baru | Google Search dapat merender JavaScript. Static rendering/SSR/prerendering membantu; pilihan implementasi berdasarkan stack dan hasil inspeksi. Bot iklan dan bot pencarian berbeda. | R17, R04 |
| Admin diberi noindex sekaligus disallow = aman | noindex perlu dapat dibaca crawler; robots.txt bukan otorisasi; admin/API harus dilindungi server. | R18 |
| Hasil site: hanya 1 URL berarti total indeks 1 | Operator site: tidak lengkap; cek GSC Page Indexing dan URL Inspection. | R19 |
| Minimal 15–20 artikel, 800–1.200 kata, 20–30 URL | Bukan ambang resmi persetujuan; target editorial internal saja bila kontennya benar-benar bermanfaat. | R01, R04 |
| Wajib 14–21 hari menunggu setelah perbaikan | Tidak ada masa tunggu universal seperti itu. Ikuti batas waktu review/reapply aktual di dashboard. Proses review dapat memakan beberapa hari hingga beberapa minggu. | R04, R05 |
| PageSpeed harus 85–90 agar lolos | Target performa internal, bukan syarat angka resmi. Ukur CWV dan pengalaman nyata. | R20 |
| ads.txt selalu wajib | Sangat dianjurkan; gunakan Publisher ID asli, status dashboard, dan metode verifikasi yang disediakan. | R06, R07 |
| AdSense 150px wajib universal | Google sangat menganjurkan jarak 150px atau tidak menampilkan iklan konten pada halaman permainan. Jarak saja tidak menjamin kepatuhan. | R08 |
| Semua kode AdSense dipasang di semua halaman | Verifikasi kepemilikan berbeda dari serving; jangan memuat iklan pada halaman sensitif/tidak bernilai. | R05, R09 |
| CMP hanya EEA/UK | Untuk iklan personalisasi di EEA, Inggris, Swiss berlaku persyaratan CMP tersertifikasi Google dengan IAB TCF; kebutuhan consent lainnya bergantung hukum dan konfigurasi. | R12 |
| Privacy policy cukup menyebut DART/cookie | Jelaskan pemrosesan data aktual termasuk cookie/teknologi serupa, IP, pihak ketiga, pilihan pengguna, retensi dan hak data; gunakan tautan Google terkini. | R11 |
| Semua 5 legal pages diwajibkan oleh AdSense | Kebijakan privasi diwajibkan; About/Contact/Terms dan info turnamen dianjurkan untuk transparansi dan dapat diperlukan berdasarkan hukum/fungsi. Disclaimer bukan bukti kepatuhan. | R11 |
| Ping anti-sleep solusi permanen | Free Render punya keterbatasan nyata, termasuk robots.txt disallow-all ketika service tidur. Evaluasi biaya dan arsitektur; monitoring normal bukan jaminan uptime. | R23 |
| H5 Games Ads dijamin setelah ACC, RPM tinggi | Produk by-application; perlu akun AdSense approved dan eligibility tambahan, tanpa jaminan akses atau pendapatan. | R16 |

**Catatan khusus:** Google Publisher Policies (pelanggaran) dan Publisher Restrictions (konten dapat menerima iklan lebih terbatas atau tanpa iklan) berbeda. Google Ads untuk advertiser bukan sumber utama untuk menilai publisher AdSense. Search policy/SEO juga berbeda dari kebijakan persetujuan iklan. Jangan mencampurkannya.

## 1.3 Register temuan awal (semua reported, bukan konfirmasi baru)

| ID | Pernyataan dari sumber awal / konteks | Status | Dampak potensial | Verifikasi |
|---|---|---|---|---|
| F01 | Penolakan AdSense, diduga Low Value Content | REPORTED | pengajuan tidak disetujui | salinan persis alasan dashboard, riwayat review |
| F02 | Pencarian site: menampilkan satu URL | REPORTED | discoverability rendah, belum tentu jumlah indeks | GSC coverage, URL inspection tiap tipe |
| F03 | Konten turnamen hadiah Rp 10.000/escrow/18+/bank/e-wallet di beranda | REPORTED | risiko policy, privasi dan trust jika mekanisme tidak jelas | audit aturan, UI, API, pembayaran, eligibility |
| F04 | UI Mode Owner/Panel Panitia/Log Audit dalam DOM homepage | REPORTED | UX, kemungkinan ekspos data bila backend lemah | raw/rendered DOM, bundle, akses anon, RLS |
| F05 | UNO Klasik, UNO No Mercy dan aset khas, Meja Properti | REPORTED | IP, orisinalitas dan misleading association | inventaris aset, lisensi, desain, metadata |
| F06 | Hero bergambar chip kasino | REPORTED | mismatch brand dan konteks | lihat desain aktual, tentukan kesesuaian produk |
| F07 | SPA dengan banyak modal di satu URL | REPORTED | sulit deep-link, konten bercampur, crawlers tertentu | inventory route, SSR/CSR, GSC |
| F08 | Tiga dari tujuh game punya panduan | REPORTED | bantuan pengguna tidak lengkap | hitung game aktif dan panduan yang benar |
| F09 | Footer belum lengkap kebijakan privasi/tentang/kontak/terms | REPORTED | informasi data dan pengelola tidak cukup | cek footer seluruh route, isi aktual |
| F10 | Free Render mungkin cold start | HYPOTHESIS | robots.txt tertutup ketika idle, loading lama | verifikasi plan, log dan pengecekan saat idle alami |
| F11 | Banyak instance/aktivitas Supabase dan Render | REPORTED | biaya, duplikasi dan stabilitas | bedakan deployment, process, client, connections, queries dan usage |
| F12 | OTP, feedback, room, data rekening/hadiah | REPORTED | data pribadi dan penyalahgunaan | inventarisasi data, auth, logs dan retensi |
| F13 | Kamus Sambung Kata diimpor ke Supabase, beberapa batch kosakata | REPORTED | kualitas, duplikasi, lisensi, konsumsi resource | audit CSV/schema/index dan sumber/izin kamus |

### 1.4 Risiko dan keputusan produk cepat

| Risiko | Dampak | Keputusan awal yang direkomendasikan (setelah audit) |
|---|---|---|
| Konten yang haknya tak dapat dibuktikan | tinggi | jangan terbitkan/monetisasi konten bermasalah, gunakan aset/game orisinal |
| Turnamen tidak konsisten dengan klaim gratis | tinggi | suspend transaksi/hadiah baru jika belum clear, lindungi komitmen lama secara sah |
| Data finansial/OTP dapat diakses orang lain | kritis | containment, perbaiki server/RLS, prosedur insiden |
| Semua route berasal dari fallback 200 | tinggi | validasi route dan HTTP status asli |
| Room tidak dapat bertahan saat restart | tinggi | ukur lifecycle dan recovery; jangan menambah replica sebelum desain state siap |
| Ads Auto Ads muncul di arena/admin | tinggi | Ads Manager deny-by-default + pengaturan tingkat situs |
| Blog filler dibuat untuk jumlah | menengah/tinggi | konten berdasarkan penggunaan nyata dan review editorial |
| Migrasi tanpa rollback | tinggi | staging, backup, PR incremental, consent pemilik |

---

# 2. Phase 0 — Audit sistem berbasis bukti

## 2.1 Data yang harus diperoleh dari pemilik

- [ ] Screenshot / salinan teks alasan penolakan AdSense yang persis (status domain, tanggal, detail action dan apakah ada cooldown/reapply), redaksi data akun.
- [ ] Akses read-only repository/branch saat ini, release tag production, cara menjalankan lokal dan environment variable **nama saja**.
- [ ] GSC domain property, Pages / URL Inspection / sitemap / Core Web Vitals / Manual Actions dan Security Issues; gunakan laporan waktu yang jelas.
- [ ] Paket dan konfigurasi Render, daftar service/instance, region, build/start command, commit SHA aktif, log cold-start, memory CPU, deploy history, jam gratis/limit saat ini, domain.
- [ ] Supabase project ID disamarkan, plan, usage, schema/migrations, Security Advisor, role/policies, realtime dan database health, query stats (tanpa PII), backup.
- [ ] Daftar game dan status rilis, daftar room/mode/fitur, tautan panduan, teknologi WebSocket, lokasi penyimpanan state, daftar aset/lisensi.
- [ ] Mekanisme turnamen: pendaftaran, biaya, syarat, sumber hadiah, skill/chance, komitmen lama; OTP/feedback dan detail aliran data.
- [ ] Kebijakan usia pemain, account/guest flow, kebijakan anak yang nyata, kontak resmi, scope wilayah, data vendors.
- [ ] Traffic acquisition/analytics yang ada, laporan error dan pengalaman user.
- [ ] Budget infrastruktur per bulan, pengembangan yang boleh dilakukan, dan batasan release.

Apabila akses tidak tersedia, jangan memblokir seluruh proyek. Jalankan audit terbatas; catat item mana yang membutuhkan pemilik. Jangan meminta password akun Google, Render, Supabase atau kredensial pembayaran.

## 2.2 Inventory repository dan baseline

Langkah agent:

1. Baca README, instructions repository yang berlaku, package manifests dan lockfiles, environment example, konfigurasi build, Dockerfile/Render blueprint bila ada, router, static/public assets, server entrypoint, game registry, API dan migrations. Gunakan command yang sesuai package manager nyata.
2. Petakan public routes, dynamic routes, admin, APIs, callbacks, fallbacks, protected URLs, iframe/canvas, game modules dan semua service eksternal. Catat source file:line dan commit SHA.
3. Cari kode pemuatan iklan, analytics, script vendor, CSS hidden modal, credential di bundle atau git history (laporkan redaksi, jangan dump rahasia); dependency audit secara aman, jangan auto-upgrade major.
4. Catat script build/test/lint/typecheck aktual. Jalankan baseline lokal/staging. Jangan membuat folder baru seolah struktur yang diusulkan adalah struktur aktual.
5. Catat HTTP status, headers (Content-Type, cache, canonical, robots metadata, CSP), DOM mentah dan rendered, link rusak, JS errors, network error.
6. Buat fixture guest, dua pemain, host, admin terbatas, pemain berbeda room. Tidak boleh menggunakan real account orang lain atau data keuangan asli.
7. Simpan perbandingan build size, cold/warm request, JS execution, database usage dan reconnect. Semua angka harus disertai metode, tanggal, sample dan kondisi.

Contoh command inspeksi HTTP **read-only** (gunakan pada domain yang dimiliki; jangan kirim traffic berulang tinggi):

```bash
BASE=https://mejamain.web.id
curl -sS -L --max-time 90 -D /tmp/mm-home.headers -o /tmp/mm-home.html "$BASE/"
curl -sS --max-time 90 -i "$BASE/robots.txt"
curl -sS --max-time 90 -i "$BASE/sitemap.xml"
curl -sS --max-time 90 -i "$BASE/ads.txt"
curl -sS --max-time 90 -o /dev/null -w 'status=%{http_code} ttfb=%{time_starttransfer} total=%{time_total}\n' "$BASE/audit-nonexistent-route-9876"
curl -sS -I --max-time 90 "http://mejamain.web.id/"
```

Periksa status GET yang sesungguhnya bila HEAD berbeda; jangan mengasumsikan output 200 berarti konten valid. Simpan artefak aman di lokasi internal audit, tidak di public path dan jangan menyimpan data private tanpa kebutuhan.

## 2.3 Matriks bukti audit wajib

| Entitas | Field minimal |
|---|---|
| Halaman | URL aktual, kategori, status, raw HTML, rendered text, auth required, canonical, index intent, sitemap intent, link discovery, Ads eligible, PII, UGC |
| Game | ID internal, nama publik, versi, mode, control, status, route, asset license, panduan, test, kebutuhan server |
| API | method, route, otorisasi, input validation, response PII, rate limit, idempotency, error contract |
| DB | schema/table, exposed?, data classification, grants, RLS, policies per operasi, index, retention, backup |
| Realtime | channel/event, producer, consumer, auth, validation, subscribe/unsubscribe, reconnect, state ownership |
| Vendor | nama, tujuan, data, negara/region, kontrak/retensi, legal basis, consent, secret scope, biaya |
| Deploy | service, compute, region, current SHA, branch, domain, health, rollback, actual monthly usage |
| Konten | URL, tujuan, penulis/reviewer, original assets, sumber, last updated, status factual, user usefulness |
| Policy signal | sumber, exact wording (internal), tanggal, interpretasi, remedi, verifikasi ulang |

## 2.4 Triase alasan penolakan berdasarkan dashboard

| Alasan aktual | Bukti yang dicari | Tindakan utama |
|---|---|---|
| Low value / insufficient unique content | konten sendiri, game nyata, navigasi, duplikasi, screens kosong | kualitas bukan jumlah kata; kurasi konten dan fungsi |
| Site unreachable / cannot verify | response, TLS, DNS, robots, login barrier, Render sleep | perbaiki reachability dan ownership verification |
| Policy violation | pesan/URL/kategori spesifik, Publisher Policies | perbaiki akar pelanggaran seluruh situs; bukan hidden DOM |
| Invalid traffic | laporan trafik, test bots, placement, spikes | hentikan sumber meragukan, matikan iklan bila perlu; incident response |
| Pending review / site disabled / account issue | status persis dashboard, email, account/payment | pemilik ikuti prosedur resmi; jangan buat akun duplikat untuk bypass |
| Tidak jelas | unknown | dokumentasikan; fokus baseline dan pemeriksaan kualitas; jangan klaim pasti penyebab |

**Gate A:** lulus audit bila ada baseline yang dapat direproduksi, route/game/table inventory, prioritas temuan, status actual rejection atau unknown yang eksplisit, daftar keputusan/akses yang dibutuhkan dan rencana PR. Output: laporan audit dan task backlog yang ditautkan ke bukti.

---

# 3. Kebijakan produk, turnamen dan kekayaan intelektual

## 3.1 Turnamen: pohon keputusan, bukan daftar kata terlarang

Google Publisher Restrictions [R03] membatasi konten yang memfasilitasi perjudian uang nyata atau permainan internet dengan uang/barang bernilai yang dibayar atau dipertaruhkan untuk peluang memenangkan hadiah. Bukan alat diagnosis berdasarkan kata “kartu”, “18+”, “Rp”, “rekening”. Selain kebijakan iklan, cek hukum Indonesia dan negara pengguna, jenis undian/kompetisi, perlindungan anak, pembayaran dan data pribadi; minta review profesional untuk turnamen uang.

Pertanyaan sebelum mempertahankan fitur:
- Apakah pendaftaran benar-benar gratis? Tidak ada entry fee, purchase wajib, deposit, taruhan, token berbayar, kewajiban membeli item, atau biaya tersembunyi?
- Apakah uang/barang berharga dipertaruhkan oleh peserta? Apakah virtual currency bisa dibeli, dipindahtangankan atau dicairkan?
- Bagaimana pemenang dipilih (keterampilan, unsur acak, campuran), sumber hadiah, eligibility, wilayah dan batas usia, pembatasan peserta?
- Apakah pernyataan escrow didukung sistem nyata? Jangan mengklaim dana “terverifikasi” atau layanan escrow tanpa bukti.
- Apakah syarat/pemberitahuan hadiah jelas, tanpa janji palsu, dan apakah pengelolaan data penyaluran aman? Apakah ada sengketa atau kewajiban pemenang yang belum dipenuhi?
- Apakah halaman hadiah/turnamen dapat memicu pembatasan iklan meskipun halaman panduan lain memenuhi syarat?

### Opsi A — Turnamen gratis berhadiah dipertahankan bila dinilai patuh

- Pastikan seluruh flow memenuhi kebijakan/hukum aktual. Tampilkan aturan, metode penentuan pemenang, waktu, wilayah, eligibility dan kontak secara transparan.
- Pisahkan UI publik informasi turnamen, area pemain, proses klaim, dan backend panitia berdasarkan **fungsi dan otorisasi**. Jangan membuat versi berbeda untuk Google.
- Nonaktifkan iklan di halaman hadiah/pengumpulan data finansial dan turnamen berhadiah sampai risk review final. Evaluasi juga kelayakan situs secara keseluruhan; pemisahan halaman bukan jaminan lolos.
- Jangan meminta nomor rekening sampai benar-benar diperlukan. Gunakan alur terotorisasi, retensi singkat sesuai kebutuhan hukum, audit akses, dan data masking.
- Pertahankan batas usia jika dibutuhkan; jangan menyatakan semua umur untuk fitur yang belum sesuai.
- Audit anti-cheat, bukti hasil, verifikasi pemenang, persetujuan hadiah, idempotency pembayaran dan dispute handling. Hindari hukuman otomatis tanpa bukti.
- **Gate:** keputusan tertulis pemilik dan penilaian compliance; dokumentasi mekanisme, data, kebijakan dan tests.

### Opsi B — Turnamen komunitas non-uang (default konservatif yang disarankan)

- Butuh persetujuan pemilik. Hentikan pendaftaran hadiah uang baru di UI **dan endpoint** lewat feature flag/server gating; jangan menyembunyikan teks saja.
- Selesaikan komitmen turnamen lama secara sah; pertahankan catatan yang harus disimpan dengan akses minimal. Jangan menghapus seluruh tabel/payment history tanpa backup dan retensi.
- Ganti engagement dengan ranking, badge, piala digital, achievements atau tema kosmetik yang tidak memiliki nilai uang/dapat diuangkan. Aturan sederhana, tanpa taruhan, deposit, exchange, jual-beli hadiah.
- Konsistenkan UI, FAQ, API, terms, database lifecycle, JSON metadata, cache, sosial, screenshot, dan teks pernyataan.
- Tests: request langsung ke endpoint lama ditolak untuk turnamen baru, user lama tidak kehilangan kewajibannya, leaderboard tetap benar, tidak ada klaim menyesatkan.
- Rollback: mengaktifkan kembali fitur uang hanya setelah pemilik dan compliance menyetujui; jangan menjadikannya trik review.

### Keputusan hero dan brand

Periksa ilustrasi aktual. Chip tidak otomatis melanggar, tetapi jika tidak relevan dengan identitas kasual, ganti dengan dadu/pion, puzzle, karya orisinal yang merefleksikan game nyata. Jangan sekadar menghilangkan desain hanya untuk reviewer. Gunakan teks alternatif yang deskriptif dan aset dengan hak yang jelas.

## 3.2 Audit IP (seluruh game, bukan hanya merek kartu)

Kandidat yang disebut sumber awal: UNO Klasik, UNO No Mercy, Meja Properti, Meja Memori, Urut Kilat, Catur, Ludo, Ular Tangga, Sambung Kata. Jumlah 7/8/9 perlu diverifikasi; jangan menerbitkan daftar yang tidak cocok.

**Penting:** konsep permainan umum dan ekspresi spesifiknya tidak sama. Jangan mereplikasi karya proprietary, tampilan khas, desain kartu, teks aturan, nama karakter, ilustrasi, level, suara, atau aset pihak ketiga tanpa izin. Nama baru tidak otomatis menyelesaikan konflik hak. Jika status ambigu, lakukan review lisensi/hak yang sesuai dan pertimbangkan game orisinal, bukan klon.

| Area audit | Contoh pemeriksaan | Perbaikan |
|---|---|---|
| Nama/merek | title, slug, thumbnail, SEO title, manifest, share metadata, nama mode | gunakan identitas independen atau izin yang terdokumentasi; cek benturan merek |
| Aset visual | layout kartu, border, logo, tipografi, simbol, papan, UI, ikon | buat desain baru yang berbeda dengan bukti sumber dan lisensi |
| Audio | efek suara, musik, notifikasi | karya sendiri atau lisensi mengizinkan distribusi dan penggunaan komersial |
| Teks | rules, guide, FAQ, tooltip, deskripsi store | tulis dari pengalaman implementasi nyata; jangan salin manual |
| Kode/library | dependencies, engines, font, sprites | periksa license file, notices, atribusi, kewajiban distribusi |
| Kamus | sumber KBBI/dataset lain, ketentuan redistribusi, hak database | verifikasi izin akses/komersial dan sumber setiap entri; jangan mengklaim resmi tanpa izin |
| Game design | kombinasi mekanisme khas, karakter, tata letak, visual identity | kembangkan fitur orisinal; jika belum yakin, tahan publikasi |
| Brand claims | “resmi”, “100% asli”, “aturan resmi”, “KBBI” | pastikan bukti, jangan membuat asosiasi palsu |
| Editor/kontributor | hak karya commissioned, AI-generated assets, screenshot pihak ketiga | simpan provenance, perjanjian dan izin |

### Template asset register

```csv
asset_id,game_id,relative_path_or_url,type,creator,source_url,license,commercial_use,attribution_required,proof_location,reviewer,last_reviewed,status
```

Status: OWNED / LICENSED / PUBLIC_DOMAIN_VERIFIED / UNKNOWN / REPLACE. UNKNOWN tidak dianggap boleh digunakan. Buat dokumentasi lisensi internal dan halaman credits jika diperlukan.

Jika game kartu perlu diganti, gunakan nama provisional untuk pembahasan desain independen (mis. "Spektrum Taktik" atau "Arena Kartu Warna"). Kembangkan aturan, aturan khusus, visual, navigasi, ilustrasi dan balancing sendiri; lakukan clearance nama. Hindari nama atau angka yang membuat identitasnya masih identik dengan produk tertentu. Jangan mengubah link lama menjadi game yang tidak relevan: gunakan redirect jika pengganti benar-benar sesuai, 404/410 jika dihentikan, dengan pemberitahuan sopan bagi pemain.

### 3.3 Integritas konten dan kualitas game

- Setiap game yang dipublikasikan harus bisa dimainkan, aturan cocok dengan implementasi, mode tersedia nyata, error ditangani.
- Game belum selesai dapat diperbaiki atau dipindah ke staging/preview terbatas secara nyata. Jangan membuat halaman "coming soon" dengan iklan.
- Sumber gameplay dan panduan harus ditinjau manusia yang memainkan game. Jangan menghasilkan screenshot palsu, klaim pemain aktif atau review/rating yang tidak berasal dari data.
- Hindari klaim kesehatan ("menyembuhkan stres", "meningkatkan IQ") tanpa bukti kuat; tulis manfaat hiburan yang dapat diamati.
- Policy review juga mencakup feedback, username, nama room dan chat. Detail di Bab 11.

**Kriteria selesai Bab 3:** semua game/asset terklasifikasi; unknown material bermasalah tidak dipublikasikan; status turnamen diputuskan dan konsisten; lisensi dan konten yang benar disimpan; tidak ada klaim palsu atau cloaking. Rollback IP/turnamen tidak boleh mengembalikan konten yang telah diketahui tidak berizin/tidak patuh.

---

# 4. Arsitektur aplikasi, route dan navigasi

## 4.1 Prinsip: minimalkan rewrite, pisahkan konten dan runtime

Meja Main bukan sekadar blog: beberapa game mungkin berjalan di browser sepenuhnya, yang lain membutuhkan WebSocket/backend. Jangan memindahkan state yang sensitif ke client atau menjadikan server statis sebagai backend multiplayer.

```mermaid
flowchart LR
    U[Pengunjung / pemain] --> F[Domain utama: halaman publik dan UI game]
    F --> C[Konten statis atau server-rendered]
    F --> G[Game runtime di browser]
    G -->|HTTPS / WSS jika dibutuhkan| B[Backend otoritatif]
    B --> D[(Supabase / penyimpanan persisten)]
    F --> A[Ads Manager: hanya route eligible dan consent]
    F --> M[Telemetry teredaksi]
    B --> M
    O[Admin terautentikasi] --> B
```

Diagram adalah target konseptual, bukan hasil mapping source. Game offline tidak harus bergantung backend; akses publik tidak boleh gagal hanya karena multiplayer dingin.

### Pilihan implementasi

| Alternatif | Saat tepat | Manfaat | Risiko / mitigasi |
|---|---|---|---|
| A: stack sekarang, tambahkan real routing dan konten server/static | Backend saat ini cukup stabil dan mendukung static paths | perubahan minimal, biaya rendah | service publik mungkin cold start; ukur, perbaiki caching dan path |
| B: static/public frontend + backend Render | sebagian besar artikel, legal, katalog dan game client-side dapat dibangun statis | konten publik cepat walau backend sleep, pemisahan tanggung jawab | CORS, cookies, WSS, OAuth/OTP, DNS, redirect, state; staging dan contract tests |
| C: SSR/SSG framework terintegrasi | stack saat ini punya SSR/SSG atau kebutuhan nyata | komposisi halaman, metadata, prerender | build/dependency overhead; migrasi inkremental, no wholesale rewrite |
| D: paid always-on service untuk stack yang sama | cold start terbukti menghalangi core journeys dan budget tersedia | koneksi lebih konsisten tanpa split | biaya berulang, bukan otomatis solve DB/perf; budget approval |

Keputusan berdasarkan baseline, cost dan kemampuan. Jika React/Vite/JS lain sudah berjalan, pertimbangkan route-based prerender/SSG yang kompatibel atau template statis untuk publik; jangan otomatis install plugin yang outdated. Pastikan HTML penting dan link bisa dibaca, metadata tidak menunggu API gameplay, assets JS/CSS crawler dapat diakses, hydration konsisten. Google Search dapat merender JavaScript, sementara crawler produk lain belum tentu sama; uji keduanya melalui alat yang relevan.

## 4.2 Matriks route target (contoh; selaraskan ID/slug nyata)

| Route target | Tujuan | Auth | Index | Sitemap | Iklan awal |
|---|---|---|---|---|---|
| / | identitas platform, katalog, cara mulai, konten orisinal | tidak | ya | ya | ya, jika bernilai |
| /game atau /permainan | katalog dengan status/mode yang aktual | tidak | ya | ya | kondisional |
| /game/[slug] | detail, cara main, CTA nyata, link panduan | tidak | ya | ya | kondisional, bukan tombol rapat |
| /main/[slug] | arena runtime | sesuai mode | noindex jika detail terpisah dan arena tipis | tidak | tidak |
| /panduan | hub panduan | tidak | ya | ya | kondisional |
| /panduan/[slug] | aturan, tips, troubleshooting nyata | tidak | ya | ya | kondisional |
| /artikel | daftar konten yang terkurasi | tidak | ya bila bernilai | ya | kondisional |
| /artikel/[slug] | artikel editorial | tidak | ya | ya | kondisional |
| /bantuan | cara room, FAQ error, kompatibilitas | tidak | ya | ya | tidak pada tahap awal |
| /turnamen | informasi publik bila ada | tidak | ya jika aman, cukup nilai | bila index | tidak dahulu |
| /leaderboard | data publik termoderasi, min PII | bergantung | evaluasi; noindex jika tipis/dinamis | evaluasi | tidak dahulu |
| /room/[id], /lobby, /waiting | aktivitas privat/sementara | sesuai rule | tidak | tidak | tidak |
| /profil, /pengaturan | data personal | ya | tidak | tidak | tidak |
| /login, /auth/callback, /otp | auth | sesuai | tidak | tidak | tidak |
| /klaim-hadiah | data sensitif bila ada | ya dan authorized | tidak | tidak | tidak |
| /admin/... | pengelola | ya server-side + role | bukan publik | tidak | tidak |
| /api/... | data dan operasi | sesuai method | bukan landing index | tidak | tidak |
| /tentang | identitas dan tujuan nyata | tidak | ya | ya | tidak dahulu |
| /kebijakan-privasi | privacy | tidak | ya | ya | tidak |
| /syarat-ketentuan | ToS | tidak | ya | ya | tidak |
| /kontak | bantuan/kontak | tidak | ya | ya | tidak |
| /aturan-komunitas, /kredit | moderasi, license disclosure | tidak | ya | ya | tidak |
| /disclaimer | jika perlu menjelaskan scope | tidak | evaluasi | sesuai | tidak |
| /404 dan URL invalid | error asli | tidak | tidak | tidak | tidak |
| robots.txt, sitemap.xml, ads.txt | machine-readable | tidak | file teknis | tidak | tidak |

Jangan menciptakan 2 halaman (/game/X dan /main/X) yang isinya identik. Detail merupakan landing informatif; arena fokus interaksi. Untuk game yang cukup baik di satu halaman, pertahankan satu URL, evaluasi iklan/UX dengan ketat, dan jangan buat duplikat hanya untuk SEO. Untuk /game dan /permainan pilih satu yang stabil, redirect alias bila diperlukan.

## 4.3 Model data konten / game registry

Model konseptual (tidak perlu tabel baru jika registry existing cukup):
- GameID stabil dan tak terkait nama pemasaran; slug canonical, aliases lama, judul/deskripsi, status enabled/released, versi, thumbnail dan alt text, supported modes, pemain min/max bila valid, kontrol, path detail/arena/guide, rulesRevision, assetLicenseStatus, contentReviewStatus, lastReviewed.
- Artikel: slug, title, excerpt, body, author nyata, review date, game relation, sumber/lisensi gambar, published status.
- Policy: versi, tanggal efektif, perubahan, scope, kontak. Hindari hard-code info berbeda di banyak halaman.
- Central route metadata: classification (PUBLIC_CONTENT, PUBLIC_UTILITY, GAMEPLAY, AUTH, PRIVATE, SENSITIVE, ADMIN, ERROR), indexable, sitemap, auth, ads eligible default false. Jangan izinkan client mengubah authority rule backend.
- Build validation: slug unique; alias tidak membentuk loop; jangan publish draft; semua released game memiliki route valid; guide status tidak menipu; meta valid; tidak ada unresolved license pada release.

## 4.4 UX navigation dan kompatibilitas link

Navbar beranda, permainan, panduan, artikel, komunitas jika ada, tentang/bantuan. Footer global legal, kontak, credits dan aturan. CTA “Main” jelas, tidak meniru iklan; game card klik menuju detail yang memang tersedia. Breadcrumb untuk detail/panduan bila membantu. Breadcrumb markup hanya bila terlihat.
- Gunakan anchor href normal untuk tautan publik sehingga link bisa ditemukan, bukan hanya handler onClick.
- Deep link dan refresh pada URL valid tidak kehilangan konten. Back/forward bekerja, title/metadata sinkron, modal tidak membajak history.
- Buat mapping URL lama => baru (exact, redirect permanen bila sesuai), preserve parameter fungsional yang aman; jangan menaruh token/kode privat di analytics/URL iklan.
- Jika mode room lama perlu dipertahankan, dokumentasikan compatibility; jangan mengalihkan semua URL invalid ke homepage.
- Sediakan server-side route existence check atau daftar static routes; jangan memasang blanket SPA fallback 200 untuk path invalid/file teknis/API.
- Preview unpublished tetap terlindungi auth, bukan hanya noindex.

**Acceptance:** URL publik valid berstatus 200 dengan konten relevan; deep link & refresh berhasil; status yang tepat untuk invalid/unauthorized; guide/CTA berfungsi; room kode lama diuji; auth dan game logic tidak rusak; crawler dan user melihat konten substantif sama.

---

# 5. Hosting, Render, Supabase dan pengendalian biaya

## 5.1 Problem khusus Free Render

Dokumentasi Render [R23] menjelaskan free web service dapat spin down setelah 15 menit tidak menerima inbound traffic (HTTP atau WebSocket message). Bangun kembali sering sekitar satu menit. Pada service tidur, permintaan /robots.txt bisa dibalas otomatis disallow-all tanpa spin-up dan tidak mencapai aplikasi. Ini relevan untuk hosting konten publik, tetapi **cek dahulu apakah Meja Main menggunakan plan tersebut**. Disk free tidak persisten; state yang hanya di local filesystem berisiko hilang setelah restart/deploy. Free hours, bandwidth, batas plan, region dan pricing berubah; cek dashboard.

Langkah:
1. Ambil baseline posisi DNS, active service dan plan; bandingkan response saat active vs idle alami bila memungkinkan. Jangan memaksa shutdown produksi.
2. Uji apa yang terjadi pada /, /robots.txt, sitemap, game detail, WebSocket setelah idle; catat DNS/TLS/timeouts/response.
3. Jika konten publik tergantung wake-up backend, pilihan: static hosting untuk konten dan game client-side, upgrade service untuk kebutuhan always-on, atau penyederhanaan stack. Jangan jadikan ping berkala sebagai jaminan permanen atau mekanisme menghindari batas layanan.
4. Siapkan health check ringan dan readiness; gunakan monitoring wajar. Health check bukan pengganti load test; endpoint publik tidak boleh membocorkan secret atau version sensitif.
5. Tangani offline/cold state dengan pesan “Server permainan sedang disiapkan” dan tombol retry terbatas; halaman panduan tetap dapat dibaca. Jangan auto-refresh halaman/iklan.

## 5.2 Bedakan “banyak instance” sebelum membetulkan

| Istilah | Contoh penyebab | Cara verifikasi |
|---|---|---|
| Render service | production, staging, worker, preview terpisah | daftar dashboard, purpose, link domain |
| Render instance/process | replica, autoscaling, deploy overlap, process worker, restart | compute view, log startup PID/instance, deployment timeline |
| Supabase project | prod/dev atau project tidak sengaja | project list + env mapping (redacted) |
| DB connections | pool per process, connection leaks, direct/parsing mode | DB stats, pooler, current active/idle |
| JS Supabase client | dibuat pada tiap render, singleton tak tepat scope | kode init, lifecycle, metrics |
| Realtime channels | subscribe berulang, tidak unsubscribe, tabs dan rooms | channel counts, network frame/event count |
| Request/rows/bandwidth | polling cepat, select * atau dataset kamus besar | query stats, response sizes, endpoint counts, quota |
| WebSockets | multiple connections per tab/session, reconnection storm | server conn count, handshake logs, close codes |

Jangan membuat project baru atau scale-down yang berisiko sebelum memahami kepemilikan state. Simpan peta lingkungan, env routing dan lifecycle per instance.

## 5.3 Reliability dan resource engineering

- Backend state ownership jelas. Jika state room berada di memory process, restart/replica dapat memutus game; jangan scale horizontally sampai ada strategi sharding/authoritative state, session affinity yang valid jika diperlukan, dan recovery. DB tidak harus menyimpan tiap frame.
- Pisahkan ephemeral room state dari data persisten seperti profil, hasil yang perlu disimpan, statistik dan kamus. Buat retention/TTL yang disetujui dan cleanup idempotent. Jangan menghapus matches aktif.
- Request normal: connection pool terukur sesuai mode library, timeouts, pagination, select kolom yang dibutuhkan, index berdasarkan EXPLAIN, bulk write yang aman dan sesuai transaksi. Hindari koneksi DB dari browser menggunakan kredensial rahasia.
- Realtime hanya subscribe data/room yang perlu; deduplicate listeners, cleanup di unmount/logout/room-leave; reconnection exponential backoff dan jitter; resync authoritative state saat reconnect.
- Polling hanya saat diperlukan, berhenti saat route inactive/hidden bila tepat; hindari loop request akibat dependency reactive. Jangan polling /health atau /ads.txt dari setiap user tanpa kebutuhan.
- Cache aset static hashed + immutable, HTML pendek/revalidate, content data publik sesuai freshness, private content no-store. Jangan cache OTP, rekening, auth responses, private room state di CDN.
- Update/redeploy: graceful shutdown bila stack mendukung; hentikan penerimaan room baru sesuai kebutuhan, beri waktu penyelesaian atau mekanisme reconnect; simpan state yang memang perlu; tidak menjanjikan zero downtime tanpa bukti.
- Region frontend, API, database dievaluasi dari latency pemain (terutama Indonesia) dan compliance data. Cross-region bisa meningkatkan round trips dan biaya.
- Error handling: bounded retries untuk operasi idempotent, deadline, circuit/backpressure ketika backend gagal, transactional integrity untuk hasil.
- Jika ada background jobs, satu source scheduling, lock yang tepat, idempotency dan observability; jangan jalankan job sekali per replica tanpa guard.

## 5.4 Biaya dan capacity worksheet

Isi angka nyata melalui dashboard. Hindari asumsi “gratis selamanya”, “99,99% uptime”, “zero cold start” universal, atau menghitung keuntungan dari CPM tanpa data.

| Komponen | Pengukuran baseline | Pemicu biaya | Batas yang disepakati pemilik | Tindakan saat mendekati |
|---|---|---|---|---|
| Render compute & bandwidth | jam, memory/CPU, restarts, services | paket, pemakaian, egress | TBD | optimize/limit, minta persetujuan |
| Supabase compute | CPU, disk, DB connections | plan, instance, storage | TBD | review query/index |
| Supabase Realtime | concurrent connections, messages | usage plan | TBD | cleanup, reduce event fan-out |
| DB & storage | ukuran, growth, backup | storage/IO/egress | TBD | retention, compressed assets |
| OTP/email | sent, bounced, resend | quota provider | TBD | rate limit dan cooldown |
| Frontend static/CDN | builds, requests, bandwidth | provider pricing | TBD | caching, image optimization |
| Monitoring | ingest logs/events, retention | vendor limits | TBD | sampling, redaction |
| Domain/DNS/email | renewal/date | annual fees | TBD | renewal alert |

Contoh alert internal: 70%/85%/95% dari kuota yang nyata dan budget yang disepakati, bukan kuota fiktif. Jangan mengatur hard shutdown yang memutus seluruh pemain tanpa strategi degradation.

## 5.5 Checklist split hosting jika dipilih

- [ ] Branch dan staging pada domain uji; frontend API endpoint dan WSS dapat dikonfigurasi; tidak ada localhost hard-coded pada build production.
- [ ] CORS allowlist origin spesifik, preflight benar, cookies Secure/HttpOnly/SameSite sesuai alur, no wildcard dengan credentials. CSRF untuk state-changing cookie auth.
- [ ] Auth redirect URL, JWT audience/session refresh dan email links valid; jangan expos token via referer.
- [ ] DNS/TLS dan canonical domain konsisten; WSS berjalan di HTTPS.
- [ ] Cache CDN tidak mengirim respons privat; robots/sitemap/ads.txt root tidak jatuh ke SPA fallback.
- [ ] API contract, payload version, local/online modes dan lobby tested sebelum traffic cutover.
- [ ] Service health, cert renew, rollback DNS/release yang jelas; biaya dan limit disetujui.

**Acceptance:** pengukuran sebelum/sesudah, root files dan halaman konten stabil, room dapat join/rejoin saat kondisi yang diuji, tidak ada kebocoran key/private data, budget dan failure modes tercatat. Jika belum, kembali ke stack awal/PR kecil; jangan melakukan destructive migration saat rollback.

---

# 6. SEO teknis dan crawlability

## 6.1 Rancang indexing policy per tipe, bukan satu konfigurasi

| Resource | Crawler access | Index intent | Proteksi |
|---|---|---|---|
| public content | allow | index + canonical | no login, assets tersedia |
| dynamic public low-value/arena | allow crawl jika hendak melihat noindex | noindex, bukan sitemap | jangan tampilkan informasi private |
| room privat | tidak dapat mengakses data saat unauthorized | bukan index | auth/membership server; status respons tepat |
| admin/API | tidak harus di-crawl untuk iklan | bukan index | auth/grants/RLS; deny/noindex tambahan bila relevan |
| staging | user-approved access saja | tidak | autentikasi/network control; noindex tambahan |
| static assets untuk public rendering | allow | tidak dibuat sebagai landing | valid caching/content type |

### robots.txt (contoh minimal, adaptasi route nyata)

```text
User-agent: *
Disallow: /admin/
Disallow: /api/
Sitemap: https://mejamain.web.id/sitemap.xml
```

Contoh ini mengasumsikan /admin/ dilindungi otorisasi dan /api/ tidak dibutuhkan untuk merender konten publik. Jika content rendering membutuhkan API/asset tertentu, jangan memblokir yang diperlukan crawler. Jangan mengandalkan Disallow untuk menghapus URL yang sudah terindeks. Jika butuh aturan khusus Mediapartners-Google atau Google-Display-Ads-Bot, evaluasi group matching dan jangan memberi akses menyeluruh ke halaman privat; semua halaman yang layak iklan harus dapat diakses crawler AdSense sesuai dokumentasi. Baca konfigurasi nyata sebelum publish.

Untuk URL publik yang ingin tidak terindeks:

```html
<meta name="robots" content="noindex">
```

Alternatif header: `X-Robots-Tag: noindex`. Agar dibaca, URL harus dapat dikunjungi crawler. Untuk admin/private gunakan 401/403 dan otorisasi; bukan mengizinkan data privat agar tag terbaca. Jika URL sensitif sudah terindeks, segera lindungi sumber, evaluasi GSC removal sementara dan proses deindex yang tepat. Jangan mempublikasikan data kembali untuk tujuan deindex. nofollow bukan syarat noindex.

## 6.2 Canonical, redirect dan HTTP status

- Satu preferred origin: https://mejamain.web.id (contoh sesuai domain pemilik). HTTP/www alias redirect 301/308 bila domain tersebut memang diarahkan/dimiliki; hindari loop. Hanya canonical yang benar; jangan semua route canonical ke homepage.
- Halaman 200 indexable memakai canonical absolut, self-referencing jika unik. Parameter sorting/tracking dapat canonical ke clean path apabila konten sama; parameter game/session privat tidak boleh di sitemap atau analytics.
- URL pindah → 301/308 ke tujuan relevan; URL hilang → 404 atau 410 yang tepat; masalah server → 5xx, maintenance 503 bila sesuai. Jangan gunakan soft 404 dengan response 200.
- Auth failure sesuai tipe: 401 jika butuh autentikasi, 403 jika tidak punya akses; login redirect untuk web flow yang tepat tanpa mengekspos private state.
- Static artifacts berstatus 200 dan tipe yang sesuai; root file jangan mendarat pada template JS/HTML.
- Redirect map disimpan dan diuji old links agar room invite yang masih valid tidak rusak.

## 6.3 Sitemap terkontrol

Generate dari registry konten published/indexable, bukan crawl semua path. Satu URL canonical absolut per halaman, bukan redirect/404/private/draft/room/error/parameter. lastmod hanya pada perubahan bermakna. XML valid dan escaped. Tambah sitemap index jika skala perlu, bukan untuk mengejar jumlah.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://mejamain.web.id/</loc></url>
</urlset>
```

Contoh sengaja hanya root karena daftar route belum diverifikasi. Build validation membandingkan sitemap dengan route registry. Submit GSC sekali saat siap, periksa fetch status; tidak perlu submit/index manual seluruh halaman berkali-kali. URL Inspection pada sampel semua template dan halaman prioritas.

## 6.4 Metadata, struktur dan structured data

- title yang jelas sesuai halaman; meta description ditulis informatif bukan keyword stuffing; H1 menggambarkan tujuan halaman (tidak menganggap display snippet selalu sama).
- H2/H3 berurutan bila membantu, main landmark, semantic HTML, caption/alt pada gambar, anchor internal yang deskriptif.
- Open Graph/share image, logo, favicon, canonical, language id. Gunakan hreflang hanya bila ada versi bahasa nyata yang terhubung balik; jangan machine-translated filler.
- Structured data opsional: Organization/WebSite sesuai identitas nyata; BreadcrumbList untuk breadcrumb nyata; Article untuk artikel dengan author/date sebenarnya; tipe game yang sesuai bila punya data; tidak membuat review, aggregateRating, harga, author fiktif atau markup FAQ dengan tujuan manipulasi. Tidak semua schema menghasilkan rich result. Uji Rich Results Test/validator yang relevan.
- Gambar original dengan nama file jelas, ukuran responsif, alt sesuai isi; jangan atribut title penuh kata kunci.
- Link eksternal sumber yang terpercaya, sponsored/ugc rel bila relevan; hindari doorway pages dan spam backlink.
- RSS jika berguna untuk pembaca, bukan syarat AdSense. Pagination/canonical list harus konsisten.

Contoh metadata untuk route detail yang telah diverifikasi:

```html
<title>Meja Memori — Cara Bermain dan Mode | Meja Main</title>
<meta name="description" content="Pelajari tujuan, kontrol, dan cara bermain Meja Memori. Pilih mode yang tersedia di Meja Main.">
<link rel="canonical" href="https://mejamain.web.id/game/meja-memori">
```

Ini contoh teks dan slug, bukan klaim route aktif. Jangan tampilkan mode palsu. Jangan memaksa panjang karakter tertentu sebagai aturan Google.

## 6.5 Rendering test dan Google Search Console

- Uji raw HTML via response dan rendered DOM melalui browser/URL Inspection. Link, heading, text penting dan metadata ada pada rendering yang diharapkan. SSR/SSG membantu crawler dan first load; HTML kosong bukan bukti otomatis low value bila render berhasil, tetapi harus diuji.
- Submit sitemap, inspect canonical yang dipilih Google, Page Indexing, soft 404, exclusions, crawl stats, security/manual actions. Search indexing ≠ review AdSense.
- Bandingkan sampel robot.txt saat active/idle jika memakai Render free; verifikasi Googlebot tidak tertahan oleh WAF/rate limit atau JS challenge pada konten publik.
- Gunakan site: hanya spot-check, bukan sumber jumlah URL. Google memilih URL untuk index dan bisa tidak menampilkan semua; jangan menetapkan target universal.
- Audit internal link crawl dari homepage. Semua guide/game published harus dapat dijangkau dengan sedikit langkah, tanpa orphan pages.
- Search Console butuh waktu untuk update; catat tanggal laporan dan gunakan live test untuk reachability saat ini.

### Checklist crawler (per template)

- [ ] GET 200 untuk URL publik canonical; TLS valid dan redirect tepat.
- [ ] Robots allow untuk konten layak dan asset yang diperlukan.
- [ ] Metadata canonical, index intent, H1, title dan teks relevan.
- [ ] Link anchor menuju URL lain yang valid; gambar load.
- [ ] Tidak ada auth wall, anti-bot challenge, error atau skeleton permanen pada halaman informasi.
- [ ] sitemap sesuai registry; noindex terbaca untuk URL publik yang dikecualikan.
- [ ] URL invalid actual 404; admin unauthorized tidak mengirim data.
- [ ] Tidak ada perbedaan substantif konten antara user dan crawler.

---

# 7. Strategi konten asli dan panduan setiap permainan

## 7.1 Kualitas sebagai sasaran, bukan word-count quota

Google [R01/R04] menekankan konten orisinal dan pengalaman pengguna. Game orisinal yang bernilai juga merupakan produk kreatif, bukan berarti harus menjadi website blog demi persetujuan. Panduan membantu crawler dan pemain memahami fitur, aturan, kontrol dan konteks. Jangan isi arena dengan 350 kata filler yang mengganggu permainan, jangan copy/paste definisi dari Wikipedia, dan jangan membuat 50 artikel dengan judul berbeda namun isi identik.

Usulkan target internal: panduan cukup mendalam untuk semua game yang dirilis, beberapa artikel pilot yang benar-benar membantu, kemudian tambah hanya jika ada kebutuhan. 700–1.000 kata boleh menjadi estimasi editorial bila isinya memang relevan; artikel sederhana boleh lebih ringkas. Tidak ada kuota Google. Utamakan satu halaman yang menyelesaikan masalah daripada lima variasi keyword.

## 7.2 Information architecture isi

| Halaman | Isi yang bernilai | CTA/relasi |
|---|---|---|
| Beranda | identitas Meja Main, benefit nyata, mode yang tersedia, game unggulan, cara mulai, support | katalog, panduan, tentang |
| Katalog | game released, mode yang ada, ringkasan dan thumbnail nyata, status | detail game |
| Detail game | tujuan, aturan ringkas, controls, jumlah pemain, mode, perbedaan implementasi, screenshot game sendiri, kompatibilitas | main, panduan, bantuan |
| Arena | game dan kontrol sebagai fokus, bantuan ringkas jika perlu, error/reconnect jelas | exit, help |
| Panduan | aturan langkah demi langkah, contoh dari game aktual, strategi dan FAQ | detail, main |
| Artikel | masalah spesifik, contoh visual/analisis, sumber, penulis/reviewer | game relevan |
| Bantuan | troubleshooting, room join, disconnect, mode, kontak | form support |
| Tentang | pengelola, riwayat/tujuan, development, independensi yang benar | kontak, credits |
| Changelog/devlog | perubahan benar-benar dirilis, known issues dan improvement | guide/update |
| Turnamen | aturan, jadwal nyata, fairness, eligibility, hasil yang termoderasi | pendaftaran bila sah |

## 7.3 Template panduan (copy sebagai outline, bukan teks generik)

1. Judul game dan versi guide; tanggal review.
2. Dalam 2–4 kalimat: apa yang pemain lakukan, tujuan menang, mode yang benar-benar tersedia.
3. Persiapan: perangkat, input, jumlah pemain/room, aturan akses.
4. Langkah mulai (screenshot aktual; alt text).
5. Aturan inti, batasan, aksi legal/illegal dan kondisi berakhir.
6. Contoh satu ronde dengan data sendiri; jelaskan skor/turn, jangan salin aset pihak ketiga.
7. Mode khusus bila ada: perbedaan solo/local/online dan perilaku bot.
8. Strategi praktis yang diuji; hubungkan dengan rule/state.
9. Edge cases: disconnect, tie, reconnect, draw, invalid input, timeouts.
10. FAQ yang menjawab pertanyaan nyata; bila fitur belum tersedia katakan dengan jujur.
11. Link “Main”, game detail, bantuan, related article relevan.
12. Penulis/reviewer nyata, sumber original/berlisensi, last updated yang benar.

### Matriks pendalaman panduan per game kandidat

| Game | Topik khusus yang harus diverifikasi dan dijelaskan |
|---|---|
| Meja Memori | matching, scoring, waktu, urutan giliran, skill/power jika benar ada, contoh strategi ingatan, end game |
| Urut Kilat | pola visual/audio, tingkat kesulitan, aturan gagal/sukses, input, aksesibilitas audio/warna |
| Sambung Kata | aturan hubungan antarkata, normalisasi, kamus dan perbedaan slang bila didukung, kata valid/tidak, batas waktu, contoh rantai aktual, kebijakan sengketa |
| Catur | aturan implementasi nyata, rokade/en passant/promosi jika didukung, timer, draw, legal moves dan checkmate; rujuk FIDE hanya untuk aturan yang cocok, jangan klaim resmi/sertifikasi |
| Ludo | turn, dadu, perpindahan, capture, safe cell, variasi aturan lokal, kondisi menang |
| Ular Tangga | giliran, dadu, ladder/snake, akhir papan, aturan exact roll bila memang ada |
| Game kartu orisinal | identitas baru/berizin, distribusi kartu sebenarnya, kondisi menang, aksi khusus, balancing, turn dan contoh state, tidak menggunakan teks/aset proprietary tanpa izin |
| Meja Properti / game tambahan | hanya published jika released; jelaskan sistem resource/movement/aksi orisinal dan aturan yang benar. Jika belum, tahan rilis publik |

Jangan mengklaim “12 skill”, “174 kartu”, “108 kartu”, FIDE, KBBI atau mode tertentu sebelum memeriksa registry dan kode. Buat screenshot sendiri dari safe fixture tanpa nama/room token asli.

## 7.4 Backlog editorial (opsional, pilih sesuai kebutuhan nyata)

| Prioritas | Judul/tema kandidat | Nilai orisinal yang perlu dibuat |
|---|---|---|
| P1 | Cara main bareng menggunakan room Meja Main | capture alur host/join, solusi kode expired |
| P1 | Panduan mode Solo, Lokal, Online | tabel fitur nyata per game, perbedaan offline |
| P1 | Cara mengatasi disconnect di room | error message yang aktual, reconnect yang benar |
| P1 | Strategi Meja Memori untuk pemula | visual board sendiri, contoh keputusan |
| P1 | Tips Sambung Kata dan sumber kamus | contoh rantai yang lolos validasi, kebijakan kata |
| P1 | Pola Urut Kilat dan kesalahan umum | demonstrasi pattern, input alternatif |
| P2 | Dasar catur: kendali pusat papan | posisi orisinal, penjelasan langkah, sumber aturan |
| P2 | Rokade, promosi dan en passant | contoh dari implementasi yang teruji |
| P2 | Waktu permainan catur | hanya mode timer yang tersedia, latihan nyata |
| P2 | Strategi Ludo di situasi tertentu | posisi papan sendiri, trade-off legal moves |
| P2 | Sejarah Ular Tangga | referensi kredibel, menghindari copy/paste |
| P2 | Kumpulan tantangan kosakata Sambung Kata | daftar contoh yang valid & izin sumber |
| P2 | Cara merancang game kartu orisinal | keputusan desain, playtest, ilustrasi milik sendiri |
| P2 | Fair play dan etika multiplayer | aturan komunitas Meja Main, report workflow |
| P2 | Permainan meja untuk kumpul keluarga | perbandingan kenyamanan, mode dan perangkat nyata |
| P2 | Di balik layar sinkronisasi multiplayer | devlog tingkat aman tanpa mengekspose secrets/attack surface |
| P2 | Apa yang membuat game browser ringan | metrik pengujian nyata, bukan klaim marketing |
| P2 | Update Meja Main dan alasan perubahan | changelog dari release nyata |
| P3 | Cerita desain aksesibilitas warna | sebelum/sesudah dan test kontras |
| P3 | Pelajaran dari pengujian reconnect | hasil teredaksi, perbaikan faktual |

Tidak diwajibkan menulis semua. Pilih konten informasi yang benar-benar diminta pengguna. Publikasikan bertahap sesuai kesiapan review, bukan secara massal untuk memanipulasi traffic.

## 7.5 Editorial workflow dan quality rubric

Pitch -> riset dan inspeksi game -> outline -> tulisan orisinal -> fact check oleh reviewer yang memainkan game -> lisensi/alt gambar -> review terkait data/policy -> preview -> publish -> internal link -> cek bug/report -> refresh ketika rules berubah.

| Aspek review internal | Bobot contoh | Lulus bila |
|---|---:|---|
| Akurasi | 25 | aturan/mode/text cocok kode dan hasil playtest |
| Nilai bagi pemain | 25 | pertanyaan nyata dijawab dengan langkah jelas |
| Orisinalitas | 20 | contoh/screenshots/desain sendiri atau lisensi sah |
| UX & struktur | 15 | mudah dipindai, bahasa natural, kontrol dan link jelas |
| Trust & sumber | 10 | fakta, attribution/reviewer, tanggal benar |
| Aksesibilitas | 5 | alt, kontras, teks mudah dibaca |

Target internal opsional >=80/100, tetapi inaccurate rules, lisensi unknown, atau fakta palsu adalah hard fail terlepas skor. Rubrik ini bukan algoritma review Google. Jangan membuat author palsu, rating palsu, testimonial fake, tanggal update otomatis setiap hari.
- AI boleh membantu outline/revisi, tetapi editor harus menyunting, memverifikasi dan menambah pengalaman asli. Search spam policy [R21] melarang scaled content abuse, tidak otomatis melarang semua bantuan AI.
- Jika game mengubah aturan, tentukan version invalidation sehingga panduan lama ditandai perlu review.
- Kualitas bahasa Indonesia: konsisten ejaan, term UI aktual, tidak mengulang meta keyword.
- Unpublish/draft konten yang tidak siap; jangan publish placeholder beriklan. Gunakan canonical/redirect yang relevan jika konsolidasi.

**Acceptance:** setiap game released punya bantuan benar (detail dan/atau panduan), konten publik dapat dibaca tanpa login, tautan berfungsi, owner/editor menandatangani review, tidak ada halaman artificial thin hanya untuk iklan.

---

# 8. Legal, privasi, perlindungan anak dan consent

## 8.1 Dokumen dan halaman yang disusun sesuai kegiatan nyata

| Halaman | Cakupan minimum | Pemilik/reviewer |
|---|---|---|
| Kebijakan Privasi | jenis data, tujuan, dasar, vendor, penyimpanan/retensi, hak, security, iklan/cookies/consent, anak, kontak dan tanggal efektif | pemilik + legal/privacy reviewer |
| Syarat & Ketentuan | eligibility, penggunaan, ownership, fair play, UGC, moderation, akun/room, penghentian, dispute dan kontak | pemilik |
| Tentang | pengelola sebenarnya, tujuan dan lingkup, pengembangan, independent status yang jujur | pemilik/editor |
| Kontak/Bantuan | kontak valid, support/report/rights, form jika benar berfungsi | pemilik/support |
| Aturan Komunitas | larangan abuse, spam, harassment, cheating, PII, report, penanganan | pemilik/moderator |
| Aturan Turnamen | hanya jika berlaku, kriteria, biaya sebenarnya, prizes, eligibility, fair play, klaim, sengketa | pemilik/legal |
| Credits/Licenses | aset pihak ketiga, attribution, OSS obligations | dev/editor |
| Cookie/preferences | pilihan consent, ubah preferensi, vendor, category | dev/privacy |
| Disclaimer (opsional) | batas fakta, pernyataan lingkup produk; bukan pengganti patuh kebijakan | pemilik |

Legal pages bukan template yang langsung dapat diklaim berlaku. Data dan aturan berbeda tergantung implementasi dan yurisdiksi. UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi [R28] dan PP 17 Tahun 2025 mengenai tata kelola PSE dalam pelindungan anak [R29] relevan untuk dievaluasi. Tentukan kewajiban PSE, pelaporan insiden, anak, transfer lintas batas, dan peraturan terbaru bersama reviewer hukum yang memahami operasi aktual; blueprint ini bukan opini hukum.

## 8.2 Data inventory dan retention plan (template, seluruh data perlu ditemukan)

| Data kandidat | Tujuan potensial | Sensitivitas | Minimisasi dan kontrol | Retensi |
|---|---|---|---|---|
| Guest ID/display name | partisipasi room | user identifier, UGC | random ID, filter username, jangan expose private ID | owner tentukan sesuai sesi/kebutuhan |
| Email/auth subject | login/OTP/feedback | pribadi | masked, auth provider, tidak dalam URL analytics | sesuai kebutuhan akun/support |
| OTP/session/access token | autentikasi | rahasia | TTL pendek, jangan simpan plaintext OTP bila desain memungkinkan, redacted logs | expire/revoke sesuai mekanisme |
| Room ID/token/membership | akses permainan | privat atau public code sesuai desain | access check, scoped invite, no analytics raw | close + TTL yang disetujui |
| Hasil match/statistik | leaderboard/history | pribadi jika terkait user | minimal fields, pseudonym public, delete/anonymize rule | kebijakan history |
| Chat/feedback/report | support/moderasi | UGC mungkin PII | no PII disclosure, akses moderator terbatas | tujuan moderation/support dan hukum |
| Rekening/e-wallet jika ada | distribusi hadiah | data keuangan spesifik | kumpulkan hanya pemenang sah, akses terbatas, masking dan enkripsi sesuai threat model | sesuai kewajiban administrasi/hukum |
| Data usia jika dibutuhkan | age safety | anak termasuk data spesifik | gunakan kategori minimal, jangan simpan tanggal lahir/KTP jika tak perlu | evaluasi legal |
| IP/user agent/log | security/availability | dapat menjadi data pribadi | minimisasi, sampling dan redaction | durasi log terbatas |
| Cookie/local storage/analytics/ads | preference, telemetry, iklan | identifier | klasifikasi essential/non-essential, consent lawful, konfigurasi age | sesuai vendor dan purpose |
| Source dictionary | validasi kata | dataset/license | jangan collect personal words, provenance | sesuai lisensi |
| Admin audit | accountability | sensitif | actor scope, no secret, integrity | kebutuhan audit/hukum |

Data flow: user -> browser (storage/consent) -> API/auth/email provider -> Supabase atau penyimpanan lain -> analytics/vendor iklan hanya data yang diizinkan. Buat data-flow diagram yang mencantumkan lokasi penyimpanan dan third-party sharing. Jangan menulis “kami tidak mengumpulkan data” jika IP, logs, auth dan tracking ada.

## 8.3 Privacy notice spesifik AdSense

Google Publisher Policies [R11] mengharuskan kebijakan privasi mengungkap pengumpulan, penggunaan, dan pembagian data akibat pemakaian layanan Google, termasuk teknologi iklan. Cantumkan bagaimana cookie atau teknologi serupa, IP/identifier digunakan oleh Google/vendor dan pilihan pengguna sesuai konfigurasi aktual. Sertakan tautan [Bagaimana Google menggunakan data situs partner](https://policies.google.com/technologies/partner-sites) dan [Google My Ad Center](https://myadcenter.google.com/) bila relevan. Jangan pakai klausa DART lama sebagai satu-satunya disclosure, jangan menjanjikan opt-out memblokir semua iklan, jangan menyalin template tanpa memeriksa processing.

Tidak boleh mengirim data yang Google kenali sebagai PII (termasuk email, nomor akun/telepon, identitas private) ke ad requests. Cegah via query string, page_location/referrer, custom dimensions, event names/params, error URLs, chat atau DOM yang dapat menjadi sumber integrasi. Gunakan route canonical yang disanitasi; pengecualian ads dan analytics untuk auth callback, private claiming, admin, error sensitif. Uji network requests yang redacted (jangan menyimpan token).

## 8.4 Consent framework

- Klasifikasikan layanan strictly necessary, optional preferences, analytics, ads dan vendor. Evaluasi dasar pemrosesan/consent menurut wilayah; jangan memuat non-essential tracking sebelum consent yang diperlukan.
- Persyaratan Google untuk personalised ads EEA, UK dan Swiss: CMP bersertifikasi Google yang terintegrasi IAB TCF [R12]. Konfigurasi Google Privacy & Messaging atau CMP tersertifikasi lain berdasarkan traffic dan kebutuhan. Pengguna yang menolak harus tetap mendapat fungsi utama yang aman sejauh mungkin.
- Tampilkan informasi vendor, tujuan, control accept/reject/manage yang nyata dan tidak menipu. Simpan bukti preferensi minimal sesuai kewajiban. Sediakan link permanent di footer untuk membuka ulang pilihan dan menarik consent.
- Jangan menyamakan non-personalised ads dengan tanpa consent dalam semua yurisdiksi; evaluate local storage/purpose, limited ads bila tersedia dan sah. Terapkan konfigurasi yang didokumentasikan.
- Jangan membuat geolocation/age guessing yang agresif. Bila status belum diketahui, gunakan mode konservatif tanpa serving opsional hingga aturan dievaluasi.
- Test fresh visit, accept, reject, revoke, route change, consent expired, load CMP gagal; default deny untuk opsional jika status tidak diketahui.
- Jangan mengklaim CMP tersertifikasi sekadar karena banner buatan sendiri. Sertifikasi tidak otomatis berarti semua kewajiban hukum terpenuhi.

## 8.5 Perlindungan pengguna anak dan remaja

Tentukan audience berdasarkan desain, messaging, dan penggunaan nyata. “Game keluarga” bukan berarti secara otomatis semua umur atau cukup memberi checkbox 18+. Periksa kewajiban lokal dan lintas negara yang relevan, penilaian risiko desain, age-appropriate privacy, persetujuan wali bila dibutuhkan. Hindari pengumpulan data anak yang berlebihan, chat pribadi yang tak dimoderasi, sharing identitas real-world dan fitur finansial pada anak.

Google [R15] saat referensi diperiksa menyatakan TFCD/TFUA lama deprecated dan memperkenalkan TFAT untuk age treatment. Jangan menyalin parameter usang. Gunakan mekanisme site/ad-request yang didukung **produk aktual** sesuai panduan resmi dan verifikasi versi terakhir; jangan mengimplementasi GPT-specific API ke AdSense biasa tanpa dukungan. Child/teen treatment dapat memengaruhi personalisasi/restriksi iklan, tidak menghilangkan kewajiban hukum. Evaluasi sensitive categories dan default tidak opt-in kategori judi/alkohol; lebih aman menonaktifkan iklan pada area anak jika belum dapat memenuhi syarat.
- Backend eligibility jelas untuk turnamen, data profil dan fitur interaksi; jangan meminta anak mengungkap identitas/dokumen tanpa kebutuhan dan review.
- Moderasi, report dan blokir mudah ditemukan; jangan memaksa anak menyaksikan iklan/menyerahkan data untuk bermain.
- Jangan menyatakan verifikasi usia dilakukan apabila implementasi hanya self-declaration; dokumentasikan batasannya.

## 8.6 Hak pengguna dan incident privacy

Buat mekanisme kontak/permintaan akses, koreksi, penghapusan dan penarikan consent sesuai kewajiban yang berlaku. Verifikasi identitas proporsional, jangan meminta credential/OTP via support. Tetapkan owner, SLA internal, legal basis, event log redacted, workflow data store & backup, pemberitahuan jika ada dasar menolak permintaan. Rencanakan bencana dan notifikasi insiden sesuai hukum. Jangan menghapus bukti yang harus disimpan tanpa lawful retention review.

**Acceptance:** data inventory disetujui, legal text konsisten dengan network/storage nyata, hak pengguna dan kontak berfungsi, consent/age tests lulus, data private tidak masuk iklan/log publik, keputusan hukum yang belum jelas tercatat sebagai blocker fitur terkait.

---

# 9. Security engineering dan Supabase

## 9.1 Threat model sederhana

| Asset / boundary | Ancaman | Kontrol yang dievaluasi |
|---|---|---|
| Admin role dan panitia | bypass UI, akses API langsung, session takeover | server-side authz, least privilege, MFA jika tersedia, audit |
| API/database | IDOR, query abuse, injection, data leaks | validation, parameterized query, RLS/grants, response whitelist |
| OTP/auth | resend abuse, brute force, enumeration, replay | rate limit, generic errors, expired/revoke, session security |
| Room/turn | cross-room access, tampered move, fake score | ownership/member check, authoritative game server, replay protection |
| UGC | XSS, harassment, spam, PII exposure | escaping/sanitization, moderation, rate limit |
| Financial info | disclosure, fraudulent claim | restricted access, encryption where needed, idempotency, audit |
| Ads/analytics | PII leakage, invalid traffic | route deny, consent, redaction, no secret/PII in tracking |
| Secrets/deployment | key in client bundle, logs, git, leaked .env | secret management, CI scans, scoped keys, rotate with plan |
| Dependencies | known vulnerability/supply chain | lockfile, review, security audit, controlled update |
| CDN/cache | private data shared cross users | cache policy per route, auth awareness |

## 9.2 Authentication dan authorization

- UI hidden tidak cukup. Semua admin/owner operation memverifikasi authenticated user dan role server-side. Jangan menerima role dari localStorage, query parameter, hidden input atau client claim yang tidak dipercaya.
- Auth/session: validate signed token through supported SDK; issuer/audience/expiry bila relevant; refresh/revoke; prefer provider-managed password/OTP. Logout menghapus sesi alat/client yang relevan; session refresh tidak melipatgandakan subscriptions.
- OTP/email: short valid TTL sesuai provider, limited resend, rate limit per identity/IP/session dengan privasi dan fairness, retry cap, generic account-existence response, tidak log OTP, hindari unlimited resend. Gunakan test account dan mocked mail di staging.
- Password/owner key yang hardcoded di front-end harus dihilangkan bila ditemukan. Jika bocor, treat as incident; rotate setelah koordinasi pemilik dan audit. MFA untuk admin bila feasible; recovery workflow aman.
- Setiap objek private wajib ownership/membership authorization; jangan sekadar asumsikan ID sulit ditebak. Authorized user A tidak boleh baca/mengubah data user B. Server-side role matrix disimpan.
- Cookie auth memerlukan CSRF protection untuk operasi state-changing; Secure/HttpOnly dan SameSite sesuai cross-origin flow. Token pada client harus sesuai threat model; jangan menyimpan privileged key.

## 9.3 RLS, grants dan database schema

Supabase [R24/R25] menyediakan Data API dengan publishable/anon key; key publik memang dapat digunakan client dan bukan cara membatasi akses. Secret/service_role dapat bypass RLS, harus server-only. RLS plus grants, server-side service-role authorization, function/view/security definer permissions, storage dan realtime policy membentuk pertahanan bersama.

1. Inventory exposed tables/views/functions/buckets. Terapkan RLS pada tabel yang exposed dengan policy least privilege. Audit tabel lama yang belum RLS, policy `using (true)`/broad permissions, role grants. Jangan menonaktifkan RLS untuk memperbaiki bug.
2. Tentukan akses per operasi SELECT/INSERT/UPDATE/DELETE, bukan hanya select. `WITH CHECK` menjaga record baru/update tetap milik actor. Gunakan server-generated identity dan constraints. Hindari anon write terhadap hasil/role.
3. Security-definer functions hati-hati, search_path fixed dan execute dibatasi; views tidak boleh membypass RLS tanpa sengaja. Periksa storage bucket public/private; signed URLs scoped dan expiry wajar.
4. Secret/service_role credentials tidak di browser bundle, VITE_/NEXT_PUBLIC_ prefix, sample .env, commit, telemetry. Gunakan server environment dan scoped permissions. Public anon key boleh client dengan RLS benar.
5. Realtime: membership authorization tiap channel/event; evaluate private channels, broadcast/presence dan Postgres Changes exposure. Jangan publish semua table sensitif ke replication. Dokumentasi Supabase memiliki batas tertentu pada event DELETE; jangan asumsikan RLS melindungi semua metadata/event.
6. Index kolom yang digunakan RLS/query relation (ukur query plan, write impact). Hindari cross-table policy recursion/expensive queries; jangan melonggarkan authz untuk performa.
7. Schema migrations additively jika mungkin, reviewed SQL, staging fixtures, backup. Jangan menggunakan nama tabel/kolom asumsi dari dokumen ini.

### Contoh konseptual RLS (BUKAN SQL produksi)

```sql
-- EXAMPLE ONLY: sesuaikan schema, kolom, grants, dan akses aktual.
-- Misal private_profile.user_id dibangun dari auth.users, bukan input bebas.
alter table public.private_profile enable row level security;

create policy "profile_select_self"
on public.private_profile for select to authenticated
using ((select auth.uid()) = user_id);

create policy "profile_update_self"
on public.private_profile for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
```

Jangan jalankan sampai schema benar, policy existing dilihat, privileges kolom sensitif dibatasi dan test negatif tersedia. RLS baris bukan pembatas kolom admin fields; pisahkan kolom yang tidak boleh update atau gunakan API/column grants. Profile publik sebaiknya exposure minimal, bukan dump private row. Admin bypass hanya melalui operation terotorisasi.

### Role × operation test matrix (sesuaikan fitur)

| Operation | Guest | Pemain sendiri | Pemain lain | Host room | Admin |
|---|---|---|---|---|---|
| baca public content | allow | allow | allow | allow | allow |
| baca private profile | deny | sesuai own | deny | deny | hanya jika perlu/terotorisasi |
| create/join room | sesuai rule | sesuai rule | sesuai rule | sesuai rule | tidak otomatis bypass |
| lihat private room state | hanya member jika guest allowed | member saja | deny bila bukan member | own room | scoped support role |
| publish result/score | deny direct | deny direct score tampering | deny | deny direct tampering | audited correction saja jika ada |
| claim hadiah | deny bila tidak eligible | pemenang yang sah | deny | deny | review scoped |
| read data rekening | deny | data sendiri jika perlu | deny | deny | panitia scoped |
| modify roles | deny | deny | deny | deny | restricted admin workflow |
| moderate UGC | report saja | report | report | room-specific action | authorized moderator |
| baca logs internal | deny | deny | deny | deny | redacted privileged access |

Buat tests mencoba access direct menggunakan akun fixture berbeda, bukan hanya navigasi UI. Periksa baik API application maupun Supabase Data API menggunakan environment test.

## 9.4 API validation dan browser security

- Schema validation semua input, ukuran payload, path/query sanitization, enum game/action, integer bounds, server-generated timestamps/IDs bila diperlukan; parameterized SQL dan safe ORM. Tolak payload malformed dengan status yang benar, jangan echo raw sensitive data.
- UGC render menggunakan escaping default framework. Jika rich text perlu, sanitasi allowlist; jangan set innerHTML terhadap username/chat. Safe links dan scheme. CSP defense in depth, bukan pengganti escaping.
- CSP: inventory origin nyata, mulai Report-Only bila dibutuhkan, tinjau report, gunakan nonce/hash untuk script sesuai stack. Integrasi Ads/CMP perlu domain/style/frame/connect resmi berdasarkan requests dan dokumentasi terbaru. Jangan menerapkan wildcard global atau 'unsafe-eval' tanpa justifikasi; jangan memblokir semua iklan dengan policy yang salah. Redact CSP reports yang membawa URL sensitif.
- HTTPS/WSS; HSTS setelah memastikan HTTPS/subdomain yang dimaksud siap; frame-ancestors untuk mencegah clickjacking kecuali embedding diperlukan; nosniff dan Referrer-Policy yang sesuai; policy permissions minim. Jangan memblokir iframe resmi jika dibutuhkan untuk iklan/CMP.
- CORS allowlist origin nyata; bukan mekanisme auth. Validate WebSocket origin dan auth handshake. Reauth/close jika expired/revoked sesuai protokol.
- Endpoint rate limits sesuai jenis, idempotency key untuk mutasi yang bisa retry (hasil/claim), anti replay, server time. Jangan membuat denial-of-service tidak sengaja bagi NAT/shared IP; uji burst pemain normal.
- Upload feedback/avatars jika ada: size/type/content checks, malware handling sesuai kebutuhan, storage private/default dan safe filename; jangan publish raw file tak tervalidasi.
- Error client informatif tanpa stacktrace/secret; server logs teredaksi, correlation ID internal.
- Secrets scanner dan dependency review pada PR; bila key nyata bocor di Git history, rotate dengan cutover aman, bukan cuma hapus file. Jangan menjalankan destructive history rewrite tanpa izin.

## 9.5 Admin UI dan data finansial

Pisahkan modul admin dari initial public bundle jika masuk akal untuk UX/performance. Yang paling penting: jangan kirim private data dari server ke non-admin dalam HTML, JSON, state hydration atau JS constants. Admin route server-auth atau guard plus protected API; role minimal. Form payout/claim tidak boleh ter-render dengan data asli sebelum authorization. Akses data keuangan audited, mask default, selective reveal sesuai kebutuhan, jangan export bulk tanpa otorisasi. Log admin tidak merekam OTP, bank account lengkap, tokens.
- Uji request non-admin ke API langsung dan view source; hasil harus deny. Hapus string UI publik yang tidak relevan, tetapi jangan menilai kebocoran hanya dari label.
- Admin no ads dan no public sitemap. Data no-store pada response sensitif; cache CDN checked.

**Acceptance security:** role matrix tests sesuai baseline, akses silang gagal, privileged keys tidak ada client build/log, CSP/CORS tested, authorization backend, backup tersedia sebelum migration. Security issue P0 yang belum terselesaikan memblokir fitur terkait dan pengajuan jika material. Jangan rollback ke policy insecure; disable endpoint atau restore safe version.

---

# 10. Multiplayer, Realtime, integritas permainan dan kamus

## 10.1 Game lifecycle (konseptual)

```mermaid
stateDiagram-v2
    [*] --> Waiting
    Waiting --> Active: Start sesuai rule
    Waiting --> Closed: Expired atau cancel
    Active --> Paused: Disconnect jika rule mengizinkan
    Paused --> Active: Rejoin valid + resync
    Paused --> Finished: Timeout sesuai rule
    Active --> Finished: Win/draw/end legal
    Finished --> Closed: Retention cleanup
    Closed --> [*]
```

State transition harus berdasarkan game masing-masing dan backend jika online. Jangan memaksakan pause/host transfer untuk semua games. Aturan timeout, draw, kemenangan, room capacity, spectator, invitation perlu tercatat.

### Event contract (contoh, bukan format wajib)

```json
{
  "type": "player_action",
  "roomRef": "opaque-room-ref",
  "actionId": "unique-action-id",
  "expectedStateVersion": 12,
  "payload": { "kind": "legal-move-placeholder" }
}
```

Server mengidentifikasi player dari session yang valid; jangan percaya author/client role di payload. Validate room membership, turn, legal action, state version, bounds, time window. Return ack dengan state version dan error code bila gagal. Idempotency actionId sesuai scope match/player, handle retry without duplicate score. On stale state, client resync snapshot aman. Jangan mengirim hidden card/deck/opponent secret state ke pemain yang tidak berhak.

## 10.2 Reconnect, consistency dan abuse

- Connection lifecycle: connect sekali per scope yang diperlukan; unsubscribe on leave, detach listeners, abort inflight on route change; close socket jika role revoked.
- Reconnect bounded exponential backoff+jitter; session/room eligibility, heartbeat yang wajar, no reconnect storm saat backend mati. Online/offline UI.
- Authoritative timer server atau sumber yang disepakati; client clock untuk tampilan saja jika fairness penting. Timestamp bukan satu-satunya anti-cheat.
- Serialize turn transitions/transactions atau lock/optimistic version sesuai model. Race dua aksi, duplicate dan late message harus tidak menghasilkan dua pemenang.
- Host disconnection: keputusan untuk pause, transfer host, cancel atau end; jangan auto-handover privilege finansial/admin. Gunakan rule game dan notifikasi.
- Disconnect saat event finish, tab reload, room full, invalid code, expired invite, browser back, empty player, multiple tabs; testing fixture.
- Match result/leaderboard: score server-computed untuk online; offline score tidak otomatis trusted kompetisi. Audit corrections dengan reason; jangan membiarkan client mengirim arbitrary rank.
- Randomness: gunakan algoritma yang cocok kebutuhan game; jangan klaim cryptographically fair/verified seed tanpa desain, bukti dan threat model. Jangan bocorkan hidden RNG state yang memungkinkan prediction. Untuk turnamen, aturan fairness harus dapat dijelaskan dan diaudit.
- Jangan memaksa login semua game jika guest/local sudah layak; halaman guide tetap accessible.

## 10.3 Sambung Kata: data quality, provenance dan akses database

Konteks pemilik: batch sebelumnya menggunakan CSV kata, sebagian kata informal awalan “ng”, target 3–24 huruf alfabet dan potensi import invalid/kolom tidak sesuai. Ini perlu diintegrasikan sebagai audit terpisah, bukan menyamakan seluruh dataset sebagai KBBI.

1. Inspect schema/tabel aktual dan validator game. Jangan menambah kolom `categoryLabels`, `isSlang`, `isProperNoun`, `isOffensive` hanya karena CSV lama memiliki kolom; perubahan schema harus disetujui.
2. Tentukan normalisasi kanonis sesuai aturan: trim, casefold/lowercase bila diinginkan, karakter yang diizinkan, batas 3–24 bila memang aturan produk. Validasi data Unicode, aksen, tanda hubung, spasi dan kata non-ASCII sesuai aturan bahasa yang disepakati; jangan diam-diam mengubah gameplay.
3. Deduplikasi berdasarkan normalized key; periksa existing words, bukan hanya batch baru. Import idempotent: gunakan staging/validasi dan unique constraint yang sesuai setelah periksa konflik.
4. Pisahkan sumber resmi, kata informal/slang dan kata yang tidak dapat diverifikasi sesuai kebijakan game. Jangan menandai kata “ngambil” dan semua bentuk informal sebagai KBBI resmi tanpa bukti. Jika mengklaim kamus KBBI, verifikasi cara penggunaan data, hak redistribusi/komersial, ketentuan dan versi sumber. Jangan scrape kamus tanpa izin; gunakan data berlisensi.
5. Buat dataset provenance: source, license, version, import date, validation rule, approval. Moderasi pertimbangkan ambiguitas konteks bahasa Indonesia; jangan menganggap setiap kata kasar otomatis konten game melanggar, tetapi jangan menggunakannya dalam public guide/UGC tanpa evaluasi.
6. Lakukan dry-run: headers harus sama dengan target columns, encoding UTF-8, jumlah total, accepted, duplicate, invalid dan conflict, contoh rejected yang aman. Jangan truncate dictionary atau replace existing tanpa backup.
7. Query validation: use indexed exact normalized lookup; gunakan cache/batch hanya jika kebutuhan terukur, invalidation setelah update dictionary. Jangan fetch seluruh puluhan ribu kata ke setiap tab pada setiap mount jika tidak perlu. Untuk offline game, bundle/index dictionary version legal bila sesuai kebutuhan ukuran dan lisensi, lalu lazy load.
8. Anti-cheat: online server verifikasi chain word, duplicate in match, timeout dan dictionary version; client validation membantu UX tapi bukan source of truth.
9. Aturan sengketa: pemain bisa report word, admin/editor review dengan sumber, version change terkontrol, tidak mengubah hasil turnamen retroaktif sembarangan.

### CSV import QA

| Test | Expected |
|---|---|
| header mismatch | ditolak jelas sebelum mutasi data |
| kata kosong/panjang invalid | rejected dengan nomor baris |
| uppercase/whitespace | normalisasi konsisten atau reject sesuai kontrak |
| duplikasi internal batch/existing | tidak menambah duplikat |
| informal word | klasifikasi sesuai aturan, tidak diklaim resmi palsu |
| failed partial import | transaksi/rekonsiliasi jelas, tidak korup |
| valid word lookup | indexed result tepat |
| dua import bersamaan | constraint/transaction menjaga integritas |
| version changes | cache invalidated secara aman |

**Acceptance:** online state/score tidak dapat dipalsukan via client normal, room lifecycle tested, reconnect tidak menggandakan subscriptions/results, validasi kamus sesuai aturan nyata, lisensi data dan import backup tercatat; fitur solo/local tidak regresi.

---

# 11. Moderasi UGC dan keamanan komunitas

Google menganggap publisher bertanggung jawab atas UGC di halaman tempat kode iklan muncul [R10]. Nama pemain, nama room, profil, komentar, leaderboard dan chat dapat termasuk UGC. Jangan mengasumsikan chat tersedia; audit dulu.

| Surface | Risiko | Baseline mitigasi |
|---|---|---|
| Username/display | ujaran kebencian, vulgar, impersonation, PII | validation, max length, safe render, report/rename |
| Nama room publik | spam/harassment | filter + moderation, visibility controls |
| Chat bila ada | pelecehan, grooming, spam, sharing PII | safe default, rate limit, report/mute/block, access authorization |
| Leaderboard | vulgar names, cheat, data exposure | sanitized display alias, integrity and report |
| Feedback | abusive text, attachments | private support queue, validation, permissions |
| Turnamen | dispute, impersonation, financial solicitation | verified rules, organizer role, report, payment privacy |
| Public comments jika ada | spam links, illegal content | moderation queue, disabled if resources unavailable |

### Workflow moderasi

1. Tampilkan community rules sebelum interaksi jika sesuai; jangan agresif menampilkan modal pada setiap kunjungan.
2. Normalize text untuk pemeriksaan (Unicode/whitespace sesuai kebutuhan), filter high-confidence abusive patterns dan batas panjang. Filter otomatis dapat false positive; tidak cukup sendirian. Simpan teks minimum yang relevan sesuai privacy.
3. Escape output untuk mencegah XSS. URL detection/rate limit, limit repeated room creation/spam.
4. Report affordance mudah, categories, reason optional, reporter protection; moderasi review dengan context, priority untuk ancaman/keselamatan/PII.
5. Action scoped: hide/remove, rename, mute, warn, kick, ban; log reviewer dan alasan, appeal/support, expiry bila applicable. Jangan auto-ban berdasarkan satu kata ambiguous tanpa review.
6. Admin moderation queue tidak publik/beriklan; least privilege, redacted PII. Owner tetapkan siapa menangani dan SOP waktu tanggap.
7. Jika tidak sanggup moderation UGC, disable public exposure atau buat limited controlled experience yang nyata, nonaktifkan ads pada UGC surfaces. Tidak perlu menambah fitur chat demi “traffic”.
8. Hindari memotivasi pemain membuat username ofensif melalui sistem hadiah. Safety untuk anak perlu default yang lebih protektif.

**Test:** report fixture dapat diterima moderator, akses antar room ditolak, XSS test payload menjadi teks aman, mute/ban dipatuhi server, flag false positive dapat direview, ads blocked on private/UGC route. Jangan menyimpan contoh konten sensitif asli dalam public repo.

---

# 12. UX, desain dan aksesibilitas

## 12.1 User journeys yang benar-benar dibutuhkan

| Journey | Expected outcome |
|---|---|
| Pengunjung baru | tahu Meja Main itu apa, melihat game, masuk detail/main tanpa kebingungan |
| Cari panduan | panduan ditemukan dari kartu/game, rules jelas tanpa login |
| Main solo/local (bila ada) | tidak diwajibkan membuat room/auth tanpa kebutuhan |
| Host online | memilih game/mode, create room, invite, tahu waiting status |
| Join pemain | masukkan kode, validasi jelas, tidak join room salah |
| Reconnect | kembali ke game atau mendapatkan alasan dan pilihan yang benar |
| Selesai bermain | hasil, rematch/exit jelas, tidak dipaksa klik iklan |
| Pengguna butuh bantuan | troubleshooting + kontak berfungsi |
| Privacy preferences | memilih/mengubah pilihan tanpa dark pattern |
| Menolak consent | akses core gameplay tetap berjalan sejauh mungkin |

- Fokus visual: game dan konten, bukan CTA duplikat. Header tidak penuh tombol server; pertahankan quick access yang penting bagi returning player.
- Tombol “Main”, “Buat Room”, “Gabung” dibedakan secara visual; iklan tidak menyamar sebagai kontrol. Game loading diberi skeleton/message sesuai waktu, retry terbatas; hindari modal menutupi layar saat first visit kecuali consent/notice yang perlu.
- Error messages actionable dan aman, mis. kode tidak valid/room penuh/expired; jangan tampilkan API token/stack.
- Keyboard/gamepad/touch sesuai mode. Tangani orientation, viewport safe area, resize, fullscreen exit dan virtual keyboard.
- Use responsive layout: test 320/360/390/768/1024/1440px dan tampilan berbeda, landscape mobile, zoom 200%, reduced motion. Ini ukuran sampling internal, bukan syarat Google. Pastikan kontrol tidak tertutup sticky bar/consent/ads.
- Gunakan satu design system existing, consistency spacing, visual distinction, brand originality; jangan redesign total jika tidak perlu.

## 12.2 Aksesibilitas (target internal WCAG 2.2 AA sejauh relevan [R30])

- Semantic headings/landmarks, button untuk action, anchor untuk navigation, input label, accessible name/role/state, visible focus dan tab sequence.
- Keyboard: menu, dialog, form, CTA, gameplay controls yang feasible; trap focus pada modal secara tepat dan restore focus saat close; Escape untuk dismiss bila sesuai. Jangan memakai tabindex positif tanpa alasan.
- Kontras teks normal target >=4,5:1 dan teks besar >=3:1 sesuai WCAG AA, gunakan icon/pattern/text juga untuk status/warna, terutama game kartu dan memori. Jangan mengandalkan warna saja.
- Screen reader announcements terukur (live region untuk hasil/turn penting, bukan semua tick timer). Canvas/game visual berikan DOM alternatif yang bermakna atau kontrol/label jika feasible; dokumentasikan bagian yang belum accessible.
- Reduced motion, pause/disable animasi non-essential, hindari flashing, control musik/SFX terpisah, visual alternative untuk game pola/nada.
- Touch targets dan spacing memadai (target internal 44px bila memungkinkan), no horizontal scroll pada konten umum. Papan game mungkin memerlukan zoom/scroll terkontrol dengan petunjuk; jangan memaksa destructive zoom lock.
- Form error diumumkan, label jelas, privacy dan TOS dapat dibuka keyboard. Consent tidak menyembunyikan reject atau menipu.
- Konten/image alt relevan; decorative images empty alt. Captions tidak mengulang filler.
- Uji automated axe/Lighthouse plus manual keyboard, screen reader sampel, color-blind simulation. Automated accessibility score bukan bukti WCAG penuh.

**Acceptance:** seluruh critical journeys bisa diselesaikan di desktop dan HP, tidak ada accidental ad click design, critical keyboard/contrast/modal issues ditangani, hasil manual test disimpan dengan viewport/device.

---

# 13. Performance engineering dan Core Web Vitals

## 13.1 Metrik dan target internal

| Metrik | Target referensi baik | Cara ukur |
|---|---|---|
| LCP | <= 2,5 detik | field p75, mobile/desktop terpisah; lab diagnosis |
| INP | <= 200 ms | field p75, interaksi nyata, lab trace |
| CLS | <= 0,1 | field p75, layout shifts sepanjang sesi |
| TTFB, JS bundle, memory | baseline + budget setelah ukur | navigation timing, build stats, profiler |
| Game startup | target berdasarkan baseline mode | cold/warm test |
| Move/ack latency | target p95 berdasarkan protokol dan jaringan | telemetry redacted, staging load |
| Reconnect | threshold sesuai rule game | scripted disconnect recovery |
| Error & crash | baseline trend, no P0 | logs/RUM |
| API/DB latency | p50/p95, queries per action | backend instrumentation |

CWV thresholds [R20] adalah target pengalaman web, bukan syarat angka AdSense. PageSpeed/Lighthouse lab score bervariasi; skor >85 bisa internal aspiration, bukan hard gate resmi. Field data mungkin tidak cukup untuk domain kecil; laporkan insufficient data dan gunakan lab + RUM yang sesuai consent, jangan mengarang field metric.

## 13.2 Optimasi berdasarkan bottleneck

| Bottleneck | Tindakan | Validasi |
|---|---|---|
| Hero besar | responsive srcset/sizes, WebP/AVIF jika cocok, dimensi, preload hanya LCP jika tepat | LCP trace, visual quality |
| JS seluruh game ikut homepage | route/module code splitting, defer game engine sampai dibutuhkan, tree-shake sesuai bundler | bundle diff, initial load |
| Banyak request awal | pisahkan content dari backend cold state, cache registry dan public content | network waterfall |
| Long tasks/game logic | batch/render scheduling, memoize bila profil mendukung, worker jika bernilai | INP/trace, correctness |
| Event listener leak | cleanup timers/socket/subscriptions on unmount | heap/connection count repeated |
| Canvas/images/fonts | ukuran tetap/aspect-ratio, font fallback, atlas/assets optimasi | CLS, FPS, memory |
| CSS/layout thrashing | simplify DOM, avoid forced sync layouts, resize throttling | profiler |
| Ads loader | async vendor supported, reserve layout, no reload spam, load only eligible | CLS/consent tests |
| Realtime high fan-out | minimal event payload, throttling sesuai gameplay, server validation | load test and latency |
| Kamus besar | indexed lookup/cache, lazy loading/version | memory/query metrics |
| Slow DB | analyze queries/index, pool and pagination | p95 latency/CPU |
| Service worker lama | versioned caches/update strategy; never cache private or ad responses | upgrade and logout test |

Tentukan budget build berdasarkan baseline (mis. tidak ada kenaikan initial JS >10% tanpa justifikasi); angka internal ditetapkan setelah mengukur, jangan mengorbankan kualitas gambar/game atau aksesibilitas. Hindari lazy-load elemen LCP, avoid preload all assets. Cache header per type dan CDN behavior. Jangan menggunakan caching untuk memanipulasi impression atau menyimpan iklan/cookie responses.

## 13.3 Profiling dan benchmark reproducibility

Jalankan beberapa run per route pada kondisi yang dicatat (browser, viewport, jaringan, device emulation, cold/warm cache, build SHA, ads on/off, backend warm/idle). Simpan median/range, trace dan perubahan. Jangan load-test production atau mengklik iklan live. Uji navigasi berulang 20 kali di staging sebagai sample internal: sockets/listeners/memory tidak tumbuh tak terkendali; pilih sample lebih besar jika perlu. Test data-saver/slow 4G dan low-end mobile realistis. Catat third-party impact terpisah, measurement error, field availability.

---

# 14. Monetisasi AdSense yang aman dan bisa dikontrol

## 14.1 Tahap verifikasi berbeda dari tahap serving

Google [R05/R07] menyediakan metode verifikasi site ownership melalui ad code, ads.txt atau meta tag sesuai dashboard; bantuan troubleshooting juga menjelaskan kemungkinan verifikasi Search Console. Gunakan metode **yang tersedia pada akun aktual**, jangan membuat Publisher ID atau meta token dummy menjadi production. Pemilik harus eligible (pemohon AdSense minimal 18 atau wali sesuai mekanisme Google [R01]), memiliki akses dan konten milik sendiri. Jangan buat akun baru untuk melompati restriction/riwayat penolakan. Selesaikan identity/payment/account steps yang memang ditampilkan dashboard (data dimasukkan oleh pemilik, bukan disimpan repo).

Serving hanya setelah situs berstatus Ready. Jika verifikasi membutuhkan script, pasang persis snippet dashboard pada halaman publik yang dipersyaratkan; jangan sekaligus mengaktifkan slots/Auto ads sebelum review. Pisahkan state VERIFICATION dari monetizationEnabled. Jangan memasang script di private/financial/admin tanpa kebutuhan.

Contoh ilustrasi snippet (placeholder, tidak untuk production sampai diisi dari dashboard):

```html
<script async
  src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-XXXXXXXXXXXXXXXX"
  crossorigin="anonymous"></script>
```

Untuk meta ownership gunakan token/verifikasi yang diberikan Google, bukan contoh buatan. Jangan memodifikasi official ad code di luar API yang diizinkan. Check root response/raw/rendered, browser consent, network, SSL, crawler, dan perbedaan primary domain. Ingat Auto ads dapat menyisipkan unit meski manual component tidak dirender: konfigurasi dashboard atau tidak load script pada routes noneligible.

## 14.2 ads.txt dengan Publisher ID asli

ads.txt sangat direkomendasikan [R06], bukan kriteria wajib universal yang menjamin approval. Ambil exact line dari akun.

```text
google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0
```

- Tempatkan /ads.txt pada root canonical host sesuai panduan Google; 200, text/plain, isi plain text, bukan HTML fallback, cache update wajar.
- Publisher ID harus tepat dengan akun. Jika memakai authorized sellers lain, deklarasi sesuai kontrak nyata; jangan menambah seller tidak dikenal.
- Cek HTTP/HTTPS, redirect yang didukung, robots rules, CDN, saat backend idle. Verifikasi status di dashboard; update dapat memerlukan waktu.
- Jangan menganggap ads.txt not found/unauthorized selalu penyebab low value. Pisahkan ownership/ads.txt status dari policy review dan site Ready.

## 14.3 Global Ads Manager (specifikasi abstrak)

**Default deny.** Satu pengendali state ads yang digunakan seluruh aplikasi dan route registry. Jangan embed Adsense loader berkali-kali, jangan me-trigger request saat tiap move/timer/score update.

State yang perlu dibedakan:
- environment (local/test/staging/prod),
- ownership verification enabled,
- site ready confirmed oleh pemilik (manual config yang auditable),
- global serving feature flag / emergency kill switch,
- route classification dan editorial approval,
- gameplay active/paused status,
- consent & age treatment sesuai produk/law,
- ads product eligible (AFC atau H5 jika diterima),
- script loader lifecycle, slot unique identity per legitimate page view,
- network/adblock/no-fill/error (game tetap berjalan).

Contoh pseudocode kebijakan (bukan kode integrasi vendor; jangan copy production sebelum mapping):

```ts
function allowContentAds(context: AdsContext): boolean {
  return context.environment === "production"
    && context.siteReadyConfirmed === true
    && context.globalServingEnabled === true
    && context.routeClass === "PUBLIC_CONTENT"
    && context.routeInAllowlist === true
    && context.contentReviewPassed === true
    && context.gameplayActive === false
    && context.containsPrivateOrUnmoderatedUGC === false
    && context.consentAndAgePolicyAllowsRequest === true;
}
```

ConsentAndAgePolicyAllowsRequest harus dihitung dari CMP, aturan wilayah/usia dan dokumentasi produk nyata; tidak berarti semua orang harus setujui personalisasi. Pada unknown, kegagalan atau kill switch, jangan request ads. Verifikasi kepemilikan bukan fungsi ini. Route change/game start harus menghentikan slot baru, bereskan slot UI sesuai API resmi, tidak langsung reload atau artificially refresh. Gunakan idempotent script loading (single shared promise/lifecycle) dan mekanisme SPA vendor yang didukung. Jangan memanggil adsbygoogle.push berulang untuk slot yang sama atau recycle unit untuk membuat impression palsu. Ads error atau no-fill harus graceful tanpa mengganggu gameplay/score.

### Environment proposal

| Config concept | Local/staging | Production sebelum Ready | Production setelah Ready |
|---|---|---|---|
| ADS_SERVING_ENABLED | false | false | opt-in pemilik |
| ADS_VERIFICATION | off/mock jika sesuai | metode dashboard | pertahankan jika diperlukan |
| ADS_CLIENT_ID | tidak produksi requests | official ID bila required | official ID |
| ADS_ELIGIBLE_ROUTES | empty/mock | serving off | whitelist explicit |
| H5_ENABLED | false/test resmi | false | hanya approved |
| CONSENT | fixtures/no real tracking | actual configured | actual |
| emergency kill switch | test | tested | accessible owner |

Nama di atas bersifat proposal, bukan nama env yang telah ada. Public publisher ID berbeda dari secret; hindari keys rahasia dalam frontend config. Simpan change history. Kill switch harus efektif terhadap Auto Ads/dashboard, cache/build dan manual slots; uji end-to-end setelah flag off, bukan hanya CSS hide.

## 14.4 Matriks placement awal (internal conservative policy)

| Surface | Content Ads awal | Alasan / kontrol |
|---|---|---|
| Homepage dengan konten relevan | boleh kondisional | fokus user; tidak dekat CTA game |
| Katalog informatif | boleh kondisional | hindari grid ads menyerupai kartu game |
| Detail game informatif, bukan gameplay | boleh kondisional | CTA jelas, konten lebih bernilai dari iklan |
| Panduan/artikel asli | boleh kondisional | in-content placement wajar, tidak berlebihan |
| About/contact/legal/help | off dahulu | utility/akses informasi, bukan monetisasi utama |
| Arena permainan aktif | off seluruhnya dahulu | klik cepat/touch, fokus permainan |
| Lobby/loading/waiting | off | navigasi/behavioral screen tanpa konten memadai |
| Fullscreen game | off | mengganggu kontrol |
| End game minimal/result | off dahulu | sparse screen; H5 berbeda jika eligible |
| Chat/UGC unmoderated/private communications | off | privacy, UGC, policy |
| Login, OTP, auth callback | off | sensitive/behavioral |
| Profile dan account settings | off | private |
| Turnamen berhadiah/claim | off | policy & financial privacy |
| Admin/API | off | private |
| 404/503/thank-you/empty state | off | tanpa publisher content |
| Staging/test/bot | off/mocks resmi | hindari invalid impressions |

Google melarang Google-served ads pada layar tanpa publisher content bernilai, under construction, untuk alert/navigation/behavioral purposes dan lebih banyak paid promotional material daripada publisher content [R02/R09]. Jangan menyisipkan forced interstitial AFC di jalur Play; pengguna harus dapat membedakan iklan dari kontrol. Untuk content ads dekat game, rekomendasi Google sangat kuat: 150px atau hilangkan iklan [R08]. Jarak bukan jaminan, game klik cepat/mobile mungkin perlu lebih jauh. Default arena tanpa ads lebih aman.

### Layout tests

- Sediakan ruang reserved sesuai slot/responsive rules sebelum load untuk minim CLS; jangan memberi click overlay, z-index menutupi game, sticky anchor menghalangi kontrol/consent, ads yang disamarkan sebagai CTA atau tombol download.
- No text “dukung kami klik iklan”, panah, hadiah klik, forced navigasi iklan, auto-refresh. Gunakan label yang diizinkan sesuai Google bila menambahkan label iklan, jangan label menyesatkan.
- Cek 320–1440px + landscape, scroll, fullscreen, zoom, soft keyboard, modal, back, adblock, no-fill, slow network, CMP. Iklan tidak boleh memenuhi layar yang tidak punya konten utama.
- Penggunaan Auto Ads: audit page exclusions dan formats (anchor, vignette, overlay, in-page), matikan Auto Ads sebagai default awal sampai route gating/placement tervalidasi. Exclude arena/admin/auth/room; jangan bergantung pada URL jika mode ada dalam satu path. Pilih manual allowlist bila perlu. Test route changes dan inherited scripts.
- Jangan klik iklan sendiri untuk test; gunakan mode test resmi jika tersedia, dummy slot/mock tanpa real requests untuk otomatisasi. Jangan menjalankan load test, screenshot loops, QA bots dengan live ads. Adblock testing hanya memastikan app tetap usable, bukan memaksa bypass.

## 14.5 Invalid traffic prevention

Google [R14] melarang impression/click yang dibuat secara artifisial dan invalid activity termasuk accidental clicks. Pemilik bertanggung jawab terhadap traffic. Tidak boleh bot, click exchange, paid click scheme, forced refresh, deceptive links, auto case testing live ads. Trafik berbayar sah harus dinilai sumber/kualitas, bukan dijadikan cara memenuhi target fiktif.
- Audit referral/source/campaign, volume spikes, suspicious repeated routes tanpa mengumpulkan PII berlebihan. Jangan menyimpan atau membuat tracker klik ad kreatif yang melanggar kebijakan; gunakan laporan resmi AdSense/analytics yang sah.
- Security rate limits melindungi API tanpa memblokir crawler legit secara blanket. Hindari me-load ad pada request otomatis, monitoring, previews, local QA.
- Jika traffic anomaly, gunakan kill switch/disable affected placements, investigasi sumber, dokumentasikan bukti agregat, hentikan kampanye meragukan, ikuti kanal Google jika diperlukan. Jangan menghapus data audit atau berulang kali reapply untuk bypass.

## 14.6 H5 Games Ads / Ad Placement API (P3)

Google H5 Games Ads by-application [R16], perlu akun approved dan eligibility; tidak menjamin akses atau RPM/eCPM. Sebelum integrasi, pemilik cek portal/form dan produk yang tersedia. Jangan memanggil API H5 produksi tanpa persetujuan dan setup.
- H5 ad placement API mendukung interstitial/rewarded [R17A]. Gunakan documented ad breaks natural (mis. jeda antar ronde), bukan ketika pemain sedang memilih aksi atau timer kompetisi aktif.
- Interstitial: game pause secara aman bila diperlukan, preserve state, resume saat break selesai/skip/no-fill/error. Multiplayer harus menghindari merugikan pemain lain; konservatif jangan gunakan mid-match, pertimbangkan single-player atau between matches.
- Rewarded: pilihan sukarela dan jelas, reward yang diizinkan dan non-monetary sesuai kebijakan, jangan beri hadiah untuk klik iklan. Jangan memberikan keunggulan unfair pada ranked/turnamen. Pemberian reward hanya berdasarkan callback completion yang didokumentasikan, idempotent dan no double reward. User bisa decline dan tetap menggunakan fungsi pokok.
- Consent/age treatment tetap berlaku; baca kebijakan H5 dan format produk terkini. Jangan memuat tag ganda AFC/H5 yang konflik tanpa dokumentasi.
- Mock/test official: callbacks ad available/unavailable, before/after, skip, completion, repeated callback, timeout fallback, lost focus, reconnect. No real ad requests dalam test otomatis. Jangan menjanjikan “nyawa gratis” hingga produk dan rules memungkinkan.
- Availability dan penghasilan adalah hipotesis. Hitung setelah data actual; tidak menggunakan asumsi RPM fantastis.

**Acceptance monetisasi sebelum Ready:** official verification dipilih pemilik, root ads.txt benar jika digunakan, serving OFF, semua deny routes tested, CMP/privacy dipersiapkan. **Setelah Ready:** manual limited rollout, consent/age verified, no critical UX/privacy/invalid traffic, policy center monitored, kill switch tested.

---

# 15. Analytics, monitoring, traffic dan incident response

## 15.1 Measurement plan (privacy by design)

Gunakan analytics yang sudah ada atau tool baru hanya jika benefit/cost/legal disetujui. Jangan jadikan fingerprinting atau collect user email sebagai convenience.

| Event contoh | Tujuan | Parameter boleh (minimal, contoh) | Jangan kirim |
|---|---|---|---|
| page_view | distribusi halaman | route template, public slug, locale | full URL token/email/room code |
| game_open | use case | public game ID, mode | private match state |
| game_start/end | funnel, reliability | game ID, mode, outcome category, duration bucket | actual private score/name jika tak perlu |
| room_create/join_success | multiplayer reliability | game ID, result category | raw invite code/user ID/email |
| reconnect_attempt/result | debugging | error category, retry bucket | session token/payload |
| guide_view | content usefulness | public slug | personal query |
| help_open/report_submitted | support | category | message body/report PII |
| client_error | issue resolution | sanitized error code, build version, route class | stack with secret/full URL |
| consent_changed | consent audit (minimal) | state/time/version as allowed | excessive identifiers |
| ad_eligible_state | internal troubleshooting | reason category, route class | ad identifiers/private user data |

Hindari custom tracking click iklan yang tidak didokumentasikan; gunakan report official AdSense. Analytics optional tunduk consent; security/operational logs tetap minim dan berbasis kebutuhan serta lawful basis. Jangan menambah impression via monitoring.

## 15.2 Operational metrics

- Frontend: page availability, JS exceptions, resource load fail, CWV, game startup, input responsiveness.
- Backend: requests error rate & p95, process memory/CPU, WebSocket active/disconnect/reconnect, room lifecycle, queue depth, stale cleanup, cold starts.
- DB: query latency, pool saturation, lock/wait, slow queries, realtime channels/messages, storage/egress, usage.
- Auth: OTP sends/fails, excessive resend (aggregated), security events, permission denials.
- Ads: approved state, Policy Center notices, earnings reports estimated/finalized distinctions, invalid traffic issues, ad requests/coverage/UX aggregated as available.
- Content: guide success, search impressions/clicks, index coverage, broken links, support feedback.

Alert thresholds contoh only: anomali error 5xx di atas baseline yang bertahan, usage mendekati budget, cold-start reachability, repeated reconnect, DB saturation, spike reports. Tetapkan interval/sample dan escalation owner setelah data nyata. Jangan alert berdasarkan traffic kecil tanpa denominator. Redact logs, tetapkan access dan retention.

## 15.3 SOP insiden

1. Detect: alert/complaint/policy notification; capture UTC/local time, release SHA, affected surface dan aggregate metrics.
2. Triage: severity critical/high/medium; impact data/availability/ads/player fairness. Jangan mengasumsikan penyebab.
3. Contain: matikan iklan via kill switch/affected route; disable vulnerable feature; revoke key atau access dengan koordinasi; jika deploy regression rollback aman. Lindungi data, jangan hapus bukti.
4. Investigate: timeline log redacted, compare releases, reproduce staging, review vendor status/dashboard.
5. Fix: small patch, tests negative, owner approval jika sensitive; deploy bertahap.
6. Recover: monitor usage/errors and policy state, communication jujur ke pengguna bila perlu, lakukan notifikasi legal sesuai kewajiban.
7. Postmortem blameless: root cause known/unknown, contributing factors, prevention backlog, evidence and owner.

## 15.4 Healthy traffic strategy

- Publikasikan konten panduan berguna yang saling bertaut dengan game; share demonstrasi gameplay milik sendiri di komunitas yang mengizinkan, tanpa spam. Gunakan devlog/update nyata, ajak pemain memberi feedback, bukan mendorong klik iklan.
- Optimasi social share metadata; jangan klaim prize palsu/bonus klik.
- Search Console/GSC performance untuk diagnosis query dan discovery, bukan beli backlink atau trafik palsu.
- Eksperimen referral/marketing hanya dari sumber transparan; no auto refresh, no click exchange, no push deceptive ads. Tunda monetisasi jika acquisition tidak dipahami.
- Tidak ada traffic minimum resmi numerik yang dijadikan gate dokumen ini; nilai engagement pengguna sungguhan dan kualitas.

---

# 16. Testing, QA dan quality gates

## 16.1 Test strategy

Pakai test stack yang sudah ada. Bila tidak tersedia, pilih tooling yang sesuai (unit framework stack, API integration, database policy tests, e2e Playwright/Cypress atau setara berdasarkan repository). Jangan menambah tiga framework sekaligus. Tests harus deterministic, fixtures terisolasi, mocked external services, tidak memakai production secrets atau mengirim iklan sungguhan.

| Level | Target | Contoh |
|---|---|---|
| Static | lint/typecheck/security scan/build | package locks, routes, secret scanning |
| Unit | game rules/reducer, validators, route metadata | score, turn, word normalize, ads allow decision |
| Integration | API + auth + DB + realtime | RLS, membership, idempotency, migration |
| Contract | frontend/backend payload, event schema | version mismatch, error shape |
| E2E | user journey real browser | detail → game, create/join, consent |
| Accessibility | automated + manual | keyboard/dialog, contrast |
| Performance | lab/RUM/fixed scenarios | CWV, startup, memory, DB |
| Security | negative authorized tests in staging | role matrix, XSS, expired auth, rate limits |
| SEO/crawl | HTTP and rendering | sitemap, noindex, canonical, 404 |
| Recovery | failover/rollback/backup restore | reconnect, config kill switch, restore staging |

## 16.2 Test case catalog (minimum proposal; mark N/A with rationale)

| ID | Scenario | Expected result | Priority |
|---|---|---|---|
| QA-001 | Clean checkout and install based on lockfile | reproducible build; no hidden local dependency | P0 |
| QA-002 | Start frontend/backend with documented fixture env | app works; no production credential needed | P1 |
| QA-003 | Homepage/canonical HTTPS | valid content, 200, title, links, no private data | P0 |
| QA-004 | All published catalog links | valid routes, correct game, no dead-end | P1 |
| QA-005 | Guide accuracy | reviewer playtests exact feature/controls described | P1 |
| QA-006 | Unknown URL | true 404, no ads, safe link home | P0 |
| QA-007 | Moved public URL | redirect correct, no loop or query leak | P1 |
| QA-008 | robots/sitemap/ads.txt | valid response/file; not app shell; allowed required resources | P0 |
| QA-009 | noindex public low-value URL | crawler can see directive; not sitemap | P1 |
| QA-010 | Private direct URL incognito | no private HTML/data; proper auth response | P0 |
| QA-011 | Sitemap registry cross-check | no 404/blocked/private/duplicates | P1 |
| QA-012 | Deep link refresh/back/forward | correct view and history, game state handled | P1 |
| QA-013 | Device small phone/landscape | controls reachable, no content overlap | P1 |
| QA-014 | Keyboard + modal | focus visible, trap/restoration correct | P1 |
| QA-015 | Reduced motion/colour-only | alternate indicators, toggle works | P2 |
| QA-016 | Contact/feedback | valid submit, errors, rate limit and privacy | P1 |
| QA-017 | Login OTP normal/expired | correct auth and generic error, no PII in logs | P0 |
| QA-018 | OTP repeated/resend abuse controlled | bounded rate, no enumeration | P0 |
| QA-019 | Logout/session expired | private access denied, cleanup state | P0 |
| QA-020 | Player A reads/writes B record direct API | denied; RLS and backend tested | P0 |
| QA-021 | Non-admin direct admin operation | denied regardless DOM | P0 |
| QA-022 | Role escalation client payload | ignored/rejected server | P0 |
| QA-023 | Secret scan built bundle/logs | privileged secrets absent | P0 |
| QA-024 | UGC special characters / controlled XSS fixture | safely escaped, no script execution | P0 |
| QA-025 | API/WS invalid schema | reject safe, no crash/state corruption | P0 |
| QA-026 | WebSocket unauthorized / foreign room | deny close or error securely | P0 |
| QA-027 | Create room/join valid | correct membership and UI sync | P0 |
| QA-028 | Join invalid/full/expired room | clear error, no unexpected state | P1 |
| QA-029 | Duplicate join/action | no duplicate player or score | P0 |
| QA-030 | Concurrent legal moves / turn conflict | authoritative single transition | P0 |
| QA-031 | Illegal move/client-manipulated score | rejected server for online game | P0 |
| QA-032 | Player disconnect/reconnect | expected recovery or clear rule outcome | P0 |
| QA-033 | Host disconnect/restart | exact documented policy; no unauthorized owner | P0 |
| QA-034 | Match completion/rematch | correct winner/score, old state reset | P0 |
| QA-035 | Private hidden cards state | opponent cannot inspect unauthorized data | P0 |
| QA-036 | Socket cleanup after leaving page | counts return baseline range | P1 |
| QA-037 | Repeated mount/route transition | no persistent leak/listener duplication | P1 |
| QA-038 | Cleanup inactive rooms | no deletion active, idempotent | P0 |
| QA-039 | Every released game solo/local | rules and mode work under scripts/manual | P1 |
| QA-040 | Every online released game two clients | correct synchronization/end state | P0 |
| QA-041 | Sambung Kata validation and duplicate | correct rules, normalized lookup, no invalid scores | P1 |
| QA-042 | CSV header/invalid/dedup dry run | report correct; no unwanted mutation | P1 |
| QA-043 | Rollback dictionary import | previous accessible state/version preserved | P0 |
| QA-044 | Username/report/mute/ban if relevant | moderation enforced, no private leakage | P1 |
| QA-045 | Turnamen choice A / B | actual features and public claims consistent; endpoint constraints | P0 |
| QA-046 | Claims with user A vs B if active | deny cross-access; no ads or data logs | P0 |
| QA-047 | Fresh visitor consent unknown/reject | no unauthorized optional requests | P0 |
| QA-048 | Accept appropriate consent | approved vendors/purpose only; content usable | P0 |
| QA-049 | Withdraw/modify consent | next requests honor change; consistent navigation | P0 |
| QA-050 | CMP fails/slow | fail-safe serving, core game remains usable | P0 |
| QA-051 | Age-policy fixtures | conservative eligibility correct, no child personalization against policy | P0 |
| QA-052 | ADS site not ready or global off | no actual serving even if route eligible | P0 |
| QA-053 | Allowlisted guide with mock/test integration | one expected script/slot, proper layout | P1 |
| QA-054 | Private, lobby, game, OTP, 404 | no ad requests/auto ads | P0 |
| QA-055 | Rapid SPA navigation/game moves | no duplicate loader/slot spam/refresh | P0 |
| QA-056 | Mobile ads + game/CTA/scroll | no overlay, no deceptive proximity, stable layout | P0 |
| QA-057 | Adblock/no-fill/error | no blocked functionality or forced reload | P1 |
| QA-058 | Kill switch enabled in mock and dashboard check | stop eligible requests, no Auto Ads bypass | P0 |
| QA-059 | Tracking request URLs/params | no email, OTP, token, private room info | P0 |
| QA-060 | H5 no-fill/skip/completion if enabled | graceful resume, reward once, no rank unfairness | P3 |
| QA-061 | Cold/warm Render public artifacts | reachability proven; issue documented if fails | P0 |
| QA-062 | Backend offline | public content and offline modes usable as intended; online error clear | P1 |
| QA-063 | Restart/redeploy/reconnect | no corrupt persistent game results; documented downtime | P0 |
| QA-064 | Staging load test within approved limits | measured latency/error/CPU/DB usage, no live ads | P1 |
| QA-065 | Database migration from production-shaped synthetic data | compatibility, constraints, rollback plan intact | P0 |
| QA-066 | Restore backup in isolated environment | documented restored integrity, no accidental prod overwrite | P0 |
| QA-067 | CSP/CORS and cross-origin flows | valid requests work, unauthorized origin not trusted | P0 |
| QA-068 | Asset license release check | all published assets documented/verified or withheld | P0 |
| QA-069 | Legal/footer content | links work, statements match actual usage | P0 |
| QA-070 | Build/deploy smoke prod approved release | hash/domain correct, no broken critical journeys | P0 |
| QA-071 | Analytics opt-out/consent | optional analytics off when required | P0 |
| QA-072 | Report personal data request | verified workflow, redaction/retention defined | P1 |
| QA-073 | Game controls with color-blind check | meaningful non-color indicators | P1 |
| QA-074 | Stale browser cache after release | safe update, no mismatched API/game assets | P1 |
| QA-075 | Guest/anonymous and multiple tabs | privacy/membership and expected behavior intact | P1 |
| QA-076 | Public rendered HTML across templates | headings/links/metadata and content discoverable | P1 |
| QA-077 | Mixed HTTP/HTTPS and cert | HTTPS preferred, no mixed content | P0 |
| QA-078 | Form/room error logging | sanitized safe diagnostics, no raw PII | P0 |
| QA-079 | Policy test of article/guide publication | unsupported claims/draft/unknown license flagged | P1 |
| QA-080 | Fail-safe rollback of monetization config | stop ads without gameplay break | P0 |

### Game-specific test design

Buat test vectors sesuai masing-masing game dan kode nyata:
- Memori: match valid/invalid, turn rule, skill special interaction jika ada, final score/tie.
- Urut Kilat: reproducible pattern fixture, input timing, failure/success, level progression.
- Catur: legal/illegal moves, check, end states, timer, feature special jika implemented; jangan mengasumsikan engine lengkap.
- Ludo dan Ular Tangga: dadu deterministic fixture, boundary, move legality, collision/capture bila ada, victory.
- Sambung Kata: chain and duplicate, Unicode/length/normalization, slang policy, timeout, vocabulary revision.
- Game kartu/properti orisinal: valid turn/action, hidden state, end condition, fairness, special effects yang memang dirancang sendiri.
- Mode solo/local/online: UI controls, scoring, settings, disconnect dan reset sesuai mode. Jangan hanya test satu game dan menganggap semuanya lulus.

## 16.3 QA report format

```text
Test ID:
Build SHA:
Environment:
Tanggal / waktu (Asia/Jakarta):
Device / browser / fixture:
Precondition:
Steps:
Expected:
Actual:
Status: PASS | FAIL | NOT RUN | N/A
Evidence: path screenshot/log redacted or command summary
Risk / linked task:
Reviewer:
```

Hard gate: tidak ada P0 yang belum selesai pada scope release; semua critical journeys dan negative auth tests PASS; semua not-run dicatat dan disetujui sesuai risiko; perubahan data memiliki backup/restore evidence. Tidak boleh mengubah status FAIL menjadi PASS hanya dengan menghapus test. Bila edge case noncritical pending, catat mitigasi dan owner.

---

# 17. Deployment, staging, backup dan rollback

## 17.1 Alur release

```mermaid
flowchart TD
    A[Audit baseline] --> B[PR kecil dan feature flags]
    B --> C[Local unit / lint / build]
    C --> D[Staging + integration + E2E]
    D --> E{Quality gate lulus?}
    E -->|Tidak| F[Perbaiki atau hold]
    F --> B
    E -->|Ya| G[Backup + keputusan pemilik bila perlu]
    G --> H[Deploy terkontrol]
    H --> I[Production smoke & monitoring]
    I --> J{Regresi material?}
    J -->|Ya| K[Disable feature / rollback aman]
    J -->|Tidak| L[Catat release dan bukti]
```

## 17.2 Branch, CI, staging

- Buat branch berdasarkan task ID, commit atomik, referensi bukti. Jangan force push protected branch. Review diff dan migrations.
- CI sesuai repo: pinned install, lint/types, unit, build, integration/e2e relevant, route/content checks, secrets/dependency scan. Jangan auto-deploy PR ke prod tanpa approval.
- Staging terproteksi dan no real ads; DB separate/synthetic/masked sesuai kemampuan. Jangan clone PII production secara bebas ke staging. Jika tambahan Supabase/Render project menimbulkan biaya, tentukan minimal test setup lokal terlebih dahulu dan minta persetujuan.
- Environment matrix (nama variable aktual, tipe public/secret, required, environment, rotation owner) tanpa value secret; pastikan staging tidak menunjuk database production.
- Preview route auth internal, robots/noindex tambahan, no analytics marketing, no real OTP/payment.
- Release notes dan state compatibility: API versi, runtime assets, old clients, background jobs, room states.

## 17.3 Backup & migration

Sebelum schema/data change:
1. verifikasi mekanisme backup plan Supabase yang tersedia (retention, restore capability, PITR bila tersedia dan dibutuhkan), export schema/policy dan data yang boleh di-backup dengan akses aman.
2. Latihan restore pada lingkungan terisolasi, catat waktu dan integrity checks. Backup tanpa tes restore tidak cukup. Tentukan RPO/RTO bersama pemilik. Jangan mengasumsikan free plan punya fasilitas tertentu.
3. Prefer expand-contract: add fields nullable/default kompatibel, deploy dual-read/write hanya jika diperlukan, backfill bounded/idempotent, validate, switch reads, monitor, baru remove deprecated setelah semua client aman dan owner approve.
4. Migrations reversible bila aman, transaksi sesuai operasi dan engine; destructive drop/truncate/overwrite membutuhkan persetujuan eksplisit dengan backup. Jangan membuat rollback down yang menghancurkan data baru.
5. Import dictionary/leaderboard/turnamen: snapshot/version, dry-run counts, constraint tests, preserve records; avoid lock lama.
6. Sediakan runbook remediation jika rollback code tidak kompatibel dengan schema baru. Jika rollback DB akan kehilangan write baru, gunakan forward-fix/feature disable setelah penilaian.

## 17.4 Rollback matrix

| Perubahan | Trigger rollback/containment | Mekanisme aman |
|---|---|---|
| Ads/CMP | PII, unauthorized serving, overlap, IVT anomaly | global kill switch + disable Auto Ads/exclusions; restore consent config yang patuh, jangan enable insecure |
| Content/SEO | broken routes, robots block, wrong canonical | revert route/content config; canonical checks; do not restore known infringing content |
| Backend deploy | 5xx, crash, game corrupt | rollback verified compatible release, freeze new matches bila perlu, preserve data |
| RLS/security | legitimate access broken | forward-fix policy least privilege; jangan disable RLS/restore vulnerability |
| Migrations | integrity issue | stop writes scoped, restore isolated and reconcile, plan with owner, no blind restore |
| Dictionary | invalid batch/lookup regression | switch verified prior dictionary version, preserve user data/history |
| DNS/hosting | unreachable, auth/CORS failure | rollback known DNS/traffic config, cert and auth callback verify |
| Turnamen/IP | noncompliance | disable affected features; jangan rollback ke kondisi yang melanggar; honor lawful commitments |
| Realtime optimization | desync/lost events | revert protocol-compatible changes, feature flag, drain/reconnect |
| Analytics | PII or unexpected tracking | disable collection, review deletion obligations and vendor |

## 17.5 Production smoke (approved maintenance window)

Homepage/canonical, robots/sitemap/ads.txt, guide, game load, solo/local, create/join/reconnect test account scoped, OTP mock/approved real test only, admin denial, 404, privacy/CMP, no ads prior Ready, test report and logs. Cek metrics pada interval wajar setelah deploy, rollback bila material. Putuskan waktu pemeliharaan sehingga aktif multiplayer tidak terganggu, communicate jika perlu. Jangan terus login dengan akun pribadi untuk test automated.

---

# 18. Master implementation backlog

Tidak semua task berarti harus menambah kode. "Audit" yang membuktikan kondisi sudah benar dapat diselesaikan dengan bukti. Status awal seluruh task: TODO/UNVERIFIED, kecuali hasil kebijakan pada Bab 1 yang telah dikoreksi. Tiap task gunakan format Bab 22. Effort: S kecil (~jam), M moderat (~hari), L multi-hari / design; bukan estimasi fixed karena repository belum diperiksa.

| ID / priority / effort | Pekerjaan dan bukti awal | Area / dependency | Acceptance + test | Risiko / rollback |
|---|---|---|---|---|
| AUD-01 P0 M | Ambil alasan penolakan dashboard dan GSC; F01/F02 | owner, dashboard; none | alasan exact + date atau unknown, URL sample | redaction |
| AUD-02 P0 M | Inventory repo/build/route/game/schema; F07/F08/F11 | app/db; AUD-01 parallel | inventory source refs + baseline QA001-005 | read-only |
| AUD-03 P0 M | Threat/data/IP/license inventory F03/F04/F05/F12/F13 | code/data/legal; AUD-02 | data flow, asset register, risks | read-only; protect evidence |
| AUD-04 P0 S | Render/Supabase plan and cost baseline F10/F11 | hosting; AUD-02 | service/process/conn map, idle test QA061 | no unsolicited changes |
| AUD-05 P1 S | UX/CWV/analytics baseline F07-09 | public, monitoring; AUD-02 | sample lab/field availability, screenshots | no real ad tests |
| POL-01 P0 M | Putuskan turnamen A/B dengan owner F03 | policy, backend; AUD-03 | approved rule, QA045/046 | no money re-enable without review |
| POL-02 P0 L | IP remediation atau withholding F05/F06 | assets, game; AUD-03 | proof/license/release review QA068 | no infringing rollback |
| POL-03 P1 M | Release game inventory and remove broken links F08 | catalog/registry; AUD-02 POL-02 | only active verified games QA004/039 | restore compatible valid links |
| POL-04 P0 M | Moderasi scope dan UGC risk | community; AUD-03 | signed moderation plan QA044 | disable unsafe exposure |
| ARCH-01 P1 M | Route registry/index/ad classes F07 | frontend; AUD-02 | all route types mapped, QA012 | revert registry |
| ARCH-02 P1 L | Public rendering/detail splitting only if needed | frontend/backend; ARCH-01 | QA003/076, guide accessible | restore compatible pages |
| ARCH-03 P1 M | Navbar/footer/detail CTA and history F07-09 | frontend; ARCH-01 | deep link, links, QA004/014 | revert layout |
| HOST-01 P0 M | Address proven unreachable/cold crawler F10 | hosting; AUD-04, owner cost | repeatable reachability evidence QA061 | safe DNS/service rollback |
| HOST-02 P1 M | Health/readiness and failure UI | frontend/backend; AUD-04 | public content survives backend fail QA062 | revert UI, safe status |
| HOST-03 P1 L | Split hosting only if approved and justified | architecture; ARCH-02 HOST-01 | migration checklist QA063/067/070 | DNS/old release |
| RES-01 P1 M | Client/sockets/subscription lifecycle audit F11 | frontend/realtime; AUD-02 | QA036/037 + counts | revert scoped patch |
| RES-02 P1 M | Query/index/pooling optimize measured slow paths F11 | database; AUD-04 SEC-02 | query stats and correctness | safe migration rollback |
| RES-03 P1 M | Lifecycle TTL/cleanup for inactive rooms | server; GAME-01 DATA-01 | QA038, no lost active room | disable job |
| RES-04 P2 M | Budget alerts and egress/cache tuning | ops; AUD-04 | metric/alerts tested | restore cache config |
| SEO-01 P0 S | robots and noindex policy F02/F10 | server; ARCH-01 HOST-01 | QA008/009/061 | revert safe config |
| SEO-02 P1 M | Canonical/redirect/true 404 HTTPS | route/hosting; ARCH-01 | QA003/006/007/077 | redirect map rollback |
| SEO-03 P1 M | Valid sitemap from registry | build/server; ARCH-01 SEO-02 | QA011, GSC fetch | revert sitemap |
| SEO-04 P1 M | metadata, semantic rendering, links | frontend/content; ARCH-02 | QA076, sample inspection | revert template |
| SEO-05 P2 S | OG, breadcrumbs/appropriate schema | frontend/editor; SEO-04 | validators no false data | remove bad schema |
| SEO-06 P1 S | GSC verify and live inspect | owner; SEO-01-04 | evidence per template | no repeated spam submissions |
| CNT-01 P1 M | Editorial template and guide inventory F08 | editor; POL-03 | rulesVersion and coverage list QA005 | draft issues |
| CNT-02 P1 L | Guides all released games, original images | editor/dev; CNT-01 POL-02 | playtested complete, no filler QA005/068 | unpublish inaccurate |
| CNT-03 P2 M | Pilot articles, devlog/help/changelog | editor; CNT-01 | rubric review QA079, actual sources | remove thin/fake content |
| CNT-04 P1 S | Content publishing/license validator | build/editor; ARCH-01 POL-02 | invalid/draft blocked QA068/079 | manual safe release gate |
| LEG-01 P0 M | Privacy data inventory & vendor processing F12 | owner/legal; AUD-03 | data flow, retentions, rights owner | reviewed version |
| LEG-02 P0 M | Accurate privacy/terms/contact + footer F09 | editor/dev; LEG-01 POL-01 | QA069, functional contact QA016 | previous accurate text, not misleading |
| LEG-03 P0 M | Child/teen audience risk and legal review | owner/legal; LEG-01 POL-01 | decisions and age-policy tests QA051 | disable unsafe child features |
| LEG-04 P1 M | Rights requests/retention and community rules | owner/dev; LEG-01 POL-04 | QA072, SOP | pause unsafe data operation |
| SEC-01 P0 M | Auth/admin server guard F04 | backend; AUD-03 | QA010/017-022, no exposure | disable admin endpoint if needed |
| SEC-02 P0 L | Supabase RLS/grants/storage/realtime audit | db; AUD-03 DATA-01 | role matrix incl. QA020/021/026 | no disabling RLS |
| SEC-03 P0 M | Secrets and privileged client audit | repo/ci; AUD-03 | QA023, rotation plan if leak | no reuse leaked secret |
| SEC-04 P0 M | API/WS validation and rate limit | backend; SEC-01 GAME-01 | QA018/025/026/031 | scoped disable unsafe operation |
| SEC-05 P0 M | OTP/session/CSRF/CORS/CSP/privacy cache | auth/hosting; SEC-01 | QA017-019/067/078 | restore safe policy |
| SEC-06 P0 M | Secure claim/data banking if active F12 | backend/db; POL-01 LEG-01 SEC-02 | QA046, masked data/log | suspend new claim flow, handle commitments |
| SEC-07 P1 M | Dependency/secret scan CI and incident runbook | repo/ops; SEC-03 | CI, safe findings/owner | revert tool not guard |
| GAME-01 P0 M | Authoritative state/event contract | game/backend; AUD-02 | QA027-035 documented/tested | protocol compatible rollback |
| GAME-02 P0 L | Anti-cheat/version/idempotency | backend; GAME-01 SEC-04 | QA029/030/031/034/035 | disable ranked if unreliable |
| GAME-03 P1 M | Reconnect/host timeout/rematch UI | frontend/server; GAME-01 | QA032/033/034 | revert compatible state |
| GAME-04 P1 M | Game-specific baseline + regression | all games; POL-03 GAME-01 | QA039-041 all released | hold release |
| WORD-01 P0 M | Dictionary source/licensing audit F13 | content/db; AUD-03 POL-02 | provenance and lawful decision | withhold disputed source |
| WORD-02 P1 M | CSV validator/dedupe/dry run | db/word; WORD-01 DATA-01 | QA042/043, correct headers | version rollback |
| WORD-03 P1 M | Indexed lookup/cache consistency | db/game; WORD-02 RES-02 | QA041 and query baseline | previous version |
| UGC-01 P0 M | Escape/validate public UGC | frontend/backend; POL-04 SEC-04 | QA024/044 | disable unsafe UGC |
| UGC-02 P1 M | Moderation/report/mute/kick scoped if relevant | community; UGC-01 LEG-04 | QA044 plus workflow | limit interaction |
| UX-01 P1 M | Mobile and accessible main journeys | frontend; ARCH-03 | QA013/014/073 | reversible UI |
| UX-02 P2 M | Sound/reduced motion, game accessibility | game; UX-01 GAME-04 | QA015/073 | per feature flag |
| PERF-01 P1 M | Baseline/optimize bundle & media | frontend; AUD-05 ARCH-02 | size/LCP before-after, QA074 | revert asset chunk |
| PERF-02 P1 M | Optimize INP/CPU/memory | frontend; RES-01 | repeated tests, QA037 | revert scoped patch |
| PERF-03 P2 M | CDN/service-worker and cache policies | frontend/hosting; HOST-02 SEC-05 | QA074 privacy cache | cache purge safe |
| ADS-01 P0 S | Owner eligibility/status/ownership method | owner; AUD-01 | exact dashboard verified method, serving off | owner config |
| ADS-02 P1 S | Correct ads.txt + root file F10 | server; ADS-01 SEO-01 | QA008, dashboard status | correct previous line only |
| ADS-03 P0 M | Ads Manager deny-by-default/kill switch | frontend; ARCH-01 ADS-01 | QA052-058 mocked/no live | off global flag |
| ADS-04 P0 M | CMP/consent/age treatment | privacy+frontend; LEG-01 LEG-03 ADS-03 | QA047-051/071 | off optional services |
| ADS-05 P0 M | PII redaction in URLs/network/events | frontend/backend; LEG-01 ADS-03 | QA059/078 | disable tracking |
| ADS-06 P1 M | Placement plan and Auto Ads controls | owner/frontend; ADS-03/04 | QA054/056/058 | disable formats/ads |
| ADS-07 P1 S | Traffic safety SOP and policy monitoring | owner/ops; MON-01 | alert plan, no live bot tests | disable placements |
| MON-01 P1 M | Redacted analytics/observability | ops; LEG-01 ADS-05 | event matrix, sampling, QA059/071 | turn off optional tracing |
| MON-02 P1 S | Availability and resource alerts | ops; AUD-04 MON-01 | threshold agreed and alerts test | disable noisy alert, retain critical |
| DATA-01 P0 M | Backup/restore/env isolation plan | db/ops; AUD-02 | QA065/066, restore evidence | no destructive writes |
| QA-01 P0 M | Reproducible baseline/CI guards | repo; AUD-02 | QA001/002, pass/fail recorded | hold deploy |
| QA-02 P0 L | Full relevant regression + security matrix | dev; critical tasks | Bab16 report, no unresolved P0 | hold release |
| DEP-01 P0 M | Approved staging/deploy/rollback runbook | owner/ops; DATA-01 QA-02 | QA070 + rollback readiness | safe restore |
| REV-01 P0 S | Go/No-Go evidence and reapply decision | owner; gates | Bab20 checked; owner submits | no blind reapply |
| POST-01 P2 M | Limited ads rollout after Ready | owner+dev; ADS-03-07 REV-01 | Ready, tests, actual policy monitor | kill switch |
| POST-02 P3 L | H5 Games Ads application/test | owner+dev; POST-01, eligibility | accepted product, QA060 | disabled |
| POST-03 P2 M | Editorial/performance/resource iteration | ops/editor; metrics | documented improvement and no risk | rollback experiment |

"Dependency" indicates work that needs design/baseline or approval from previous task; parallelize independent audit and content planning, not production writes. If actual repo reveals better order, revise backlog with reason. Do not implement task marked N/A.

---

# 19. Roadmap, effort and responsibilities

## 19.1 Sequencing rekomendasi (durasi internal ilustratif, bukan SLA Google)

| Fase | Scope | Effort kasar jika solo owner + AI agent | Exit gate |
|---|---|---|---|
| 0 — audit | AUD, QA baseline, DATA planning | 1–3 hari kerja | evidence and decisions, not assumptions |
| 1 — safety/policy | POL, LEG, SEC critical, WORD provenance, UGC | beberapa hari–2 minggu tergantung temuan | P0 risiko ditangani atau fitur ditahan |
| 2 — architecture/reliability | ARCH/HOST/RES/SEO | 3–10 hari atau lebih bila migrasi | publik stabil, route benar, game utuh |
| 3 — content/UX/perf | CNT, UX, PERF, guides | 1–3 minggu tergantung game dan review | original verified content, UX tests |
| 4 — ads readiness | ADS, CMP, monitoring (serving off) | 2–5 hari | verification/consent/allowlist and tests |
| 5 — QA/deploy | regression, staged release, rollback | 2–7 hari tergantung defect | no unresolved P0, production smoke |
| 6 — submission | owner go/no-go | saat siap dan dashboard mengizinkan | request sent by owner, track status |
| 7 — after Ready | ads gradual, monitor, optional H5 | iteratif | policy/quality and measured results |

Banyak fase overlap setelah dependency aman, tidak dijumlahkan sebagai kepastian. P0 data exposure atau pelanggaran konten harus ditangani segera, bukan menunggu jadwal fase. Google dapat meninjau beberapa hari atau beberapa minggu; jadwal di atas ialah estimasi engineering saja. Jika budget terbatas, pertahankan stack, kurasi semua released game, kerjakan must-fix dan jangan membeli traffic atau tool yang tidak dibutuhkan.

### Milestone decision log

| Keputusan | Pemilik | Opsi | Basis | Status awal |
|---|---|---|---|---|
| D01 Turnamen | pemilik/legal | A patuh / B non-uang / suspend | mekanisme actual, hukum, data | OPEN |
| D02 IP | pemilik/editor/dev | izin, original redesign, withhold | license audit | OPEN |
| D03 Target usia | pemilik/legal | audience and controls nyata | age risk, law, product | OPEN |
| D04 Hosting | pemilik/dev | maintain / static split / upgrade | cold test, cost | OPEN |
| D05 Data retention | pemilik/legal | per data lifecycle | law/necessity | OPEN |
| D06 Staging & budget | pemilik | local/test project/paket sesuai | cost, risks | OPEN |
| D07 Ad model | pemilik | content first / future H5 | dashboard eligibility | OPEN |
| D08 Analytics | pemilik/privacy | existing/minimal/off | necessity and consent | OPEN |
| D09 Release/review | pemilik | go/hold | gates and dashboard | OPEN |

## 19.2 RACI sederhana

| Pekerjaan | AI coding agent | Pemilik Meja Main | Editor/moderator | Legal/privacy reviewer bila diperlukan |
|---|---|---|---|---|
| Audit kode dan tests | Responsible | Accountable | Consulted | Consulted |
| AdSense/GSC dashboard, identity/payment | Consulted | Responsible/Accountable | Informed | Consulted |
| Putuskan turnamen/usia | Consulted | Accountable/Responsible | Consulted | Consulted |
| Hak aset dan kamus | audit/implement | Accountable | Responsible | Consulted |
| Guide/artikel | draft/tooling/check | Accountable | Responsible/review | jika perlu |
| RLS/infra/config | Responsible | Accountable/authorize production | Informed | consulted data |
| Consent/legal text | implement/test | Accountable | draft/support | review scope |
| Moderasi | implement tooling | Accountable | Responsible | consult serious cases |
| Deployment/rollback | prepare/execute authorized | Accountable/approve | Informed | informed if material |
| Reapply dan H5 | prepare evidence | Responsible | Informed | consult policy |
| Monitoring/killswitch | instrumentation | Accountable/operate | alert/support | concerning incident |

Tidak perlu mempekerjakan banyak orang jika pemilik memegang beberapa peran, tetapi tanggung jawab harus jelas. AI tidak boleh menyatakan legal telah ditinjau jika hanya memberi draft.

---

# 20. Checklist go/no-go dan prosedur pengajuan ulang

## 20.1 Hard gates internal sebelum review (bukan semua syarat resmi terpisah)

- [ ] Alasan penolakan di dashboard tercatat, atau status unknown dengan usaha mendapatkan informasi dan mitigasi yang jelas.
- [ ] Situs live, domain benar, TLS valid, halaman publik accessible tanpa login/challenge, root files yang dipakai valid, tidak disallow all saat kondisi yang relevan.
- [ ] Semua isu P0 material dari audit terselesaikan/fitur ditahan secara nyata; no cloaking.
- [ ] IP dan sumber kamus/aset jelas, konten bermasalah tidak dipublikasikan.
- [ ] Turnamen diputuskan, mekanisme aktual konsisten dengan informasi publik, batas usia dan data finansial ditangani.
- [ ] Tidak ada private data di DOM/JSON/log, admin/claim/API protected, RLS/grants tests lulus.
- [ ] Privacy notice aktual, legal/contact dapat diakses, consent/age policy benar bila diperlukan.
- [ ] Katalog/game released berfungsi, panduan dan deskripsi accurate, nav tidak penuh dead links atau unfinished pages.
- [ ] Quality content asli, tidak hanya auto-generated / copied filler; editor review selesai.
- [ ] Index policy, canonical, 404, sitemap dan link valid; GSC evidence dari sampel; jumlah indeks bukan quota.
- [ ] Ads verification method tersedia/terpasang sesuai owner dashboard; serving OFF sebelum Ready; ads.txt jika dipakai sesuai Publisher ID.
- [ ] Auto Ads/slot control dan allowlist verified; CMP/age dan private routes no serving; test mock no invalid traffic.
- [ ] Resource/hosting budget dan monitoring disetujui; critical UX/mobile/performance tested.
- [ ] Backup/staging/rollback ready untuk perubahan release; QA P0 PASS dan report evidence tersedia.
- [ ] Tidak ada traffic bot, klik sendiri, traffic exchange, misleading promotion atau pengujian live ad.
- [ ] Pemilik menyetujui release dan lifecycle pengajuan.

### Soft targets (bukan blocking kecuali berdampak nyata)
- [ ] Coverage panduan semua yang released, artikel pilot dan editorial roadmap.
- [ ] Peningkatan CWV/latency dengan baseline, tidak ada regressions material.
- [ ] Open Graph/schema valid jika digunakan.
- [ ] FAQ/help dan devlog berguna, accessibility backlog tracked.
- [ ] Dashboard alert ops dan review feedback rutin.

**Go:** hard gates terpenuhi, no P0 unresolved, akun mengizinkan request review. **No-go:** critical issue belum ditangani, akses crawler bermasalah, data/IP/turnamen unresolved, ads serving tidak terkendali, atau akun belum eligible/cooldown. Dokumentasikan blocker dan owner, jangan submit sekadar mencoba.

## 20.2 Langkah pemilik mengajukan ulang

1. Masuk AdSense melalui akun yang benar. Lihat Sites, domain canonical, status dan alasan penolakan. Gunakan metode ownership yang ditawarkan (ad code, meta tag, ads.txt atau GSC sesuai opsi).
2. Pastikan deployment yang diuji sama dengan versi live dan dashboard bisa menemukan verification. Cek ads.txt status jika relevan. Jangan paste secret akun ke AI.
3. Cek Policy Center bila tersedia, baca pelanggaran yang benar-benar ditunjukkan, periksa site-wide scope. Pastikan content/legal/ads placement sesuai.
4. Buka GSC, cek sitemap success, important URL live inspect, Page Indexing dan error. Tidak wajib seluruh halaman masuk index; gunakan untuk diagnosis.
5. Periksa checklist Go/No-go, screenshot/log bukti redacted.
6. Jika dashboard mengizinkan dan perbaikan nyata siap, gunakan request review sesuai petunjuk resmi [R04/R05]. Jangan mengirim review berturut-turut sewaktu masih pending atau ada cooldown.
7. Selama review pertahankan pengalaman publik stabil, deploy hanya jika penting dan terkontrol; perbaikan keselamatan tetap prioritas. Jangan hanya menyembunyikan fitur sementara untuk reviewer lalu mengembalikannya.
8. Review Google biasanya beberapa hari dan sebagian kasus beberapa minggu sesuai panduan resmi; tidak ada janji 14–21 hari atau ambang trafik tertentu. Owner pantau email/status.

## 20.3 Jika ditolak lagi

- Catat exact message, time, affected URL, screenshot redacted. Bandingkan dengan sebelumnya.
- Jangan segera menyimpulkan “kurang artikel” atau “bot mendeteksi Rp”; follow triage Bab 2.4.
- Bila low value, minta review manusia pada sampel landing/detail/guide, gameplay standalone, duplikasi, screenshot and user task; evaluasi page purpose, navigation, original content, quality not filler.
- Bila unreachable, uji robots idle, DNS/TLS, login, status, challenge, redirects, rendering dan method ownership.
- Bila policy issue, baca policy category resmi; audit seluruh site/UGC/placement, resolve root problem. Jika scope tidak pasti, gunakan help/support resmi yang tersedia; jangan mencoba bypass.
- Bila invalid traffic, investigasi acquisition dan placements, matikan ads terkait, document and follow official guidance.
- Bila account eligibility/payment/identity, hanya pemilik menyelesaikan lewat dashboard resmi. Jangan membagikan dokumen identitas ke agent.
- Buka backlog baru dengan severity, evidence, acceptance and tests; perubahan incremental; resubmit hanya setelah remediation dan dashboard allow.
- Jika beberapa putaran tidak berhasil, evaluasi pendekatan konten/produk dan keputusan bisnis dengan jujur; tidak ada jaminan approval. Alternatif monetisasi independen harus diaudit kontrak/policy/hukum, tanpa pop-under/deceptive redirect.

---

# 21. Operasional setelah situs Ready

## 21.1 Limited rollout

1. Pemilik konfirmasi status Ready dan ad account eligible.
2. Aktifkan serving hanya pada beberapa route informatif measured (beranda/detail/guide/article), mulai manual placements wajar dan exclude arena. Jangan langsung Auto Ads di seluruh aplikasi.
3. Uji tampilan asli secara manual tanpa klik ads dan test integration mock. Cek consent, route changes, no-fill, CLS, respon game, feedback user.
4. Monitoring Policy Center, invalid traffic, pages, errors; jika violation/UX/PII material, kill switch atau nonaktifkan route.
5. Tambah placement secara bertahap hanya jika pengguna tetap nyaman, policy patuh dan evidence mendukung. No auto-refresh or ad density escalation.
6. H5 hanya setelah produk diterima; tes non-prod resmi dan release kecil.

## 21.2 KPI dan unit economics

| KPI | Rumus / definisi | Interpretasi |
|---|---|---|
| Game start success | berhasil start / percobaan | reliabilitas, bukan jumlah klik iklan |
| Join success | join valid / percobaan join | multiplayer UX |
| Reconnect success | recover sesuai rule / reconnect applicable | ketahanan |
| Match completion | completed / matches started yang eligible | kualitas, bukan force duration |
| p95 game action latency | latency ack p95 | pengalaman online |
| Guide usefulness | feedback/helper funnel yang lawful | jangan ukur dengan dwell palsu |
| Organic search | GSC impressions/CTR/clicks | discovery, bukan approval gate |
| Ads page RPM | estimated earnings / page views × 1000 dari metrik yang sepadan | estimasi; finalization berbeda, tidak menjamin cash |
| Ads coverage | report resmi | evaluate no-fill/consent, bukan manipulasi |
| Operating margin | pendapatan yang finalized - biaya infra/tools/ops/tax applicable | nilai riil |
| Resource cost per active player | biaya relevant / active players pada periode sama | capacity planning |

Jangan mencampur page RPM dengan impression CPM; gunakan data definisi dashboard. Catat currency/time range, jangan memprediksi angka pendapatan tanpa trafik actual. Kelayakan ekonomi: monthly cost ceiling disetujui, pembatalan layanan tidak boleh merusak core atau privacy. Ads bukan alasan mengorbankan game.

## 21.3 Cadence operations

- Harian saat awal rollout: availability, error, report user, policy notification, suspicious spikes.
- Mingguan: usage Render/Supabase, query/realtime, broken links, game reviews, editorial corrections, security issues, consent config.
- Bulanan: cost review, backups/restore drill sesuai cadence, dependency review, policy changes, moderation metrics, performance comparison, legal updates bila flow berubah.
- Setiap release: smoke & regression scope, route/ads metadata, version guide, logs/PII review, rollback.
- Setiap fitur baru: threat/data/IP/UGC/age/ads eligibility check sebelum publikasi.

---

# 22. Template artifacts dan instruksi handoff

## 22.1 Struktur laporan yang disarankan (buat di area dokumen repo yang disetujui)

```text
docs/mejamain-readiness/
  00-audit-baseline.md
  01-route-game-inventory.md
  02-data-flow-and-security.md
  03-license-register.csv
  04-decision-log.md
  05-implementation-backlog.md
  06-test-report.md
  07-release-and-rollback.md
  08-review-evidence.md
```

Nama file/folder proposal; ikuti konvensi repo aktual. Tidak boleh berisi credentials, production dumps atau PII. Bukti sensitif disimpan pada tempat akses terbatas yang disetujui, bukan repo publik.

### Task card

```text
ID / Priority:
Linked finding:
Evidence status (VERIFIED / REPORTED / HYPOTHESIS):
Observed/expected:
Files / systems actually impacted:
Dependencies:
Proposed minimal fix:
User/product decision needed:
Implementation diff summary:
Acceptance criteria:
QA test IDs + results:
Risk / rollback:
Owner / reviewer:
Status and date:
```

### Decision record

```text
Decision ID:
Date:
Context and verified evidence:
Options including no-change:
Pros/cons, cost, risk:
Owner decision:
Architecture/policy/privacy impact:
Rollback / revisit trigger:
```

### Release summary

```text
Release SHA / version:
Environment & window:
Tasks completed / blocked / not run:
User-visible changes:
Schema/config changes and backup reference:
Security/policy changes:
Test evidence and remaining known issues:
Cost impact:
Approval:
Production smoke results:
Rollback steps / compatibility:
Go / No-Go:
```

### Review evidence checklist bundle

- Exact review reason/status (redacted), prior date, current dashboard.
- Root domain, HTTP status and robots/sitemap/ads.txt verification; ownership method.
- Screenshots public templates on desktop/mobile, guide/game evidence; no private data.
- GSC inspections per template with timestamp; sitemap status.
- Inventory original content and license decisions, turnamen decision, privacy/consent evidence.
- Ads serving disabled before Ready, dry-run placement tests, age/CMP controls.
- RLS/admin/PII security tests, no credentials.
- Regression tests and known issues, deploy SHA, monitoring/rollback readiness.
- Final owner decision; don't submit bundle publicly or Google unless requested/appropriate.

## 22.2 Prompt siap diberikan kepada AI coding agent

> Kamu adalah software engineering agent yang membantu pengembangan Meja Main. Baca seluruh MASTER BLUEPRINT MEJA MAIN v2.0, terutama Bab 0 (kontrak kerja), 2 (audit), 16 (QA), 18 (task backlog), dan 20 (review gate). Jangan mengeksekusi semua perubahan sekaligus. Mulai dari Phase 0: baca repository yang ada, identifikasi framework dan arsitektur aktual, petakan seluruh game/route/API/Supabase/WebSocket/Render, serta jalankan baseline build/test yang aman. Semua temuan blueprint awal adalah reported/hypothesis hingga diverifikasi. Buat laporan bukti dengan file path/line dan hasil pengujian, daftar risiko P0/P1/P2/P3, serta keputusan yang harus diminta pemilik. Jangan mengarang fitur, nama file, schema, angka trafik atau penyebab penolakan. Jangan ubah production, hosting berbayar, DNS, schema/data destruktif, usia/turnamen atau game identity tanpa persetujuan pemilik. Jangan menyembunyikan fitur dari crawler, melanggar IP, membuat trafik palsu, atau memasang iklan live sebelum situs Ready. Setelah audit selesai, usulkan PR terkecil dengan task IDs, acceptance criteria, tests, biaya/risiko, rollback dan dependency. Kerjakan fase yang disetujui; pertahankan matchmaking, multiplayer, room, game solo/lokal, kamus, auth dan data pengguna yang sah. Terapkan keamanan server/RLS, privasi, konten orisinal dan UX terlebih dahulu. Gunakan official policies yang direferensikan dan verifikasi ulang versi terkini. Tulis hasil aktual PASS/FAIL/NOT RUN. Laporkan perubahan, blockers, dan bukti, bukan janji bahwa AdSense pasti lolos.

**Respons pertama agent yang diharapkan:**
1. Stack dan arsitektur aktual (dengan sumber).
2. Status dashboard/akses yang belum tersedia.
3. Tabel temuan verified versus reported.
4. Daftar prioritas dan keputusan pemilik.
5. Baseline test/build status.
6. Rencana PR fase berikut beserta risiko, acceptance dan rollback.
7. Tidak ada perubahan destructive/production pada tahap audit tanpa persetujuan.

---

# 23. Referensi kebijakan, dokumentasi dan sumber resmi

Dokumen ini mengandalkan kebijakan/panduan resmi berikut sebagaimana dicari dan diperiksa pada revisi 16 Desember 2026. Gunakan rujukan sebagai dasar verifikasi, bukan menyalin dokumen asli. Beberapa panduan teknis/hukum tambahan dicantumkan untuk diperiksa sebelum implementasi; kebijakan, plan, fitur dan dashboard dapat berubah. Jika isi dokumen bertentangan dengan sumber resmi terkini, ikuti sumber resmi dan catat perubahan decision log.

| Ref | Sumber | Penggunaan |
|---|---|---|
| R01 | [Google AdSense — Eligibility requirements](https://support.google.com/adsense/answer/9724) | orisinalitas, akses sumber, umur pemohon |
| R02 | [Google Publisher Policies](https://support.google.com/publisherpolicies/answer/10502938) | kebijakan konten, IP, inventory value, pengungkapan |
| R03 | [Google Publisher Restrictions](https://support.google.com/adsense/answer/10437795) dan [Online gambling](https://support.google.com/publisherpolicies/answer/10437963) | bedakan restricted ads dan perjudian berdasarkan mekanisme aktual |
| R04 | [What to do when site not ready to show ads](https://support.google.com/adsense/answer/12176698) | alasan umum penolakan, reachability, konten, review |
| R05 | [AdSense site management](https://support.google.com/adsense/answer/12131223) | owner verification dan Ready status |
| R06 | [Ads.txt guide](https://support.google.com/adsense/answer/12171612) dan [resolve common ads.txt issues](https://support.google.com/adsense/answer/12171244) | recommended use, root file, status |
| R07 | [Add a new site](https://support.google.com/adsense/answer/12169212) dan [connect site](https://support.google.com/adsense/answer/7584263?hl=id) | pilihan verifikasi dan proses review |
| R08 | [AdSense for content ads on game play pages](https://support.google.com/adsense/answer/2768340) dan [Ad placement policies](https://support.google.com/adsense/answer/1346295) | jarak, accidental click, navigation/play controls |
| R09 | [Ads on screens without publisher-content](https://support.google.com/publisherpolicies/answer/11112688) | screens tanpa value/alerts/navigation |
| R10 | [User-generated content overview](https://support.google.com/adsense/answer/1355699) | tanggung jawab moderasi UGC |
| R11 | [Privacy disclosures](https://support.google.com/publisherpolicies/answer/10437794), [Google partner-site data](https://policies.google.com/technologies/partner-sites), [Google PII guidance](https://support.google.com/adsense/answer/7686480) | notice, cookie, pihak ketiga, PII |
| R12 | [Google certified CMP requirements EEA/UK/Switzerland](https://support.google.com/adsense/answer/13554116) dan [CMP setup](https://support.google.com/adsense/answer/7670013) | consent, TCF, certified CMP |
| R13 | [Sensitive category blocking](https://support.google.com/adsense/answer/164131) | eval block sensitive categories |
| R14 | [Invalid traffic](https://support.google.com/adsense/answer/16737) | fraudulent/improper impressions/clicks |
| R15 | [Tag an ad request for age restricted treatment](https://support.google.com/adsense/answer/9007197) | TFAT and deprecated tags; verify product support |
| R16 | [Sign up for AdSense H5 Games Ads](https://support.google.com/adsense/answer/1705831) | access by application, eligibility not guaranteed |
| R17 | [Google Search JavaScript SEO basics](https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics) | rendering, JS, SSR/prerender |
| R17A | [Google Ad Placement API](https://developers.google.com/ad-placement) | interstitial and rewarded in H5 |
| R18 | [Block Search Indexing with noindex](https://developers.google.com/search/docs/crawling-indexing/block-indexing) | robots/noindex relationship |
| R19 | [Google site: search operator](https://developers.google.com/search/docs/monitor-debug/search-operators/all-search-site) | result not exhaustive, use URL Inspection |
| R20 | [Optimize INP](https://web.dev/articles/optimize-inp), [Web Vitals](https://web.dev/articles/vitals) | CWV thresholds and p75 assessment |
| R21 | [Google Search spam policies](https://developers.google.com/search/docs/essentials/spam-policies) | scaled content abuse and SEO spam |
| R22 | [Google Search Central documentation](https://developers.google.com/search/docs) | additional sitemap/canonical/structured data reference to check |
| R23 | [Render Deploy for Free](https://render.com/docs/free) | idle, robots response, ephemeral FS, plan limitations |
| R24 | [Supabase Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security) | grants, policies, service key bypass |
| R25 | [Supabase Production Security Checklist](https://supabase.com/docs/guides/security/production-checklist) | Data API, RLS, operational security |
| R26 | [Supabase official docs](https://supabase.com/docs) | verify pooling/realtime/backup based on actual plan |
| R27 | [Google Search Console help](https://support.google.com/webmasters/) | ownership, URL inspection, reports |
| R28 | [UU Nomor 27 Tahun 2022 — Pelindungan Data Pribadi (PDF BPK)](https://peraturan.bpk.go.id/Home/Download/224884/UU%20Nomor%2027%20Tahun%202022.pdf) | data pribadi, hak, anak, keuangan; legal scope evaluation |
| R29 | [PP No. 17 Tahun 2025 — Tata Kelola PSE dalam Pelindungan Anak](https://peraturan.bpk.go.id/Details/316698/pp-no-17-tahun-2025) | evaluate child-safety obligations and latest implementing rules |
| R30 | [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/) | accessibility engineering target; check actual criteria |
| R31 | [OWASP Application Security Verification Standard](https://owasp.org/www-project-application-security-verification-standard/) | security checklist reference for authorized audit |

## Penutup

Strategi terbaik bukan mengubah Meja Main menjadi blog berisi artikel panjang yang tidak relevan. Jadikan game yang benar-benar dapat dimainkan, panduan yang tepat, pengalaman multiplayer yang aman, dan informasi pengguna yang jujur sebagai inti produk. Pisahkan iklan dari gameplay dan data sensitif; susun konten orisinal berdasarkan fitur nyata; ukur resource dan jangan migrasi besar tanpa kebutuhan.

**Urutan utama:** audit faktual → kepatuhan & keamanan → arsitektur/reliability → kualitas game dan konten → consent dan ads readiness → QA/staged deploy → review oleh pemilik → monetisasi bertahap apabila Ready.

Blueprint ini tidak memastikan hasil review Google, tidak memastikan kepatuhan hukum tanpa penilaian implementasi aktual, dan tidak menyatakan repository/database/website telah diubah atau diuji. Gunakan sebagai spesifikasi kerja dan revisi berdasarkan hasil audit nyata.
