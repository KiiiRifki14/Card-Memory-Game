# Konteks Pekerjaan: Cleanup & Bugfix Lanjutan

- **Agent**: Antigravity
- **Status**: DONE
- **Mulai Dikerjakan**: 2026-12-09 15:34 WIB
- **Selesai Dikerjakan**: 2026-12-09 15:37 WIB

## Daftar Pekerjaan yang Akan Dilakukan
- [x] Perbaiki bug `state.rules?.wajibMakan` di bot Ludo Kayu (`public/games/ludo-kayu/bot.js`) + perbarui cache-buster & tambah unit test di `tests/ludoKayu.test.js`.
- [x] Hapus 7 blok duplikat `.rules-panel` yang tersisip di dalam modal lain pada `public/index.html` (sisakan tepat 7 panel asli di `#rules-modal`).
- [x] Hapus 3 blok duplikat `html.is-css-swapping *` di `public/styles.css`, jalankan `npm run build:css` untuk memperbarui `public/styles.min.css`, dan bump `?v=` di `public/index.html`.
- [x] Hapus 2 item `dead_code` di `backend-rust/src/games/chess.rs` (`INITIAL_FEN`) dan `backend-rust/src/games/ludo.rs` (`valid_tokens_for`).
- [x] Jalankan verifikasi penuh (`npm test`, `cargo test`, `git diff --check`) dan tutup konteks pekerjaan.

## Target File yang Akan Disentuh
- `public/games/ludo-kayu/bot.js`
- `public/games/ludo-kayu/controller.js`
- `public/js/core/app.js`
- `tests/ludoKayu.test.js`
- `public/index.html`
- `public/styles.css`
- `public/styles.min.css`
- `backend-rust/src/games/chess.rs`
- `backend-rust/src/games/ludo.rs`

## Catatan & Hasil Akhir
- `public/games/ludo-kayu/bot.js`: perbaikan `state.rules?.mustCaptureToEnterHome` -> `state.rules?.wajibMakan`, cache-buster `bot.js?v=40` di `public/games/ludo-kayu/controller.js` & `controller.js?v=57` di `public/js/core/app.js`, serta penambahan unit test #11 di `tests/ludoKayu.test.js`.
- `public/index.html`: menghapus 7 blok duplikat `.rules-panel` (tersisa tepat 7 panel asli di `#rules-modal`) dan bump `/styles.min.css?v=91`.
- `public/styles.css` & `public/styles.min.css`: menghapus 3 blok duplikat `html.is-css-swapping *` (tersisa 1 blok) lalu rebuild via `npm run build:css` (`308521 B -> 248309 B`).
- `backend-rust/src/games/chess.rs` & `ludo.rs`: menghapus `INITIAL_FEN` dan `valid_tokens_for` yang tidak terpakai (0 compiler code warnings).
- **Verifikasi**: `npm test` **148/148 lulus** (20 suites); `cargo test` (via `vcvars64.bat`) **38/38 lulus**; `git diff --check` lulus (exit 0).
