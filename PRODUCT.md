# PRODUCT.md - Meja Main

## Identitas Produk
- **Nama Platform**: Meja Main
- **Tagline**: Koleksi Permainan Meja & Adu Otak
- **Tujuan**: Platform web multi-permainan ringan tanpa login dan tanpa refresh halaman untuk bermain game meja & uji ingatan sendiri (Solo), bersama teman di satu perangkat (Lokal 2-4 pemain), maupun jarak jauh via kode room & tautan undangan (Online 2-4 pemain).
- **Alur Navigasi Platform Multi-Game**:
  1. **Landing Page (`#view-landing`)**: Pengenalan Meja Main, ringkasan katalog, keunggulan, dan tombol cepat `Masuk Room` di header.
  2. **Transisi Loading (`#loading-overlay`) -> Arena Pilih Game (`#view-hub`)**: Klik `Main Sekarang` menampilkan transisi loading singkat bertema kartu kayu lalu membawa pemain ke halaman khusus **Arena Pilih Game** dengan filter kategori (`Semua Game`, `Siap Dimainkan`, `Bisa Online Room`).
  3. **Lobi Spesifik per Permainan (`#view-setup`, `#view-seq-setup`)**: Mengklik suatu game di Arena Pilih Game membuka lobi khusus game tersebut.
  4. **Pemisahan Tegas Buat Room vs Masuk Room**: Di lobi **Meja Memori**, mode `Buat Room Baru` (`online_create`) dan `Masuk Room` (`online_join`) dipisah menjadi dua tab/halaman terpisah agar pemain tidak bingung antara menjadi Host atau memasukkan kode room teman.
  5. **Kode Room Terkunci per Game (`gameId`)**: Setiap room online menyimpan `gameId` (`meja-memori`), memeriksa `expectedGameId` di server (`POST /api/rooms/:code/join`) dan endpoint pratinjau (`GET /api/rooms/:code/info`), serta menyertakan `?game=meja-memori&room=KODE` pada tautan undangan sehingga kode room Meja Memori tidak pernah nyasar ke permainan lain.
- **Arsitektur Modular per Game**: Node.js ESM tanpa dependensi npm eksternal (`0` package), dipisah per domain di `server/games/<game>/`, `public/games/<game>/`, serta utilitas inti di `public/js/core/` dan `public/js/shared/`.

## Struktur Folder Kode
- `server.js`: Entry point HTTP + file statis (`public/`) dan router API modular per game.
- `server/games/meja-memori/`: `roomManager.js` (logika room online terkunci `gameId`, anti-cheat, & skill privat) dan `routes.js` (endpoint `/api/rooms/*`, `/api/rooms/:code/info`, + SSE).
- `server/games/uno-klasik/`: `roomManager.js` (server-authoritative UNO 108 kartu, `playerToken`, tiket SSE sekali pakai, timer giliran 60d, jeda tangkap 2d, & redaksi state rahasia) dan `routes.js` (endpoint `/api/uno/rooms/*`).
- `public/js/shared/`: `rules.js` (aturan grid, timer, giliran, pemenang) dan `symbols.js` (20 emblem vektor x 5 corak = 100 pasang).
- `public/js/core/`: `app.js` (shell navigasi, loading overlay, Arena Pilih Game, pemisah Buat/Masuk Room) dan `sound.js` (musik BGM 3 lagu + efek suara Web Audio).
- `public/games/registry.js`: Daftar metadata katalog permainan Meja Main (5 slot permainan).
- `public/games/meja-memori/`: `gameEngine.js`, `canvasBoard.js`, `onlineClient.js`, dan `skills.js`.
- `public/games/uno-klasik/`: `engine.js`, `cards.js`, `tableCanvas.js`, `localRunner.js`, dan `onlineClient.js`.
- `public/games/urut-kilat/`: `sequenceGame.js`.

## Katalog Permainan

### 1. Meja Memori (Siap Dimainkan)
Permainan mencocokkan pasangan kartu simbol klasik di atas kanvas meja hijau hutan.
- **Mode Bermain**:
  - **Main Solo**: Latihan fokus, skor tinggi lokal (`localStorage`), dan akses penuh ke skill taktis.
  - **1 Layar (2-4 Pemain)**: Bergiliran di satu perangkat dengan palet warna identitas P1-P4.
  - **Buat Room Baru (Host Online 2-4 Pemain)** & **Masuk Room (Tamu Online)**: Server-authoritative melalui kode room 6 karakter khusus `meja-memori` atau link undangan (`?game=meja-memori&room=KODE`), menggunakan SSE real-time dengan anti-cheat dan intipan skill privat per pemain.
- **Konfigurasi Fleksibel**:
  - Jumlah kartu: 4 sampai 200 kartu (genap, 100 pasang simbol unik).
  - Intip kartu awal: 0 sampai 30 detik (preset Mati, 0,5d, 1d..10d, atau bebas).
  - Batas waktu jawab per giliran: 0 (Bebas) sampai 60 detik (bawaan 7 detik; direset penuh setiap menebak benar; kartu ditutup & giliran pindah jika habis).
- **12 Skill Taktis Acak**: Setiap pemain menerima 3 skill acak berbeda saat ronde dimulai (bisa dimatikan via toggle).
- **Menyerah (Surrender)**: Modal konfirmasi eksplisit kapan saja.

### 2. UNO Klasik (Siap Dimainkan)
Permainan kartu dek resmi 108 kartu bergaya Petualangan Kartu Kayu (Solo vs Bot AI 2-4 kursi dan Online Room 2-4 pemain dengan token sesi & tiket SSE sekali pakai).
- **Aturan Resmi & Opsi Lobi**: Mode `Quick Match` (1 ronde) atau `Klasik 500 Poin`, aturan Wild `+4` (`Challenge` vs `Strict`), panggilan & tangkapan `UNO!`, jendela tangkap 2 detik pada penalti otomatis, serta toggle opsional `Izinkan Tumpuk (+2/+4)` (bawaan Mati).

### 3. Urut Kilat (Siap Dimainkan)
Permainan adu urutan pola & bunyi di atas papan ubin kayu berkanvas HTML5, dilengkapi pratinjau susunan ubin langsung di lobi.
- **Mode Bermain**: Solo (kejar rekor ronde di `localStorage`) dan 1 Layar 2-4 Pemain (2 nyawa per pemain).
- **Konfigurasi**: 4 ubin (2x2), 6 ubin (3x2), atau 9 ubin (3x3); tempo Santai, Normal, atau Kilat.

### 4. Ular Tangga Klasik & 5. Ludo Kayu (Segera Hadir)
Slot permainan papan berikutnya di **Arena Pilih Game** dan landing page yang secara jujur diberi label `Segera Hadir` dengan tombol nonaktif (`disabled`) dan penanda `TODO` di kode sumber hingga siap ditambahkan ke folder `public/games/` dan `server/games/`.
