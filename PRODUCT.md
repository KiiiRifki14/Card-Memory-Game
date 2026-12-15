# Meja Main

Meja Main adalah platform permainan meja dan adu ingatan berbahasa Indonesia. Pemain dapat berlatih sendiri, bermain bergiliran di satu perangkat, atau membuka room dan membagikan kode maupun tautan undangan. Akun umum tidak diperlukan. Peserta Mini Turnamen menggunakan verifikasi email.

## Katalog

| Permainan | Mode utama | Mekanik |
| --- | --- | --- |
| Meja Memori | Solo, lokal, online | Cocokkan 4–200 kartu dengan fase intip, combo, timer, dan 12 skill taktis |
| UNO | Solo melawan bot, lokal, online | Klasik, No Mercy, dan Kustom untuk 2–6 kursi, dengan opsi Jump-In dan pemilihan target kartu 7 |
| Urut Kilat | Solo, lokal, online | Hafalkan urutan cahaya dan bunyi pada papan 4, 6, atau 9 ubin. Turnamen memakai bracket 1v1 |
| Catur Kayu | Solo melawan bot, lokal, online dengan bot opsional | Jam 2+1, premove opsional, dan analisis pascapertandingan dengan estimasi akurasi |
| Ludo Kayu | Solo melawan bot, lokal, online | Mode Cepat, Wajib Makan, dan konfigurasi untuk 2–4 pemain |
| Ular Tangga Klasik | Solo melawan bot, lokal, online | Tujuh preset termasuk Peta Acak dan Mini 64, serta Petak Kejutan opsional |

## Alur utama

- Pembuka menampilkan katalog. Pemain memilih permainan di Arena dan mengatur mode pada halaman persiapan.
- Room publik muncul di direktori. Room privat menerima permintaan yang ditinjau host. Room menyimpan identitas game untuk memvalidasi kode undangan.
- Mini Turnamen menyediakan registrasi OTP, daftar tunggu, check-in, bagan eliminasi atau klasemen poin sesuai game, sengketa, survei, dan klaim hadiah.
- Chat, emote sesuai game, dan on-mic tersedia di room yang mendukungnya. Musik latar, efek suara, dan reduced motion dapat diatur sesuai preferensi.

## Implementasi

- Frontend SPA dan Canvas 2D ada di [public](public/). [app.js](public/js/core/app.js) menangani navigasi, sesi, dan integrasi game. Modul tiap game ada di [public/games](public/games/).
- [Backend Rust](backend-rust/) menyediakan room WebSocket, turnamen, email, dan feedback. [Server Node.js](server.js) menjalankan HTTP dan SSE dengan modul room di [server/games](server/games/).
- Browser memilih transport melalui `GET /api/health`. Kontrak validasi bersama ada di [shared/feedbackContract.json](shared/feedbackContract.json).
- [SYSTEM_CONTEXT.md](SYSTEM_CONTEXT.md) memuat inventaris teknis. [DESIGN.md](DESIGN.md) mencatat sistem visual. [Laporan UNO](docs/games/LAPORAN_MEKANISME_UNO_KLASIK.md) menjelaskan varian dan alur permainan.
