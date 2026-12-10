# Spesifikasi Game Baru: **Sambung Kata** (`sambung-kata`) — Meja Main

Dokumen ini adalah blueprint lengkap untuk membangun game ke-7 di **Meja Main**: **Sambung Kata** (Word Chain / Adu Sambung Suku Kata & Huruf Bahasa Indonesia) dengan nuansa **Meja Kayu / Tavern** yang menyatu dengan game lain, mendukung **Solo (vs Bot)**, **1 Layar (2–6 Pemain)**, **Online Room (2–6 Pemain)**, **Voice Chat / Emote / Room Chat**, dan **Mini Turnamen**.

> **Catatan Wajib untuk Agent Eksekutor:**
> 1. Sebelum mulai mengedit kode, **wajib** cek `contexts/*.md` dan buat file konteks baru di `contexts/chatgpt_sambung-kata.md` (`Status: IN_PROGRESS`, isi `Mulai Dikerjakan`, biarkan `Selesai Dikerjakan: -` sampai selesai & terverifikasi).
> 2. Jaga **paritas aturan & validasi** antara Frontend (`public/games/sambung-kata/`), Backend Node.js (`server.js` / `server/`), dan Backend Rust (`backend-rust/src/`).
> 3. Setiap edit `public/styles.css` wajib menjalankan `npm run build:css` dan bump `?v=` di `public/index.html`.
> 4. Di akhir, wajib jalankan `npm test` dan `cargo test` (di `backend-rust/`) serta update file konteks menjadi `DONE`.

---

## 1. Identitas & Konsep Game

- **Slug / GameId**: `sambung-kata`
- **Nama Tampilan**: `Sambung Kata`
- **Tagline**: *Adu cepat menyambung kata Bahasa Indonesia sebelum waktu meja habis.*
- **Kategori Arena / Hub**: Game Pesta & Kata (`2–6 Pemain`, Solo / 1 Layar / Online / Turnamen 1v1).
- **Nuansa Visual**:
  - Meja kayu hangat dengan kartu/ubin huruf kayu di tengah meja yang menampilkan **kata aktif** dan **awalan wajib** (highlight hijau/emas pada 1 huruf terakhir atau 2 huruf terakhir tergantung mode).
  - Cincin avatar pemain mengelilingi meja (2–6 kursi) lengkap dengan indikator **nyawa (hati)**, **timer giliran** (progress ring / bar menyusut), **skor / combo**, dan gelembung kata terakhir yang dijawab pemain.
  - Suara efek kayu/kertas saat kata diterima, bunyi *buzz/thud* saat salah/timeout, dan detak waktu 3 detik terakhir (integrasi dengan `sfx.js` / audio manager yang ada).

---

## 2. Mode Permainan & Pengaturan Meja

### A. Tiga Mode Utama
1. **Main Solo (vs Bot AI)**
   - Pemain melawan **1–3 Bot** dengan pilihan tingkat kesulitan Bot: `Santai`, `Normal`, `Cerdas`.
   - Bot memiliki jeda berpikir natural (mis. 1.2s–3.5s) dan kamus internal terkurasi agar terasa manusiawi (tidak selalu instan atau kata langka terus).
2. **1 Layar (2–6 Pemain Lokal)**
   - Pemain duduk bergiliran di satu perangkat, mengetik atau memilih huruf di layar.
   - Tidak perlu mekanik tutup tangan karena semua kata bersifat terbuka di meja.
3. **Main Online (2–6 Pemain + Penonton)**
   - Mendukung room **Publik** (tampil di daftar Room Aktif) dan **Privat** (butuh ACC Host + join request).
   - Terintegrasi penuh dengan **Room Chat**, **Emote**, **Voice Chat (`/api/voice/ice`)**, **Reconnect**, **Rematch**, dan **Kembali ke Lobi**.
   - Opsional: **Mini Turnamen 1v1** (duel eliminasi 1 lawan 1 dengan aturan nyawa/poin standar).

### B. Opsi Setup Meja
- **Jumlah Pemain**: `2`, `3`, `4`, `5`, `6` (untuk 1 Layar & Online) atau `1v1`..`1v3 Bot` (Solo).
- **Aturan Sambung**:
  - `Huruf Terakhir` (mis. `meja` -> awalan `a...`, contoh `apel`) — ramah pemula / cepat.
  - `2 Huruf Terakhir` (mis. `meja` -> awalan `ja...`, contoh `jalan`) — lebih menantang.
  - `Suku Kata / Adaptif` (opsional/lanjutan: jika 2 huruf terakhir sulit seperti `ng`/`ny` atau konsonan ganda, fallback yang jelas ke aturan 2 huruf terakhir dengan indikator eksplisit di UI). *Rekomendasi awal: mulai dengan `1 Huruf Terakhir` dan `2 Huruf Terakhir` agar aturan 100% deterministik.*
- **Timer per Giliran**: `10 dtk` (Kilat), `15 dtk` (Normal), `25 dtk` (Santai).
  - Opsional akselerasi: setiap 5 giliran sukses berturut-turut, timer turun `-1 dtk` (minimum `6 dtk`) supaya ronde tidak berlarut-larut.
- **Nyawa Awal**: `2 Nyawa`, `3 Nyawa` (default), `5 Nyawa`.

---

## 3. Aturan Inti & Validasi Kata

1. **Kata Pemantik Awal**:
   - Di awal ronde (dan setiap kali semua pemain stuck atau nyawa pemain berkurang lalu ronde reset kata), server/engine memilih **kata pemantik acak** yang aman dan memiliki banyak lanjutan (panjang 4–7 huruf, akhiran umum seperti `a, i, u, e, o, k, n, r, s, t`).
2. **Syarat Jawaban Sah**:
   - Hanya huruf alfabet `a-z` (dinormalisasi lowercase & trim spasi, tanpa angka/tanda baca/spasi).
   - Panjang minimal **3 huruf** (atau **4 huruf** pada mode 2 Huruf Terakhir agar tidak terlalu pendek, misalnya minimal `prefix.length + 1` dan minimal `3`).
   - Harus diawali tepat oleh `requiredPrefix` (1 atau 2 huruf terakhir dari kata sebelumnya).
   - **Tidak boleh mengulang kata** yang sudah pernah dipakai dalam pertandingan/ronde berjalan (`usedWords` set).
   - **Terdaftar di Kamus Kata Indonesia** (`kbbi` / daftar kata baku + kata umum terkurasi).
3. **Penalti & Eliminasi**:
   - Jika pemain mengirim kata **tidak valid** (salah awalan, sudah dipakai, atau tidak ada di kamus):
     - Tampilkan alasan penolakan singkat & jelas di kolom input (mis. *"Harus diawali 'JA'"*, *"Kata sudah dipakai"*, *"Kata tidak ditemukan di kamus"*).
     - Pemain **tidak langsung kehilangan nyawa** saat masih ada waktu — boleh mencoba mengetik ulang sampai timer habis! (Mencegah salah ketik langsung mati).
   - Jika **timer giliran habis (`0 dtk`)**:
     - Pemain kehilangan **1 Nyawa**, terdengar efek gagal, lalu giliran berpindah ke pemain berikutnya yang masih hidup.
     - Kata pemantik tetap atau di-refresh bila pemain meminta/gagal di awalan buntu (mis. jika 2 pemain berturut-turut timeout pada kata yang sama, otomatis ganti kata pemantik baru agar meja tidak macet).
   - Jika nyawa pemain mencapai `0`, statusnya menjadi **Gugur (Eliminasi)** dan tetap bisa menonton sampai pemenang terakhir ditentukan.
4. **Skoring & Bonus**:
   - Kata diterima: `+10` poin dasar + `+2` per huruf di atas 4 huruf (maks bonus panjang `+10`).
   - Jawab cepat (`< 4 detik`): bonus kecepatan `+5` ("Kilat!").
   - Pemenang: pemain terakhir yang bertahan (`last player standing`).

---

## 4. Sumber Kamus Kata (Offline-First & Ringan)

Kamus harus **100% lokal (tanpa API eksternal)** agar instan (`< 1ms` lookup), deterministik antara client & server, dan lolos sandbox/offline:

1. **Format Data**:
   - Simpan 1 sumber data kanonik, misalnya `shared/data/sambung-kata-words.json` atau `public/games/sambung-kata/words.json` (array string lowercase terurut atau newline-delimited `.txt`), dan di-embed / diload oleh:
     - Frontend (`public/games/sambung-kata/`) untuk mode Solo & 1 Layar + validasi hint UI.
     - Node.js (`server/`) untuk room online Node.
     - Rust (`backend-rust/src/games/sambung_kata.rs` via `include_str!`) untuk room online Rust.
2. **Target Ukuran & Kurasi**:
   - Sekitar **8.000 – 25.000 kata dasar & kata umum Bahasa Indonesia** (3–12 huruf, tanpa kata berimbuhan aneh/singkatan/kata kotor).
   - Pastikan setiap prefix 2-huruf yang sering muncul memiliki cukup banyak kata lanjutan, dan simpan daftar `starterWords` terpisah (~200–500 kata) yang dijamin punya banyak cabang.
3. **Pencegahan Jalan Buntu**:
   - Jika `2-huruf` terakhir dari sebuah kata tidak memiliki kata lanjutan yang belum terpakai di kamus, engine otomatis memicu status *"Akhiran buntu! Kata baru diundi"* atau menolak kata yang berujung buntu jika hanya tersisa 0 opsi di kamus.

---

## 5. Rencana Integrasi Teknis di Repo Meja Main

### 5.1 Frontend (`public/`)
1. **Hub & Navigasi (`public/index.html`, `public/js/core/app.js`, `public/js/core/arenaCatalog.js`)**:
   - Tambahkan kartu game **Sambung Kata** di Hub/Arena dan modal aturan di `#rules-modal`.
   - Tambahkan section `#view-sambung-kata-setup` (ikuti pola layout `.setup-grid` 2 kolom yang rapi, pill selector `.mini-pill-group.is-two` untuk `Publik` / `Privat`, tidak pakai raw `<select>` putih polos) dan `#view-sambung-kata-game`.
2. **Modul Game (`public/games/sambung-kata/`)**:
   - `dictionary.js`: loader & indexer kamus (`Set` untuk lookup `O(1)`, indeks berdasarkan `prefix` 1-huruf & 2-huruf untuk Bot AI & deteksi jalan buntu).
   - `engine.js`: state machine murni (bisa dites unit test di Node tanpa DOM, mirip `ludo-kayu` / `urut-kilat`).
   - `bot.js`: AI Bot (`Santai` / `Normal` / `Cerdas`) dengan pemilihan kata bervariasi & delay realistis.
   - `renderer.js`: rendering meja kayu, lingkaran avatar pemain, kartu kata aktif dengan highlight awalan, riwayat 5–8 kata terakhir, timer bar, dan animasi floating feedback (`+15!`, `Kilat!`, `-1 Nyawa`).
   - `controller.js`: input keyboard/on-screen submit, integrasi solo/lokal/online WebSocket, voice chat bar, chat, emote, dan sound effects.
3. **Styling (`public/styles.css` -> `npm run build:css` -> `public/styles.min.css`)**:
   - Gunakan palette kayu & brass Meja Main (`#FFFDF8`, `#2E2013`, `#C89B3C`, `#1E5C3A`).
   - Pastikan **responsif mobile** (keyboard virtual HP tidak menutupi kotak kata aktif & input ketik!).

### 5.2 Backend Rust (`backend-rust/src/`)
1. `protocol.rs`: tambahkan `GameId::SambungKata` (`"sambung-kata"`), plus payload aksi game (mis. `submit_word`, `pass` opsional, dan snapshot state game: `currentWord`, `requiredPrefix`, `turnDeadlineMs`, `players` dengan `lives`/`score`/`alive`, `history`, `lastError`).
2. `games/sambung_kata.rs`: implementasi `GameEngine` untuk `SambungKata` lengkap dengan kamus `include_str!`, timer tick timeout otomatis di `RoomActor` (penting: server otoritatif mengecek timeout giliran agar pemain tidak bisa curang menahan timer!), eliminasi, dan penentuan pemenang.
3. `tournament.rs`: daftarkan `sambung-kata` sebagai game yang valid untuk Mini Turnamen 1v1 jika didukung.

### 5.3 Backend Node.js (`server.js` & `server/`)
1. Tambahkan dukungan `sambung-kata` di endpoint/room registry Node.js (atau adapter yang selaras dengan test suite & fallback Node).
2. Pastikan format config room, aturan validasi, dan skema pesan sinkron dengan `backend-rust`.

---

## 6. Pengujian Wajib (`tests/` & `backend-rust/`)

1. **Unit Test Node.js (`tests/sambungKata.test.js`)**:
   - Validasi huruf awal (1 huruf & 2 huruf), penolakan kata duplikat, penolakan karakter non-alfabet, penolakan kata di luar kamus.
   - Simulasi timeout mengurangi nyawa hingga eliminasi & menentukan pemenang terakhir.
   - Perilaku Bot memilih kata yang valid sesuai level kesulitan.
   - Tidak ada jalan buntu fatal pada `starterWords`.
2. **Unit Test Rust (`backend-rust/src/games/sambung_kata.rs`)**:
   - Paritas aturan validasi kata, giliran, timeout, eliminasi, dan menang/kalah.
3. **UI & Responsive Check**:
   - Cek tampilan Setup & Meja Game di desktop (`1280x720`) dan mobile (`390x844`) termasuk saat input fokus.
