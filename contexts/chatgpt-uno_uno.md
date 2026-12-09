# Konteks Pekerjaan: Jump-In, 7 Swap, dan UNO Lokal 1 Layar

- **Agent**: ChatGPT UNO
- **Status**: DONE
- **Mulai Dikerjakan**: 2026-12-09 14:30 WIB
- **Selesai Dikerjakan**: 2026-12-09 14:38 WIB

## Daftar Pekerjaan yang Akan Dilakukan
- [x] Tambahkan Jump-In opsional dengan pencocokan warna dan simbol yang sama.
- [x] Tambahkan pemilihan lawan 7 Swap dan pertahankan lawan berikutnya sebagai perilaku bawaan.
- [x] Tambahkan mode UNO lokal dengan serah perangkat dan kartu tersembunyi.
- [x] Verifikasi aturan, jaringan Node.js, dan tampilan satu layar.

## Target File yang Akan Disentuh
- `public/games/uno-klasik/engine.js`
- `public/games/uno-klasik/localRunner.js`
- `public/games/uno-klasik/onlineClient.js`
- `public/games/uno-klasik/tableCanvas.js`
- `server/games/uno-klasik/roomManager.js`
- `server/games/uno-klasik/routes.js`
- `backend-rust/src/games/uno.rs`
- `backend-rust/src/protocol.rs`
- `public/styles.css`
- `public/styles.min.css`
- `tests/unoKlasik.test.js`

## Catatan & Hasil Akhir
Integrasi antarmuka UNO sudah ditulis di `public/index.html` dan `public/js/core/app.js`. Kepemilikan kedua file dialihkan ke agen integrasi setelah pemeriksaan sintaks dan cache-busting.

- Jump-In opsional aktif untuk Solo dan Online. Kartu berwarna harus cocok dalam warna dan nilai. Mode 1 Layar menyimpan tangan pemain lain tetap tertutup dan memulai timer setelah pemain membuka kartunya.
- Pemilihan 7 Swap tersedia saat aturan 0/7 aktif. Tanpa pilihan, kartu ditukar dengan pemain aktif berikutnya. Rute Node.js dan pesan WebSocket meneruskan pilihan yang sama.
- Room turnamen Node.js mengirim metadata HUD dan dikeluarkan dari pencarian publik. Tombol menyerah di HUD memakai transportasi room yang aktif.
- Semua 44 pengujian UNO Node.js lulus. Pemeriksaan browser memastikan prompt serah perangkat muncul sebelum Pemain 1 dan Pemain 2 dapat membuka kartu masing-masing.
- Sintaks Rust lolos pemeriksaan `rustfmt`. Percobaan Cargo dalam sandbox terhambat akses DNS `static.crates.io`. Agen integrasi menangani pengujian Cargo menyeluruh.
