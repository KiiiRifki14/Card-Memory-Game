# Konteks Pekerjaan: Mic, Emote, dan Chat Online

- **Agent**: ChatGPT
- **Status**: DONE
- **Mulai Dikerjakan**: 2026-12-09 17:22 WIB
- **Selesai Dikerjakan**: 2026-12-09 17:34 WIB

## Daftar Pekerjaan yang Akan Dilakukan
- [x] Telusuri sinyal mic, status ikon, dan kontrol chat.
- [x] Perbaiki audio dan tata letak chat di seluruh room online.
- [x] Sediakan emote karakter di seluruh game online.
- [x] Verifikasi alur antar pemain dan jalankan pengujian.

## Target File yang Akan Disentuh
- `public/js/core/voiceChat.js`
- `public/js/core/app.js`
- `public/index.html`
- `public/styles.css`
- `public/styles.min.css`
- `public/games/shared/boardOnlineBase.js`
- `public/games/meja-memori/onlineClient.js`
- `public/games/uno-klasik/onlineClient.js`
- `public/games/catur/controller.js`
- `public/games/ludo-kayu/controller.js`
- `public/games/ular-tangga/controller.js`
- `public/games/urut-kilat/onlineClient.js`
- `public/games/catur/onlineClient.js`
- `public/games/ludo-kayu/onlineClient.js`
- `public/games/ular-tangga/onlineClient.js`
- `server/shared/roomEmote.js`
- `server/shared/roomVoice.js`
- `server/shared/routeHelper.js`
- `server/shared/roomBase.js`
- `server/games/meja-memori/routes.js`
- `server/games/meja-memori/roomManager.js`
- `server/games/uno-klasik/roomManager.js`
- `backend-rust/src/room/actor.rs`
- `backend-rust/src/protocol.rs`
- `tests/roomChat.test.js`
- `tests/voiceChat.test.js`

## Catatan & Hasil Akhir
Status ikon mic mengikuti atribut SVG. WebRTC memakai satu koneksi dua arah per pasangan, mempertahankan jalur dengar saat mute, dan memberi kontrol untuk memulai pemutaran jika diblokir browser. Emote karakter tersedia melalui panel chat bersama. Pesan cepat membungkus ke baris berikutnya.

151 tes Node.js dan 38 tes Rust lulus. Dua sesi Chrome per backend mengirim dan menerima audio dengan mikrofon simulasi di Catur, memeriksa ikon, mengirim emote, dan memeriksa tata letak chat mobile. Tes SSE memeriksa emote dan sinyal suara pada keenam game.

Pemeriksaan berlangsung di lingkungan lokal. Perangkat fisik dan relay TURN produksi belum diuji. Tiga sakelar audio terpisah dibahas sebagai tahap setelah perbaikan ini.
