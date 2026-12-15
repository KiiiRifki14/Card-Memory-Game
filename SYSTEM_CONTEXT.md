# SYSTEM_CONTEXT.md — Konteks Teknis Lengkap Meja Main

> **Dokumen Master Onboarding AI Agent (ChatGPT / Coding Agent)**  
> **Pembaruan lokal** — 2026-12-11, berbasis commit `6998912` (`origin/main`). Perubahan terbaru dicatat pada Bagian 19 di bawah.
> **Repositori**: `https://github.com/KiiiRifki14/Card-Memory-Game.git`  
> **Domain Produksi**: `https://mejamain.web.id`  
> **Lokasi File**: `d:\Card Memory Game\SYSTEM_CONTEXT.md`

---

## 1. Metadata Proyek, Dokumentasi & Konvensi Rekayasa

### 1.1 Identitas Proyek
- **Nama Platform**: **Meja Main** (`package.json`: `"name": "meja-main"`, `"version": "1.0.0"`, `"type": "module"`).
- **Deskripsi**: Platform web multi-permainan meja dan adu otak berbasis **HTML5 Canvas 2D** + **Vanilla ES Modules** tanpa login wajib dan tanpa refresh halaman (SPA), mendukung mode **Solo / vs Bot AI**, **Lokal 1 Layar**, **Online Room** (kode 6 karakter, tautan undangan, & Server Browser), serta **Mini Turnamen** (registrasi Email OTP, bracket/points otomatis, mediasi sengketa, dan klaim hadiah terenkripsi).
- **Bahasa Antarmuka**: **Bahasa Indonesia** (seluruh copy UI, label error, email transaksional, dan aturan permainan menggunakan Bahasa Indonesia).

### 1.2 Dokumentasi Proyek

- [PRODUCT.md](PRODUCT.md) memuat katalog aktif dan alur produk.
- [DESIGN.md](DESIGN.md) memuat sistem visual, aset, dan prinsip antarmuka.
- [LAPORAN_MEKANISME_UNO_KLASIK.md](docs/games/LAPORAN_MEKANISME_UNO_KLASIK.md) memuat mekanisme UNO saat ini.
- `registry.js` menyimpan metadata katalog. `heroPreview.js` menyimpan pratinjau kanvas lama. Beranda aktif memakai ilustrasi WebP.
- Periksa berkas `contexts/` berstatus `IN_PROGRESS` dan catat target berkas serta waktu mulai WIB sebelum mengedit. Saat selesai, tandai `DONE`, isi waktu selesai, dan catat hasil.

### 1.3 Konvensi & Aturan Rekayasa Wajib
1. **Zero External Runtime Dependencies (Node.js & Frontend)**:
   - `package.json` memiliki **0 `dependencies`** dan **0 `devDependencies`**. Frontend murni ES Modules (`public/`), tanpa bundler/framework (tanpa React/Vite/Tailwind), dan Node.js hanya memakai modul inti `node:*`.
   - Backend utama modern ditulis dalam **Rust** (`backend-rust/`, Axum 0.8 + Tokio) sementara `server.js` + `server/` adalah backend **Node.js** yang masih dipelihara untuk kompatibilitas dan test suite `npm test`.
2. **Aturan CSS & Cache-Busting**:
   - Edit styling di `public/styles.css`, lalu **WAJIB** jalankan `npm run build:css` (`node scripts/minify-css.mjs`) untuk memperbarui `public/styles.min.css`.
   - Jika mengubah `styles.min.css` atau modul JS yang di-import statis/dinamis, perbarui query version `?v=...` di `public/index.html` atau `public/js/core/app.js` karena aset `.css`/`.js` dengan query `?v=` di-cache `immutable` 1 tahun!
3. **Kesadaran Dual-Backend (Rust vs Node.js)**:
   - Frontend mendeteksi transport secara otomatis via `GET /api/health` (`ws: true` → WebSocket Rust `/ws`; jika tidak → REST + SSE Node.js).
   - Perubahan aturan game, endpoint API, atau skema turnamen/feedback harus menjaga paritas antara `backend-rust/src/` dan `server/` + `public/games/`.
4. **Kontrak Silang Validasi Feedback (`shared/feedbackContract.json`)**:
   - Seluruh batas panjang, 5 topik, `APP_VERSION = "2026.12"`, aturan normalisasi Unicode, deteksi low-quality, dan 15 golden fixture diuji silang di `public/js/core/feedbackValidation.js`, `server/shared/feedbackStore.js`, dan `backend-rust/src/feedback.rs`.
5. **Keamanan & Privasi UI**:
   - **Dilarang** menampilkan nama environment variable rahasia (misalnya `FEEDBACK_ADMIN_KEY`, `TOURNAMENT_ADMIN_KEY`, `PAYOUT_ENCRYPTION_KEY`) di teks UI atau prompt kepada pengguna.

### 1.4 Daftar Isi (Table of Contents)
1. [Metadata Proyek, Dokumentasi & Konvensi Rekayasa](#1-metadata-proyek-peringatan-dokumen-lama--aturan-wajib-ai-agent)
2. [Ringkasan Eksekutif & Arsitektur Sistem](#2-ringkasan-eksekutif--arsitektur-sistem)
3. [Struktur Repositori & Inventaris File Lengkap](#3-struktur-repositori--inventaris-file-lengkap)
4. [Backend Rust (`backend-rust/`) — Arsitektur, Actor Model & Protokol WebSocket `/ws`](#4-backend-rust-backend-rust--arsitektur-actor-model--protokol-websocket-ws)
5. [Backend Node.js (`server.js` & `server/`) — Arsitektur HTTP/SSE & Modul Shared](#5-backend-nodejs-serverjs--server--arsitektur-httpsse--modul-shared)
6. [Spesifikasi Lengkap Seluruh 6 Permainan](#6-spesifikasi-lengkap-seluruh-6-permainan)
7. [Sistem Mini Turnamen (End-to-End)](#7-sistem-mini-turnamen-end-to-end)
8. [Layanan Email Transaksional (`email.rs` & `emailService.js`)](#8-layanan-email-transaksional-emailrs--emailservicejs)
9. [Sistem Feedback & Kontrak Silang (`shared/feedbackContract.json`)](#9-sistem-feedback--kontrak-silang-sharedfeedbackcontractjson)
10. [Frontend Core Shell, Navigasi SPA, Recovery & Lazy Loading](#10-frontend-core-shell-navigasi-spa-recovery--lazy-loading)
11. [Fitur Sosial In-Room: Draggable Chat, Emotes & WebRTC Voice Chat](#11-fitur-sosial-in-room-draggable-chat-emotes--webrtc-voice-chat)
12. [Sistem Audio (`sound.js`)](#12-sistem-audio-soundjs)
13. [Sistem Desain, Aset Visual, Mobile UX, PageSpeed, A11y, Shortcuts & AdSense](#13-sistem-desain-aset-visual-mobile-ux-pagespeed-a11y-shortcuts--adsense)
14. [Keamanan, Rate Limiting & Privacy Architecture](#14-keamanan-rate-limiting--privacy-architecture)
15. [Environment Variables, Build & Deployment (Docker, GHCR, Render)](#15-environment-variables-build--deployment-docker-ghcr-render)
16. [Test Suite & Kualitas Kode](#16-test-suite--kualitas-kode)
17. [Daftar Lengkap Bug Teridentifikasi, Kesenjangan Paritas Tersisa (Rust vs Node.js) & Tech Debt](#17-daftar-lengkap-bug-teridentifikasi-24-kesenjangan-paritas-rust-vs-nodejs--tech-debt)
18. [Quick-Start Guide & Checklist Sinkronisasi untuk AI Agent](#18-quick-start-guide--checklist-sinkronisasi-untuk-ai-agent)

---

## 2. Ringkasan Eksekutif & Arsitektur Sistem

### 2.1 Gambaran Umum Platform
Meja Main menggabungkan **7 permainan meja & kartu/pola** dalam satu SPA ringan bertema **"Petualangan Kartu Kayu"**:
1. **Meja Memori** (`meja-memori`) — Memory card matching 4–200 kartu dengan 12 skill taktis acak.
2. **UNO Klasik / No Mercy / Kustom** (`uno-klasik`) — Permainan kartu 2–6 pemain (Classic 108, Extreme 227, No Mercy 174, atau Custom) dengan Bot AI.
3. **Urut Kilat** (`urut-kilat`) — Adu ingatan pola ubin dan nada pentatonik. Solo, lokal, online Rust/Node.js, dan Mini Turnamen bracket 1v1.
4. **Catur Kayu** (`catur`) — Catur aturan FIDE lengkap, 4 level Bot AI berbasis Web Worker, dan Post-Game Analyzer.
5. **Ludo Kayu** (`ludo-kayu`) — Ludo papan kayu 2–4 pemain, opsi Quick Mode, Wajib Makan, dan Bot AI taktis.
6. **Ular Tangga Klasik** (`ular-tangga`) — 2–6 pemain, 7 preset peta (termasuk Random prosedural & Mini 64), Petak Kejutan, dan Bot AI.
7. **Sambung Kata** (`sambung-kata`) — Adu cepat menyambung kata Bahasa Indonesia (kamus lokal 18.279 kata), mode awalan 1/2 huruf, timer akselerasi, Bot AI, 1 Layar, Online 2–6 pemain, dan Mini Turnamen.

### 2.2 Diagram Arsitektur Sistem

```text
+-----------------------------------------------------------------------------------+
|                        BROWSER SPA (public/index.html)                            |
|  - Vanilla ESM Core: app.js, tournament.js (lazy), wsClient.js, sound.js,         |
|    voiceChat.js, feedbackValidation.js, fonts.js, ruleCardsRenderer.js            |
|  - 6 HTML5 Canvas 2D Game Modules: meja-memori, uno-klasik, urut-kilat,           |
|    catur (+ botWorker.js Web Worker), ludo-kayu, ular-tangga                      |
|  - Storage: localStorage (prefs/PB/saved tournaments), sessionStorage (recovery)  |
+-------------------+-----------------------------------+---------------------------+
                    |                                   |
     GET /api/health (Transport Auto-Detect)            | WebRTC Mesh (Audio P2P)
     +--------------+--------------+                    v
     |                             |        Google STUN (stun/1/2.l.google.com:19302)
     v (ws: true — Utama)          v (fallback)
+--------------------------+  +--------------------------+
|  RUST BACKEND (Axum 0.8) |  | NODE.JS BACKEND (ESM)    |
|  backend-rust/src/       |  | server.js + server/      |
|  - WS /ws (multiplexed)  |  | - HTTP POST + SSE Events |
|  - Tokio RoomActor /room |  | - 6 RoomManagers         |
|  - 6 GameEngine impls    |  | - REST Tournament/FB     |
|  - 2s Tournament tick    |  | - 2s Tournament tick    |
+------------+-------------+  +-------------+------------+
             |                              |
             +--------------+---------------+
                            |
        +-------------------+-------------------+
        v                                       v
+---------------------------+     +-----------------------------------+
| Disk Persistence (./data) |     | Layanan Eksternal                 |
| - data/tournaments.json   |     | - Resend API / Brevo API / Console|
| - data/feedback.jsonl     |     | - Google Fonts (Baloo 2 & Nunito) |
+---------------------------+     | - Google AdSense (deferred)       |
                                  +-----------------------------------+
```

### 2.3 Perbandingan Tingkat Tinggi: Backend Rust vs Backend Node.js

| Dimensi | Backend Rust (`backend-rust/src/`) | Backend Node.js (`server.js` + `server/`) |
|---|---|---|
| **Peran Saat Ini** | Server produksi utama (GHCR image `Dockerfile.rust`, port `10000`) | Server legacy / lokal (`npm start`, port `3000`) & target utama `npm test` |
| **Transport Real-Time** | Single multiplexed WebSocket (`GET /ws`, `ClientMessage`/`ServerMessage`) | HTTP `POST` aksi + SSE (`GET .../events`) per game |
| **Model Konkurensi Room** | `DashMap` `RoomRegistry` + Tokio task `RoomActor` zero-polling (`tokio::select!`) | 6 manager in-memory (`RoomManager`, `UnoRoomManager`, dan 4 subclass `BoardRoomManagerBase`) |
| **Cakupan Game Online** | **Semua 6 game** (termasuk `urut-kilat` via `games/sequence.rs`) | **6 game**, termasuk Urut Kilat lewat HTTP + SSE |
| **Keamanan Sesi Meja Memori** | Token pemain, sesi WS, dan `conn_id` | `X-Player-Token` dan tiket SSE sekali pakai |
| **Otomatisasi Mini Turnamen** | Room WebSocket, 60 detik persiapan, kuota reconnect 180 detik, Bo3/tiebreak, finalisasi otomatis | Room HTTP/SSE dengan tiket peserta, batas waktu yang sama, Bo3/tiebreak, finalisasi otomatis |
| **CORS & Kompresi** | `CompressionLayer` (gzip/br) + `CorsLayer` opsional via `ALLOWED_ORIGIN` | Strict Same-Origin saja, tanpa CORS header, tanpa kompresi |
| **Enkripsi Payout** | AES-256-GCM Base64, baca format hex lama | AES-256-GCM Base64, baca format hex lama |

---

## 3. Struktur Repositori & Inventaris File Lengkap

### 3.1 File Konfigurasi, Build, Kontrak & Dokumentasi Root
- `package.json` (`15` baris) — metadata `meja-main`, scripts: `start`, `build:css`, `test`, `engines: node >=20.0.0`, 0 dependensi.
- `Dockerfile` & `Dockerfile.node` (`21` baris, identik) — container produksi Node.js (`node:22-alpine`, port `3000`, healthcheck `/api/health`).
- `Dockerfile.rust` (`45` baris) — multi-stage `cargo-chef` + `debian:trixie-slim`, instal `ca-certificates` & `curl`, buat `/app/data`, user `appuser`, port `10000`, `PUBLIC_DIR=/app/public`.
- `render.yaml` (`9` baris) — konfigurasi Render free Docker service (`meja-main`, `healthCheckPath: /api/health`).
- `.github/workflows/build-rust-image.yml` (`52` baris) — CI push image Rust ke GHCR (`rust-latest` & `rust-<sha>`) saat `backend-rust/**`, `public/**`, atau `Dockerfile.rust` berubah.
- `scripts/minify-css.mjs` (`101`/`116` baris) — minifier CSS custom zero-dependency (`public/styles.css` → `public/styles.min.css`).
- `shared/feedbackContract.json` (`170` baris) — kontrak validasi feedback lintas JS & Rust + 15 golden test fixture.
- `data/tournaments.json` (`61` baris) — penyimpanan JSON turnamen (saat ini berisi 1 contoh turnamen `"YQ7C5E"` berstatus `registration`).
- `PRODUCT.md`, `DESIGN.md`, `docs/games/LAPORAN_MEKANISME_UNO_KLASIK.md` — dokumentasi produk, desain, dan UNO yang diperbarui.

### 3.2 Backend Rust (`backend-rust/`)
- `backend-rust/Cargo.toml` (`27` baris) — manifest crate `meja-main-server` v0.1.0, Rust edition `2024`.
- `backend-rust/src/main.rs` (`~3.062` baris) — router Axum, static fallback, middleware security/cache/rate-limit, OG SSR, background 2s tournament tick, semua handler HTTP Feedback & Turnamen.
- `backend-rust/src/config.rs` — parsing konfigurasi server (`AppConfig`). Konfigurasi TURN dibaca oleh handler ICE.
- `backend-rust/src/protocol.rs` (`~382` baris) — `GameId`, `Visibility`, 41 `ClientMessage`, 14 `ServerMessage`, DTO chat/emote/voice/join-request.
- `backend-rust/src/ws.rs` (`~792` baris) — handler upgrade `/ws`, validasi Origin, rightmost XFF IP extraction, `WsConnectionGuard`, heartbeat `75s`, 5-strike abuse guard, session switching.
- `backend-rust/src/room/registry.rs` (`~277` baris) — `RoomRegistry` (`DashMap`), per-IP limits, rate-limit buckets + OOM GC, `sanitize_name`, `timing_safe_eq`.
- `backend-rust/src/room/actor.rs` (`~2.758` baris) — `RoomActor` zero-polling loop, lifecycle room publik/privat/turnamen, join requests, grace period, spectators, voice relay, host migration.
- `backend-rust/src/chat.rs` (`~254` baris) — `RoomChatState`, 33 pola berbahaya, cooldown `600ms` / burst `6/8s`, history `60`, HMAC `senderTag`, isolasi history per `joined_seq`.
- `backend-rust/src/feedback.rs` (`~1.087` baris) — `FeedbackStore` JSONL (`max 2000`), validasi terstruktur & general, deteksi low-quality, idempotency, anonymization, admin key.
- `backend-rust/src/email.rs` (`~502` baris) — `EmailService` (Resend, Brevo, Console) via `curl -K -` stdin + 10 template HTML/teks.
- `backend-rust/src/tournament.rs` (`~7.099` baris) — `TournamentStore`, OTP, waitlist, bracket N-1 tanpa BYE, points mode, room specs, dispute, payout claim & enkripsi, audit log.
- `backend-rust/src/games/mod.rs` (`~100` baris) — trait `GameEngine` & tipe bersama.
- `backend-rust/src/games/memory.rs` (`~1.537` baris) — engine Meja Memori + 12 skill.
- `backend-rust/src/games/uno.rs` (`~4.676` baris) — engine UNO Classic, No Mercy, Custom + bot AI.
- `backend-rust/src/games/sequence.rs` (`~581` baris) — engine Urut Kilat online.
- `backend-rust/src/games/chess.rs` (`~1.793` baris) — engine Catur FIDE + Armageddon.
- `backend-rust/src/games/ludo.rs` (`~1.070` baris) — engine Ludo Kayu + bot AI.
- `backend-rust/src/games/snakes.rs` (`~1.212` baris) — engine Ular Tangga + 7 preset + bot AI.

### 3.3 Backend Node.js (`server.js` & `server/`)
- `server.js` (`1.363`–`1.439` baris) — server HTTP/SSE ESM zero-dep, static hardening, security headers/CSP, rate limiting, OG injection, seluruh route Turnamen, Feedback, & per-game.
- `server/shared/roomBase.js` (`~661`–`718` baris) — `BoardRoomManagerBase` (dipakai Catur, Ludo, Ular Tangga).
- `server/shared/roomChat.js` (`~152`–`171` baris) — utilitas chat room, anti-XSS, HMAC tag, join cursor.
- `server/shared/roomVoice.js` (`~75`–`84` baris) — relay signaling WebRTC via SSE.
- `server/shared/routeHelper.js` (`~306`–`339` baris) — 20 route bersama + tiket SSE sekali pakai `30s`.
- `server/shared/feedbackStore.js` (`~437`–`467` baris) — JSONL feedback store & admin filter/anonymization.
- `server/shared/emailService.js` (`~369` baris) — layanan email Resend/Brevo/Console via `fetch`.
- `server/shared/tournamentStore.js` (`~3.557` baris) — store turnamen Node.js + AES-256-GCM payout encryption.
- `server/games/meja-memori/{roomManager.js, routes.js}` (`~1.517 + 297` baris).
- `server/games/uno-klasik/{roomManager.js, routes.js}` (`~1.483 + 464` baris).
- `server/games/catur/{roomManager.js, routes.js}` (`~318 + 49` baris).
- `server/games/ludo-kayu/{roomManager.js, routes.js}` (`~388 + 64` baris).
- `server/games/ular-tangga/{roomManager.js, routes.js}` (`~334 + 50` baris).

### 3.4 Frontend (`public/`) & Test Suite (`tests/`)
- `public/index.html` (`~5.845` baris) — SPA shell, `#critical-css`, 21 `#view-*` views, seluruh modal/drawer, AdSense meta.
- `public/styles.css` (`~13.178`–`15.126` baris, ~300 KB) & `public/styles.min.css` (~242–248 KB).
- `public/ads.txt` (`1` baris) — deklarasi Google AdSense publisher.
- `public/js/core/`:
  - `app.js` (`~9.660` baris) — orkestrator SPA, navigasi/History API, recovery, chat UI, lazy loader game & turnamen, integrasi Meja Memori, UNO, Urut Kilat.
  - `tournament.js` (`~3.900` baris, lazy) — UI lengkap Mini Turnamen (home, 5 tab detail, owner stepper, OTP, payout, survey, problem modal).
  - `sound.js` (`~1.423` baris) — Web Audio synthesizer, 5 BGM MP3 + fallback synth, 18 UNO voice MP3s, delegasi UI global, auto-pause background.
  - `voiceChat.js` (`~439` baris) — WebRTC P2P mesh audio chat + deteksi RMS bicara.
  - `wsClient.js` (`~242`–`283` baris) — deteksi `/api/health` + `MejaSocket` singleton.
  - `ruleCardsRenderer.js` (`~716` baris) — ilustrasi kanvas buku aturan & kartu katalog landing/hub.
  - `feedbackValidation.js` (`~349`–`382` baris) — validasi & normalisasi feedback sisi klien.
  - `fonts.js` (`~64`–`70` baris) — swap stylesheet non-blocking & deferred Google AdSense loader.
  - `heroPreview.js` (`~386` baris) — komponen kanvas pratinjau hero lama (**tidak terpakai**).
- `public/js/shared/`: `rules.js` (`~236` baris), `symbols.js` (`~311` baris).
- `public/games/registry.js` menyediakan metadata filter Arena. `public/games/shared/{boardLobbyUi.js, boardOnlineBase.js}` menyediakan komponen lobi dan klien online bersama.
- `public/games/<game>/`: `meja-memori/` (4 file), `uno-klasik/` (5 file), `urut-kilat/` (2 file), `catur/` (7 file termasuk `botWorker.js` & `analyzer.js`), `ludo-kayu/` (5 file), `ular-tangga/` (5 file).
- `public/assets/`: `logo-meja-main.svg`, `uno-table-bg.webp`, `uno-table-bg111.webp`, `Bocah Chibi/` (aset maskot WebP aktif + PNG sumber), `emotes/` (9 emote `.webp` & `.png`), `Audio/` (5 BGM MP3 + folder `uno/` berisi 18 announcer MP3).
- `tests/` — 17 file test Node.js yang mencakup game, room, turnamen, feedback, dan sesi online Urut Kilat.
- **Folder lokal ter-gitignore** (di luar runtime aplikasi): `promo-video/`, `promo-video-v2/`, `promo-video-3d/`, `promo-turnamen-3d/`, `promo-turnamen-threejs/` (aset/komposisi video promo HyperFrames/Three.js), `referensi/` (dokumen spesifikasi desain & aturan lama), `.agents/`.

---

## 4. Backend Rust (`backend-rust/`) — Arsitektur, Actor Model & Protokol WebSocket `/ws`

### 4.1 Stack & Runtime (`Cargo.toml`)
- **Package**: `meja-main-server` v0.1.0, Rust Edition `2024`.
- **Dependencies**: `axum 0.8` (`ws`, `macros`), `tokio 1` (`rt-multi-thread`, `macros`, `sync`, `time`, `signal`), `tower 0.5`, `tower-http 0.6` (`cors`, `fs`, `set-header`, `trace`, `compression-gzip`, `compression-br`), `dashmap 6`, `futures-util 0.3`, `serde 1` (`derive`), `serde_json 1`, `rand 0.9`, `tracing 0.1`, `tracing-subscriber 0.3` (`env-filter`), `uuid 1` (`v4`), `hmac 0.12`, `sha2 0.10`.
- **Release Profile**: `opt-level = 3`, `lto = "thin"`, `strip = true`, `codegen-units = 1`, `panic = "abort"`.

### 4.2 `RoomRegistry`, `RoomActor` & Siklus Hidup Room
- **`RoomRegistry`** (`room/registry.rs`, disimpan dalam `Arc<RoomRegistry>` sebagai state Axum):
  - `rooms: DashMap<String, mpsc::Sender<RoomCommand>>` — memetakan kode room 6 karakter ke channel command actor.
  - `summaries: DashMap<String, RoomSummary>` — cache server browser yang diperbarui actor tiap ada mutasi state.
  - `rooms_by_ip` & `room_owners` — menegakkan `MAX_ROOMS_PER_IP` (`5`); room turnamen memakai owner `"system_tournament"` sehingga bebas dari batas IP pengguna.
  - `active_ws_connections: AtomicUsize` & `ws_connections_by_ip: DashMap<String, usize>` — dijaga oleh RAII `WsConnectionGuard` (decrement otomatis saat `Drop`).
  - `rate_buckets: DashMap<String, (u32, Instant)>` — fixed-window limiter dengan GC saat `len() > 5000` dan hard cap OOM di `20_000` (evict hingga `15_000`).
  - Menampung `feedback: Arc<FeedbackStore>`, `tournaments: Arc<TournamentStore>`, `email: Arc<EmailService>`, dan `config: AppConfig`.
- **`RoomActor`** (`room/actor.rs`):
  - Setiap room berjalan di Tokio task terpisah dengan `mpsc::channel(128)` dan `Box<dyn GameEngine>`.
  - **Event Loop Zero-Polling**: `tokio::select!` antara `rx.recv()` dan `tokio::time::sleep_until(self.next_wake_instant())`, memilih deadline terdekat dari: `last_activity + room_idle_ttl_secs`, timer turnamen (`prep_deadline`, `inter_game_deadline`, `disconnected_since + 180s`), `grace_deadline` per pemain, dan `engine.next_deadline()`.
  - **Non-blocking Fan-Out**: Tiap socket punya channel keluar `mpsc::channel::<ServerMessage>(128)` yang dikuras oleh `write_task` (timeout tulis `15s`). Actor memakai `try_send`, jadi klien lambat tidak pernah memblokir room.
  - **Batas Kapasitas Default**: `max_rooms = 1000`, `max_rooms_per_ip = 5`, `max_listeners_per_room = 12` (pemain + spectator), `max_ws_connections = 1000`, `max_ws_per_ip = 12`, `max_ws_message_bytes = 16384` (16 KiB), antrean `join_requests` pending maksimal `12` per room.
  - **Kode Room**: 6 karakter dari alfabet 32 huruf/angka tanpa karakter ambigu `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (tanpa `0/O/1/I`, max 25 percobaan tabrakan).
  - **Join, Reconnect & Private Approval**:
    - Reconnect memakai `playerId` + `playerToken` (`timing_safe_eq`). Mengganti `active_conn_id` + outbound sender; `handle_disconnect` mengabaikan disconnect lama jika `seat.active_conn_id != Some(conn_id)` (anti-race condition).
    - Room `Public`: bisa langsung `JoinRoom` saat `engine.is_lobby()` & slot tersedia.
    - Room `Private`: `JoinRoom` langsung ditolak (`403 PRIVATE_ROOM_REQUIRES_APPROVAL`). Tamu mengirim `RequestJoin` (TTL pending `10 menit`, resolved `2 menit`), host membalas `RespondJoinRequest`. **ACC di tengah game didukung**: kursi dibuat dengan `connected: false`, `grace_deadline` aktif, dan engine (Memory/UNO) menandai `waiting_next_round = true`.
  - **Host Migration & Grace Period**:
    - `reassign_host_if_needed()` mempromosikan pemain manusia aktif non-bot berikutnya jika host keluar/menyerah.
    - Disconnect di room biasa memicu `grace_deadline` (`45s` default). Bila habis: jika masih di lobi, kursi dihapus; jika sedang main, pemain dianggap `surrendered = true`.
    - **Kasus Khusus `LeaveRoom` di `MejaMemori`**: Jika host keluar atau game sedang berjalan, seluruh room di-reset ke lobi (`on_host_reset_to_lobby`) dan host dimigrasi; game lain memanggil `engine.on_player_leave` (`UnoEngine` melakukan surrender tengah game lalu menghapus pemain dari daftar).
  - **Spectator & Voice Relay**:
    - Spectator **hanya** diizinkan di room turnamen (`SpectateTournamentRoom`, `isSpectator: true`, read-only `403 SPECTATOR_READ_ONLY`, `chatMessages` kosong).
    - `VoiceSignal` memvalidasi `kind` (`join`, `hello`, `leave`, `offer`, `answer`, `ice`), wajib `toPeer` untuk `offer`/`answer`/`ice`/`hello`, limit `data <= 12_000` byte, menggunakan `chat.player_tag(player_id)` sebagai `fromPeer` (tidak membocorkan `playerId`).
  - **Server Browser (`RoomRegistry::list_rooms`)**: Hanya mengembalikan room `Public` non-turnamen dengan `player_count > 0`, diurutkan: `"lobby"` → `"playing"` → lainnya, lalu `updated_at` terbaru.
  - **Background Tick & Shutdown**: Task background setiap `2s` memanggil `tournaments.tick_timers()` (auto-spawn room turnamen + kirim email reminder/survey). Middleware layer berurutan (luar ke dalam): `TraceLayer` → `CorsLayer` opsional → `CompressionLayer` (gzip/br) → `security_and_cache_headers` → router (`/ws` dilindungi `ws_origin_middleware`). Graceful shutdown mendengarkan `Ctrl+C` / `SIGTERM`.

### 4.3 Protokol WebSocket `/ws` (`ws.rs` & `protocol.rs`)
- **Endpoint**: `GET /ws` (tanpa query parameter).
- **Format Envelope**: `#[serde(tag = "type", content = "payload")]`.
  - **PENTING**: Nilai `"type"` adalah **PascalCase persis** (mis. `"CreateRoom"`, `"RoomJoined"`, `"UnoPlayCard"`), field di dalam `"payload"` memakai **camelCase**, dan unit variant tidak memiliki `"payload"`.
- **Heartbeat & Abuse Protection**:
  - Idle timeout `75s` (WS native `Ping`/`Pong` atau JSON `{"type":"Ping"}` → `{"type":"Pong"}`).
  - Throttle socket: `90` text frame per `10s`. Strike abuse dicatat saat rate-limit, frame `> 16 KiB` (`413`), JSON invalid (`400`), atau Binary frame; socket diputus paksa pada **5 strikes**.
- **`GameId` (`kebab-case`)**: `"meja-memori"`, `"uno-klasik"`, `"urut-kilat"`, `"catur"`, `"ludo-kayu"`, `"ular-tangga"`.

#### Semua 41 `ClientMessage` Variants (`type` → `payload`)
- **Umum & Room (19)**:
  - `Ping` (unit)
  - `ListRooms` `{ game?: GameId }`
  - `GetRoomInfo` `{ code (alias: roomCode) }`
  - `CreateRoom` `{ game: GameId, playerName?, visibility?, maxPlayers?, config? }`
  - `JoinRoom` `{ code (alias: roomCode), guestName?, playerId?, playerToken?, expectedGameId?, viaDirectory?: bool }`
  - `RequestJoin` `{ code (alias: roomCode), guestName?, expectedGameId? }`
  - `CheckJoinRequest` `{ code (alias: roomCode), requestId, requestToken }`
  - `CancelJoinRequest` `{ code (alias: roomCode), requestId, requestToken }`
  - `RespondJoinRequest` `{ requestId, accept: bool }`
  - `UpdateConfig` `{ maxPlayers?, visibility?, config? }`
  - `SetReady` `{ ready?: bool }`
  - `KickPlayer` `{ targetPlayerId }`
  - `StartGame` `{ config? }`
  - `SendChat` `{ message }`
  - `SendEmote` `{ emoteId }`
  - `VoiceSignal` `{ kind, toPeer?, data? }`
  - `Surrender` (unit)
  - `ReturnToLobby` (unit)
  - `LeaveRoom` (unit)
- **Turnamen Room (3)**:
  - `JoinTournamentRoom` `{ code (alias: roomCode), ticket, takeOver?: bool }`
  - `SpectateTournamentRoom` `{ code (alias: roomCode) }`
  - `TournamentForfeitMatch` (unit)
- **Meja Memori (2)**:
  - `FlipCard` `{ cardIndex: usize }`
  - `UseSkill` `{ skillId: String, targetIndex?: usize }` *(catatan: `targetIndex` diabaikan server)*
- **UNO Klasik / No Mercy (9)**:
  - `UnoPlayCard` `{ cardId, expectedVersion?: u64 }`
  - `UnoChooseColor` `{ color, expectedVersion?: u64 }`
  - `UnoDrawCard` `{ expectedVersion?: u64 }`
  - `UnoResolveDrawn` `{ decision ("play"|"keep"), expectedVersion?: u64 }`
  - `UnoRespondChallenge` `{ action ("accept"|"challenge"|"stack"), cardId?, expectedVersion?: u64 }`
  - `UnoCallUno` (unit)
  - `UnoCatchUno` `{ targetId? }`
  - `UnoNextRound` `{ expectedVersion?: u64 }`
  - `UnoRematch` `{ expectedVersion?: u64 }`
- **Urut Kilat (1)**: `SeqPressTile` `{ tileIndex: usize }`
- **Catur Kayu (2)**: `ChessAction` `{ action: Value }`, `ChessRematch` (unit)
- **Ludo Kayu (3)**: `LudoRollDice` `{ expectedRevision?, actionId? }`, `LudoMoveToken` `{ tokenId, expectedRevision?, actionId? }`, `LudoRematch` (unit)
- **Ular Tangga (2)**: `SnakesRollDice` `{ expectedRevision?, actionId? }`, `SnakesRematch` (unit)

#### Semua 14 `ServerMessage` Variants (`type` → `payload`)
1. `Pong` (unit)
2. `RoomList` `{ game?: GameId, rooms: RoomSummary[] }`
3. `RoomInfo` `{ info: RoomPublicInfo }`
4. `RoomJoined` `{ code, gameId, playerId, playerToken, playerIndex, room: Value }`
5. `JoinRequestCreated` `{ requestId, requestToken, status: "pending", code, hostName }`
6. `JoinRequestStatus` `{ status ("pending"|"approved"|"rejected"|"expired"), code?, playerId?, playerToken?, playerIndex?, room?, message? }`
7. `RoomState` `Value` (snapshot ter-redaksi per viewer + metadata `code`, `visibility`, `hostPlayerId`, `chatMessages`, `yourChatTag`, `isHost`, `joinRequests`, `graceRemainingSecs`, serta field turnamen jika room turnamen)
8. `ChatMessage` `{ id, senderTag, senderSeat, senderName, text, at }`
9. `EmoteCast` `{ id, playerId, playerName, emoteId, at }`
10. `VoiceSignal` `{ kind, fromPeer, fromName, fromSeat, toPeer, data, at }`
11. `Kicked` `{ code, playerId, message }`
12. `SessionTakenOver` `{ code, message }`
13. `TournamentMatchFinalized` `{ tournamentCode, matchId, winnerId?, reason, score }`
14. `Error` `{ code, message, status?: u16 }`

### 4.4 Inventaris Endpoint HTTP di Rust (`main.rs`)
> **Penting**: Rust **tidak** menyediakan endpoint HTTP REST untuk CRUD room game atau server browser; semua operasi room berjalan lewat WebSocket `/ws`. Semua endpoint `/api/*` mengembalikan `Cache-Control: no-store`.

- **Core**:
  - `GET /` (opsional `?tournament=<code>`): menyajikan `index.html` dengan injeksi OG/Twitter meta dinamis turnamen (`Cache-Control: no-cache`).
  - `GET /api/health`: `{ ok: true, engine: "rust-axum", ws: true, rooms, memRooms, unoRooms, seqRooms, caturRooms, ludoRooms, snakesRooms }`.
  - `GET /ws`: Upgrade WebSocket.
  - `/*`: `ServeDir` statis dari `PUBLIC_DIR`.
- **Feedback (4 endpoint)**:
  - `POST /api/feedback` (`8 KiB`, origin check)
  - `GET /api/feedback/admin` (`X-Admin-Key`)
  - `POST /api/feedback/admin/read` (`X-Admin-Key`, `4 KiB`, origin check)
  - `POST /api/feedback/admin/delete` (`X-Admin-Key`, `4 KiB`, origin check)
- **Mini Turnamen (32 endpoint — rincian lengkap di Bagian 7)**:
  - `GET /api/tournaments`, `POST /api/tournaments`, `GET /api/tournaments/admin/check`, `GET /api/tournaments/{code}`
  - Registrasi & Auth: `POST .../register/request-otp`, `resend-otp`, `verify-otp`, `auth/code`, `auth/resend-access`, `join`, `leave`
  - Kontrol Host: `POST .../close-registration`, `draw-bracket`, `publish-bracket`, `start`, `pause`, `resume`, `cancel`, `delete`, `participants/{pid}/disqualify`
  - Match: `POST .../matches/{mid}/checkin`, `ticket`, `room`, `report` (alias `/ticket-report`, `/dispute`), `admin-dispute`, `admin-resolve`, `result`
  - Payout & Feedback: `POST .../payout/send-claim`, `resend-claim`, `submit`, `GET .../payout/admin`, `POST .../payout/request-correction`, `mark-paid`, `forfeit-to-runnerup`, `payout/feedback`, `payout/exempt-feedback`, `feedback/post-match`, `GET|POST .../feedback/survey`, `POST .../feedback/problem-report`.

---

## 5. Backend Node.js (`server.js` & `server/`) — Arsitektur HTTP/SSE & Modul Shared

### 5.1 Arsitektur `server.js`
- **Zero-Dependency ESM HTTP Server** (`1.363`–`1.439` baris) memakai modul `node:*`.
- **Static Serving & MIME**: `.woff` dan `.woff2` disajikan dengan MIME font yang sesuai.
- **Timeout HTTP**: `requestTimeout = 30_000 ms`, `headersTimeout = 15_000 ms`, `keepAliveTimeout = 65_000 ms` (kompatibel reverse proxy Render).
- **Body Parsing & Anti-Prototype Pollution (`readJsonBody`, `sanitizeJsonValue`)**:
  - `MAX_JSON_BYTES = 16 * 1024` (16 KiB).
  - Menolak JSON non-plain-object (`400`).
  - Memotong rekursi objek lebih dari kedalaman `4`, array max `50` item, merekonstruksi objek dengan `Object.create(null)`, dan membuang kunci `__proto__`, `constructor`, `prototype`.
- **Same-Origin Enforcement**: Node tidak memancarkan header CORS `Access-Control-Allow-*` dan mewajibkan `Origin` pada semua mutasi (`POST`) sama persis dengan `x-forwarded-host || host` (`403` jika beda).
- **SSE Capacity & Periodic Jobs**:
  - Global `MAX_SSE_CONNECTIONS = 500` (`503`), per-IP `maxSsePerIp = 10` (`429`).
  - Timer `60_000 ms` memanggil `tournamentStore.tickTimers()`; timer `15 menit` memanggil `cleanupStaleRooms()` pada 6 manager.
  - Graceful shutdown (`SIGTERM`/`SIGINT`) menutup manager, SSE stream, dan `server.close()` dengan paksa exit `5000 ms`.
- **Dynamic OG Injection**: Mendukung `/?tournament=CODE` (termasuk `og:image` & `twitter:image` mengarah ke `/assets/Bocah%20Chibi/hub-icon-trophy.png`) dan `/?room=CODE&game=GAME` (fitur `?room=` OG tidak ada di Rust).

### 5.2 Modul Shared Server (`server/shared/`)
- **`roomBase.js` (`BoardRoomManagerBase`)**: Dipakai oleh Catur, Ludo, Ular Tangga. Menyediakan kode room 6 char, `timingSafeTokenEqual`, `idempotencyCache` (FIFO 64 entri), `sseTicketTtlMs = 30_000`, `disconnectGraceMs = 45_000` (`60_000` di Catur), `returnToLobby`, `cleanupStaleRooms(2h)`.
  - Room privat memerlukan persetujuan host untuk kursi baru. Reconnect menggunakan token kursi yang sudah ada.
- **`roomChat.js`**: Sama persis dengan Rust `chat.rs` (33 pola berbahaya, max `200` char, `600ms` min interval, `6` msg / `8s`, riwayat max `60`, HMAC-SHA256 `senderTag` 12-hex dari 16-byte salt, isolasi riwayat untuk joiner baru via `chatJoinedSeq`).
- **`roomVoice.js`**: Relay `event: voice` via SSE untuk `join`, `hello`, `leave`, `offer`, `answer`, `ice` (max `12_000` char `data`, wajib `toPeer` untuk signaling langsung, identifikasi via HMAC `fromPeer`).
- **`routeHelper.js`**: Mengekstrak `X-Player-Token` / `body.playerToken`, mengimplementasikan 20 endpoint umum + heartbeat SSE `: ping\n\n` setiap `20_000 ms`, dan mendeteksi wrong-game code (`400 WRONG_GAME`).
- **`feedbackStore.js`**: Implementasi JSONL Node yang identik dengan Rust `feedback.rs`.

### 5.3 Inventaris Endpoint HTTP & SSE di Node.js
- **System & Feedback**: `GET /api/health` (`{ ok: true, rooms, unoRooms, caturRooms, ludoRooms, snakesRooms }` — tanpa field `ws: true`), `POST /api/feedback`, `GET /api/feedback/admin`, `POST /api/feedback/admin/read`, `POST /api/feedback/admin/delete`.
- **Turnamen**: 32 endpoint REST identik dengan Rust (`server.js:524-1165`).
- **Room enam game**: SSE memakai token `X-Player-Token` untuk meminta tiket sekali pakai dan membuka `GET <prefix>/:code/events?ticket=...`.
  - **1. Meja Memori (`/api/rooms`)**: aksi dan pemulihan sesi memakai token pemain. Rematch melalui `/ready`.
  - **2. UNO Klasik (`/api/uno/rooms`, 31 endpoint)**: 20 endpoint umum (cross-check salah game hanya ke Meja Memori) + `/play`, `/color`, `/draw`, `/drawn-action`, `/challenge`, `/uno`, `/catch`, `/next-round`, `/emote`, `/rematch` (Host-only).
  - **3. Catur Kayu (`/api/catur/rooms`, 21 endpoint)**: 20 endpoint umum + `POST /action` (`MOVE`, `OFFER_DRAW`, `ACCEPT_DRAW`, `DECLINE_DRAW`, `CLAIM_DRAW`, `RESIGN`, dll.).
  - **4. Ludo Kayu (`/api/ludo/rooms`, 22 endpoint)**: 20 endpoint umum + `POST /roll` + `POST /move`.
  - **5. Ular Tangga (`/api/ular-tangga/rooms`, 21 endpoint)**: 20 endpoint umum + `POST /roll`.
  - **6. Urut Kilat (`/api/urut-kilat/rooms`)**: operasi room bersama dan `POST /tile` untuk menekan ubin.

---

## 6. Spesifikasi Lengkap Seluruh 6 Permainan

> Ringkasan kompabilitas mode & turnamen:
> - **Meja Memori** (`meja-memori`): Solo (tanpa bot), Lokal 1-Layar 2–4P, Online 2–4P (WS & SSE), Turnamen Bracket & Points.
> - **UNO Klasik / No Mercy / Kustom** (`uno-klasik`): Solo vs Bot, lokal 1 layar, online WS/SSE (2–6 kursi), serta Mini Turnamen bracket dan poin.
> - **Urut Kilat** (`urut-kilat`): solo, lokal 1 layar, online WS/SSE, dan Mini Turnamen bracket 1v1.
> - **Catur Kayu** (`catur`): solo vs bot, lokal 2P, online dengan bot opsional, serta Mini Turnamen bracket 1v1.
> - **Ludo Kayu** (`ludo-kayu`): Solo vs Bot (2–4P), Lokal 2–4P, Online 2–4P + opsional Bot (WS & SSE), Turnamen Bracket & Points.
> - **Ular Tangga Klasik** (`ular-tangga`): Solo vs Bot (2–6P), Lokal 2–6P, Online 2–6P + opsional Bot (WS & SSE), Turnamen Bracket & Points.

---

### 6.1 Meja Memori (`meja-memori`)
**File Frontend**: `public/games/meja-memori/{gameEngine.js, canvasBoard.js, onlineClient.js, skills.js}`, `public/js/shared/{rules.js, symbols.js}`  
**File Backend**: `backend-rust/src/games/memory.rs`, `server/games/meja-memori/{roomManager.js, routes.js}`

#### Konfigurasi & Default
- `cardCount`: angka genap `4..200`, default `16`. Preset `CARD_COUNT_PRESETS = [12, 16, 24, 36, 48, 64, 80, 100, 120, 150, 180, 200]`; tombol cepat UI: `16` (Santai), `24` (Standar), `48` (Ramai), `100` (Tantangan), `200` (Ekstrem).
- `peekSeconds`: `0..30` step `0.5s`, default `3`. Preset UI: `0` (Mati), `0.5`, `3`, `5`. `skipPeek()` hanya tersedia di Solo/Lokal.
- `turnSeconds`: `0..60`, default `7` (`0` = Bebas). Preset UI: `0` (Bebas), `7`, `15`, `30`.
- `maxPlayers` / `playerCount`: `2..4`, default `2`. Palet warna: P1 `#B54F36`, P2 `#2F5D7C`, P3 `#2B6A4F`, P4 `#7A3E5C`.
- `skillsEnabled`: boolean, default `true`.
- Konstanta timing: `MISMATCH_REVEAL_MS = 950`, `SKILLS_PER_PLAYER = 3`, `SKILL_HINT_DURATION_MS = 2300`.

#### Perhitungan Grid & 100 Pasang Simbol (`rules.js` & `symbols.js`)
- **Grid Adaptif (`computeOptimalGrid`)**: Menguji semua kolom `1..count`, menghitung gap adaptif (`<=24`: `8–14px`, `<=64`: `6–10px`, `<=120`: `4–7px`, `>120`: `3–5px`), membatasi rasio aspek kartu (`0.72–1.15`), dan memaksimalkan `area * exactFactor * aspectPenalty`. Baris terakhir yang tidak penuh dipusatkan secara horizontal oleh `canvasBoard.js`.
- **Formula 100 Pasang Simbol (`symbols.js`)**: **PENTING** — Bukan 20 emblem × 5 corak seperti di `PRODUCT.md`, melainkan **10 simbol geometris × 10 warna tinta = 100 pasangan unik (200 kartu)** menggunakan *diagonal shift mapping*:
  - **10 Simbol (`CARD_SYMBOLS`)**: `0: diamond` (Wajik), `1: sun` (Matahari), `2: crown` (Mahkota), `3: star` (Bintang), `4: moon` (Bulan Sabit), `5: heart` (Hati), `6: leaf` (Daun), `7: shield` (Perisai), `8: hourglass` (Jam Pasir), `9: bolt` (Petir).
  - **10 Warna (`CARD_COLORS`)**: `0: #1F7A4C` Hijau Hutan, `1: #C83E37` Merah Bata, `2: #7A3E9D` Ungu Royal, `3: #2563A6` Biru Laut, `4: #D96B27` Oranye Hangat, `5: #B8326A` Magenta Tua, `6: #137A7F` Toska Gelap, `7: #7C4A2D` Cokelat Kopi, `8: #B5841B` Emas Oker, `9: #334155` Abu Slate.
  - **Pemetaan**: `index = (pairId - 1) % 100`, `emblemIndex = index % 10`, `suitIndex = (index + Math.floor(index / 10)) % 10`, `label = String(index + 1).padStart(2, '0')` (ditampilkan di sudut kartu bila lebar `>= 46px`).

#### Semua 12 Skill Taktis (`skills.js` & `gameEngine.js`)
Setiap pemain menerima **3 skill acak unik per ronde** (sekali pakai, **tanpa cooldown**). Pool Solo = 9 skill (`soloOk: true`); Pool Multiplayer = 12 skill. Hotkey: `1`, `2`, `3`. Kartu intipan diberi bingkai emas `#E8B84B` dan lencana `INTIP` selama `2300ms` (hanya terlihat oleh pemilik skill di mode Online — `activeHint.ownerIndex === viewerIndex`).

| # | `id` | Nama | Lencana | `soloOk` | Efek Mekanis |
|---|---|---|---|---|---|
| 1 | `radar` | Radar Pasang | `INTIP` | `true` | Mengintip 1 pasang kartu cocok acak yang masih tertutup (`2.3s`). |
| 2 | `kilas` | Kilas Meja | `INTIP` | `true` | Mengintip hingga 4 kartu tertutup acak (`2.3s`). |
| 3 | `baris` | Intip Sebaris | `INTIP` | `true` | Mengintip hingga 6 kartu tertutup berurutan dari daftar kartu tersembunyi (`2.3s`). |
| 4 | `magnet` | Magnet Jodoh | `CARI` | `true` | Jika 1 kartu sedang terbuka, mengintip pasangannya; jika tidak, mengintip 1 pasang acak (`2.3s`). |
| 5 | `buka_pasti` | Buka Pasti | `INSTAN` | `true` | Langsung mencocokkan 1 pasang (pasangan kartu terbuka jika ada, atau pasangan acak), +1 move, +poin + streak + buff, reset timer. |
| 6 | `poin_ganda` | Poin Ganda 2x | `BUFF` | `true` | Set `buffs.doublePoints = true` (non-stackable) untuk menggandakan poin match berikutnya pada giliran ini. |
| 7 | `tameng` | Tameng Giliran | `BELA` | `true` | Set `buffs.shield = true` (non-stackable); menangkis 1x mismatch (`shield_saved`), mempertahankan giliran & streak. |
| 8 | `tambah_waktu` | Tambah Waktu | `WAKTU` | `true` | Menambah `+8s` pada timer giliran aktif (jika timer mati, memberi `+5` poin). |
| 9 | `seri_instan` | Seri Instan | `COMBO` | `true` | Langsung menaikkan `streak += 2`. |
| 10 | `acak_posisi` | Acak Posisi | `GANGGU` | `false` | Mengacak posisi `symbolId` seluruh kartu tertutup yang belum cocok (`>= 2`), menghapus hint aktif, goyang papan `280ms`. |
| 11 | `curi_poin` | Curi Poin | `CURI` | `false` | Mencuri `min(10, topOpp.score)` dari lawan aktif berpoin tertinggi (jika semua lawan 0, mendapat `+5` poin). |
| 12 | `tekanan_waktu` | Tekanan Waktu | `GANGGU` | `false` | Menambah `nextTurnPenaltySec += 3` (batas `turnSeconds - 3`, sisa minimal `3s` bagi lawan). Jika timer mati, mendapat `+5` poin. |

#### Skor, Combo, Timer & Tie-Breaking
- `calculateMatchPoints(streak) = 10 + (streak - 1) * 5` (`10, 15, 20, 25...`; `×2` jika `doublePoints`). Match mempertahankan giliran & mereset timer tanpa memakan `nextTurnPenaltySec`.
- Mismatch mengunci papan `950ms`; bila tanpa tameng, mereset buffs & streak, memindah giliran, dan menerapkan `nextTurnPenaltySec`.
- Rekor Solo disimpan di `localStorage['meja-memori-solo-best-<cardCount>']` (tie-break: `elapsedSec` lebih cepat). Pemenang ditentukan oleh skor tertinggi; seri mengembalikan `winner: 'draw'`.

---

### 6.2 UNO Klasik, UNO No Mercy & UNO Kustom (`uno-klasik`)
**File Frontend**: `public/games/uno-klasik/{cards.js, engine.js, localRunner.js, onlineClient.js, tableCanvas.js}`  
**File Backend**: `backend-rust/src/games/uno.rs`, `server/games/uno-klasik/{roomManager.js, routes.js}`

#### Mode, Preset & Konfigurasi
- **Mode**: solo vs bot, lokal satu layar dengan tangan tertutup saat serah-perangkat, dan online. Kapasitas 2–6 kursi.
- **3 Varian (`variant`)**:
  1. **`classic` (UNO Klasik)**: `deckType: 'classic'`, `allowStacking: false`, `wildDraw4Rule: 'challenge'` (atau `'strict'`), `mercyLimit: 0`, `enable07Rules: false`, `drawMode: 'single'`, `stackingRule: 'hierarchy'`, `openingCardRule: 'classic'`, `unoPenalty: 'strict'`, `pointTarget: 500`, `maxStackPenalty: 100`, `plusCardScale: 100`.
  2. **`no_mercy` (UNO No Mercy)**: `deckType: 'no_mercy'`, `allowStacking: true`, `wildDraw4Rule: 'none'`, `mercyLimit: 25` (rentang `15..100`), `enable07Rules: true`, `drawMode: 'single'`, `stackingRule: 'hierarchy'`, `openingCardRule: 'number_only'`, `unoPenalty: 'strict'`, `pointTarget: 1000`, `maxStackPenalty: 0` (tak terbatas), `plusCardScale: 100`.
  3. **`custom` (UNO Kustom)**: Mengombinasikan bebas semua opsi di atas, plus `deckType: 'classic' | 'extreme' | 'no_mercy'`, `stackingRule: 'hierarchy' | 'any'`, `maxStackPenalty: 0 | 25 | 50 | 100`, `drawMode: 'single' | 'until_playable'` (gali max 50 kartu), `plusCardScale: 100 | 80 | 50 | 25`, `pointTarget: 250 | 500 | 1000`, `finishMode: 'first_win' | 'last_loser'` (`last_loser` butuh `>= 3` kursi), `initialHandSize: 5..20` (default `7`), `turnSeconds: 0 | 10..60` (default `20`), `gameMode: 'quick' | 'points500' | 'points1000'`.

#### Komposisi Dek Lengkap
1. **Classic (`108` kartu/dek)**: per 4 warna = `0` (×1), `1–9` (×2 = 18), `skip` (×2), `reverse` (×2), `draw2` (×2); Wild = `wild` (×4), `wild4` (×4). Auto-2 dek (`216` kartu) jika `activeCount * initialHandSize > 56`.
2. **Extreme (`227` kartu)**: `2× Classic` (`216`) + `wild6` (×4), `wild8` (×3), `wild10` (×2), `wild25` (×2).
3. **No Mercy (`174` kartu pada `plusCardScale: 100%`)**:
   - Per 4 warna (`148` kartu): `0–9` (×2 = 20 → `80`), `skip` (×3 → `12`), `reverse` (×3 → `12`), `draw2` (×3 → `12`), `draw4` berwarna (×3 → `12`), `skip_everyone` (×2 → `8`), `discard_all` (×3 → `12`).
   - Wild (`26` kartu): `wild_reverse4` (×4), `wild6` (×4), `wild8` (×3), `wild10` (×4), `wild15` (×2), `wild25` (×1), `wild_roulette` (×8; alias legacy `wild_gali` juga didukung).
   - Pada `plusCardScale` `80% / 50% / 25%`, total kartu No Mercy menjadi `166 / 154 / 143` (jumlah kartu plus `34 / 22 / 11`). Auto-2 dek (`348` kartu) jika `activeCount * initialHandSize > 110`.

#### Aturan Kartu Aksi, Mercy, UNO Catch & Bot AI
- **Skoring**: Angka = `0–9`, aksi berwarna = `20`, semua Wild = `50`. Eliminasi Mercy menyumbang bonus `+250` (`UNO_MERCY_BONUS_POINTS`) ke pemenang ronde (surrender tidak memberi bonus).
- **`discard_all`**: Membuang semua kartu berwarna sama sekaligus di bawah kartu `discard_all`.
- **`skip_everyone`**: Melewati seluruh pemain lain sehingga pelaku langsung bermain lagi.
- **`wild_reverse4`**: Membalik arah dan menyerang pemain berikutnya `+4` (bisa ditumpuk). **Kasus 2 Pemain**: Membalik arah memantulkan `+4` ke **pelaku sendiri** (pelaku bisa menumpuk balik jika `allowStacking` aktif).
- **`wild_roulette` (`wild_gali`)**: Pelaku memilih warna target; korban menggali kartu 1-per-1 terbuka (guard loop `500`) sampai mendapat warna target (Wild tidak menghentikannya) dengan cek Mercy di tiap kartu, lalu kehilangan giliran.
- **Aturan 0-7 (`enable07Rules`)**: Kartu `0` merotasi semua tangan pemain aktif searah permainan (`zero_pass`); kartu `7` menukar tangan pelaku dengan pemain aktif berikutnya (`seven_swap`). Mode `manualSevenSwap` mengizinkan pemilihan lawan aktif. Keduanya mereset status `hasCalledUno` dan mengkalkulasi ulang kerentanan UNO.
- **Aturan Mercy**: Mencapai `hand.length >= mercyLimit` langsung mengeliminasi pemain, memindahkan kartu ke `asidePile` (didaur ulang saat `drawPile` habis). Jika tersisa `<= 1` pemain aktif, survivor langsung menang ronde.
- **Tantangan `wild4`**: Mode `challenge` menyimpan `wasIllegal` (tersembunyi dari klien selama fase `CHALLENGE_WD4`). Korban bisa `accept`, `stack` (jika aktif), atau `challenge` (hanya pada serangan pertama; jika pelaku bluff → pelaku `+4` & korban jalan; jika legal → korban `+6` & dilewati).
- **Jendela UNO & Timeout**:
  - Pre-call saat 2 kartu (giliran sendiri & punya kartu valid) atau post-call saat 1 kartu rentan. Penalti tangkap = `+2` kartu (`unoPenalty: 'strict'`).
  - `pendingAutoPenalty` & `pendingUnoHold` (`2000ms`): menunda penalti otomatis / pindah giliran pada kartu `draw2`/`draw4`/`wild4`/`wild_roulette`/`skip`/`reverse`/`skip_everyone` agar lawan punya jendela manusiawi untuk menekan `Tangkap UNO!`.
  - **Jump-In** (`enableJumpIn`): opsi di solo dan online. Kartu berwarna yang jenis dan warnanya identik dengan kartu teratas dapat dimainkan dari luar giliran pada fase aksi yang terbuka.
  - Timeout online: 1x timeout melewati giliran/auto-accept; **2x timeout berturut-turut = auto-surrender**.
- **Bot AI & Render Kanvas**:
  - JS `decideBotAction` (dan Rust `run_bot_turn`): menghitung warna dominan, menumpuk kartu tarik terendah saat stacking, menghindari `wild_reverse4` di 2P, menilai untung-rugi `0`/`7` swap (`+95 + 12*diff` vs penalti `-105..-130` bila merugikan), memprioritaskan serangan jika pemain berikutnya `<= 2` kartu, dan memanggil UNO dengan peluang **88%**.
  - Kanvas (`tableCanvas.js`): sprite cache hingga `240` kartu, simbol colorblind di sudut kartu, badge `0`/`7`, drag-up-to-play, paginasi tangan saat kartu padat, animasi terbang lengkung, strip Roulette `430ms/kartu`, 9 stiker emote Chibi (`2.4s` tampil, `1.2s` cooldown), dan optimistik concurrency `expectedVersion` (`callUno`/`catchUno` dikecualikan agar tidak bentrok `409`).

---

### 6.3 Urut Kilat (`urut-kilat`)
**File Frontend**: `public/games/urut-kilat/{sequenceGame.js, onlineClient.js}`  
**File Backend**: `backend-rust/src/games/sequence.rs` dan `server/games/urut-kilat/`

- **Mode UI Aktif**: Solo (`1` nyawa, rekor di `localStorage['meja-main-urut-best-<tileCount>']`) dan Lokal 1-Layar `2–4` Pemain (`2` nyawa per pemain).
- **Mode Online**: room publik dan privat, persetujuan tamu, pemulihan sesi, chat, sinyal suara, rematch, dan kembali ke lobi. Rust menggunakan WebSocket dan Node menggunakan SSE.
- **Konfigurasi**: `tileCount` (`4` = 2×2, `6` = 3×2/2×3 default, `9` = 3×3), `speedMode` (`'santai'` `1.25×`, `'normal'` `1.0×` default, `'kilat'` `0.72×`).
- **Mekanik & Timing**:
  - Dimulai dengan `2` langkah acak. `progressive = Math.max(0.58, 1 - (len - 2) * 0.04)`, `litMs = Math.round(470 * speedFactor * progressive)` (min `80ms` di Rust), `gapMs = Math.round(170 * speedFactor * progressive)` (min `40ms` di Rust). Jeda awal `450ms`, input terbuka `+80ms` setelah ubin terakhir padam.
  - Selesai 1 urutan: `+sequence.length * 10` poin, `roundLevel += 1`, tambah 1 langkah setelah `720ms`, giliran berputar (di mode lokal). Salah tekan di Solo = kalah (`650ms`); di Lokal Multi = `-1` nyawa (`850ms`) hingga tersisa `<= 1` pemain aktif.
- **9 Warna Ubin & Nada D-Mayor Pentatonik (`TILE_SPECS`)**:
  - `0`: Oker (`#C88920`, `293.66 Hz` D4) | `1`: Pinus (`#265E49`, `329.63 Hz` E4) | `2`: Biru Laut (`#295375`, `369.99 Hz` F#4) | `3`: Terracotta (`#B34932`, `440.00 Hz` A4) | `4`: Plum (`#6E3552`, `493.88 Hz` B4) | `5`: Kayu (`#8B5B2B`, `587.33 Hz` D5) | `6`: Sage (`#3A6B5C`, `659.25 Hz` E5) | `7`: Kuningan (`#9E6E1B`, `739.99 Hz` F#5) | `8`: Indigo (`#3C4866`, `880.00 Hz` A5).
- **Redaksi Anti-Cheat Rust (`sequence.rs`)**: Array `sequence` rahasia tidak pernah diserialisasi ke klien; hanya mengirim `sequenceLength`, `inputIndex`, `litTile`, `litErrorTile`.

---

### 6.4 Catur Kayu (`catur`)
**File Frontend**: `public/games/catur/{domain.js, bot.js, botWorker.js, analyzer.js, canvasBoard.js, controller.js, onlineClient.js}`  
**File Backend**: `backend-rust/src/games/chess.rs`, `server/games/catur/{roomManager.js, routes.js}`

#### Mode, Konfigurasi & Aturan FIDE Lengkap
- **Mode**: solo vs bot (4 level), lokal 2P, online dengan bot pengisi opsional, dan Mini Turnamen bracket 1v1.
- **Time Presets**: `'off'` (default), `'1+0'`, `'2+1'`, `'3+0'`, `'3+2'`, `'5+0'`, `'10+0'`, dan `'15+10'`. Turnamen juga memakai `'5+3'`, `'10+5'`, serta `'armageddon'`. Peringatan waktu kritis muncul pada `<= 15s`.
- **Opsi Lain**: `botDifficulty` (`EASY`, `MEDIUM` default, `HARD`, `MASTER`), `sideSelection` (`WHITE` default, `BLACK`, `RANDOM`), `boardTheme` (`walnut` default, `felt`, `slate`), `allowUndo` (`true` lokal / `false` online), `autoFlipLocal` (`false`), `showLegalHints` (`true`), `autoQueen` (`false`).
- **Aturan FIDE (`domain.js` & `chess.rs`)**:
  - Parser & serializer FEN penuh, notasi SAN lengkap (`+`, `#`, disambiguasi file/rank, `=Q/R/B/N`, `O-O`/`O-O-O`).
  - **Rokade**: cek hak rokade, jalur kosong, raja tidak sedang skak, petak lintas & tujuan tidak diserang; hak dicabut jika raja/benteng bergerak ATAU benteng sudut tertangkap; UI mendukung klik/seret raja ke g1/c1 maupun langsung ke petak benteng (`h1`/`a1`).
  - **En Passant**: cek pin horizontal baris ke-5; kunci posisi (`positionKey`) hanya menyertakan target EP jika tangkapan EP **benar-benar legal** (aturan FIDE persis).
  - **Akhir Otomatis**: `CHECKMATE` (dievaluasi sebelum 75-move), `STALEMATE`, `DRAW_DEAD_POSITION` (`K vs K`, `K+B vs K`, `K+N vs K`, atau hanya gajah dengan warna petak sama), `DRAW_FIVEFOLD_REPETITION` (`>= 5`), `DRAW_SEVENTY_FIVE_MOVE` (`halfMoveClock >= 150`), serta `DRAW_TIMEOUT_DEAD_POSITION` jika pihak yang menang waktu tidak punya materi cukup untuk skakmat.
  - **Akhir Klaim/Manual**: `CLAIM_THREEFOLD` (`>= 3`), `CLAIM_FIFTY_MOVE` (`>= 100`) — keduanya auto-draw di `tournamentMode`; `OFFER_DRAW`/`ACCEPT_DRAW`/`DECLINE_DRAW` (dinonaktifkan di `tournamentMode`); `RESIGN`; `ABANDONMENT`.
  - **Armageddon (Turnamen)**: Putih `300_000 ms` (5 menit), Hitam `240_000 ms` (4 menit), increment `0`; hasil remis apapun otomatis dimenangkan Hitam (`ARMAGEDDON_DRAW_BLACK_WIN`).

#### Bot AI (`bot.js` + `botWorker.js` Web Worker)
- Berjalan di ES Module Web Worker (`botWorker.js`) dengan fallback main-thread dan jeda UI `420ms`.
- **Algoritma**: **Iterative Deepening Alpha-Beta** (cek deadline tiap `256` node, membuang depth parsial saat timeout) + **Transposition Table** (`Map` max `60_000` entri) + **Move Ordering** (TT/PV `2M`, Promosi `900k`, Capture MVV-LVA `100k`, 2 Killer moves `60k`/`50k`, Rokade `15k`, PST delta) + **Repetition detection** (`pathCounts` + 12 riwayat terakhir) + **Quiescence Search** (capture, promosi, & evasi skak hingga `qDepth >= -2`) + **Check Extension** (`ply <= 10`) + **Opening Book** (`22` pembukaan e4/d4/c4/Nf3 hingga 6 ply).
- **Evaluasi Statis (`evaluateBoard`)**: Material (`p:100, n:320, b:330, r:500, q:900, k:20000`), PST 8×8 (King Middlegame vs Endgame saat non-king material `<= 2600`), Bishop Pair (`+32`), Doubled Pawns (`-14`), Isolated Pawns (`-12`), Passed Pawns (`+16..+185`, 55% mid / 100% end), Open/Semi-Open Rook (`+22`/`+11`), King Pawn Shield (`+12`), Endgame Mop-Up (`|matDiff| >= 250`).

| Level | `maxDepth` | `quiescence` (`qMaxDepth`) | `checkExt` | `book` | `jitter` | `topKChance` | `timeLimitMs` |
|---|---|---|---|---|---|---|---|
| `EASY` (Pemula) | `1` | `false` | `false` | `false` | `140` | `0.35` (top 4) | `350 ms` |
| `MEDIUM` (Menengah) | `2` | `false` | `false` | `false` | `40` | `0.12` (top 3) | `600 ms` (`650 ms` UI) |
| `HARD` (Mahir) | `3` | `true` (`4`) | `false` | `true` | `0` | `0` | `1100 ms` |
| `MASTER` (Master) | `5` | `true` (`6`) | `true` | `true` | `0` | `0` | `1800 ms` |

#### Post-Game Analyzer (`analyzer.js`) & Kanvas (`canvasBoard.js`)
- **Basis Evaluasi**: replay `moveHistory`, pencarian berbatas waktu di Web Worker, estimasi akurasi per pemain, serta kategori Brilliant, Great, Best, Good, Inaccuracy, Mistake, dan Blunder.
- **Eval Bar**: `50 + 50 * tanh(clamp(-12..12, evalCp/100) / 4.2)` dijepit `[6%..94%]`. Menampilkan hingga **4 Momen Kunci**, statistik per sisi, kontrol First/Prev/Play (`900ms/ply`)/Next/Last, dan shortcut `ArrowLeft/ArrowRight/Home/End/Space`.
- **Kanvas**: Bidak Staunton vektor, 3 tema, flip papan, drag & klik, sorotan skak berdenyut, burst partikel, dan premove opsional yang diperiksa ulang ketika giliran tiba.

---

### 6.5 Ludo Kayu (`ludo-kayu`)
**File Frontend**: `public/games/ludo-kayu/{domain.js, bot.js, canvasBoard.js, controller.js, onlineClient.js}`  
**File Backend**: `backend-rust/src/games/ludo.rs`, `server/games/ludo-kayu/{roomManager.js, routes.js}`

#### Topologi Papan, Konfigurasi & Aturan
- **Papan 15×15 / 52 Petak `MAIN_TRACK`**: Offset `RED = 0`, `GREEN = 13`, `YELLOW = 26`, `BLUE = 39`. **8 Petak Aman (`SAFE_GLOBAL_INDICES`)**: `[0, 8, 13, 21, 26, 34, 39, 47]`. Jalur rumah pribadi `51..55`, Finish tepat `56`, Base `-1` (butuh dadu `6`). Tidak ada blokade jalan (pion selalu bisa melewati tumpukan lawan).
- **2P Diagonal**: `RED_YELLOW` (default) atau `GREEN_BLUE`.
- **Opsi & Default**: `playerCount` (`2..4`, default `4`), `botDifficulty` (`EASY`, `MEDIUM` default, `HARD`), `turnTimerSeconds` (`0` lokal / `15` online), `quickMode` (`false`; jika `true`: 2 pion/pemain, pion 0 mulai di petak `0`), `wajibMakan` (`false`; jika `true`, wajib `captures >= 1` sebelum masuk jalur rumah, jika belum maka `raw % 51` berputar ulang), `safeSameColorStack` (`true`; 2+ pion sewarna di petak aman dari makan), `tripleSixPenalty` (`true`; 3× angka `6` beruntun langsung hangus sebelum gerak), `endOnFirstWinner` (`false`).
- **Bonus Roll**: Didapat saat lempar `6`, memakan lawan, atau masuk Finish `56` (dibatasi 1 bonus per lemparan; non-6 mereset `consecutiveSixes = 0`). Jika hanya 1 pion valid, `controller.js` otomatis menggerakkannya setelah `320ms`.

#### Bot AI & Render Kanvas
- **JS Bot (`ludo-kayu/bot.js`)**: `EASY` (45% acak), `MEDIUM` (18% pilih peringkat 2), `HARD` (deterministik top-score). Skor langkah: makan `+105` (`+190` jika `needsCapture`), finish `+90`, masuk jalur rumah `+74`, keluar base `+78`/`+60`, petak aman `+50`, bentuk stack aman `+32`, kabur dari ancaman `+45+...`, masuk ancaman `-(26..40+...)`, membuntuti lawan `+16`/`+36`.
  - **⚠️ BUG TERDETEKSI (`ludo-kayu/bot.js:39`)**: Bot membaca `state.rules?.mustCaptureToEnterHome` padahal `domain.js` memakai `state.rules.wajibMakan`, sehingga bonus Wajib Makan bot tidak pernah aktif.
- **Rust Bot (`games/ludo.rs`)**: Heuristik seragam untuk semua level (`+85` finish, `+70` home stretch, `+60` keluar yard, `+50` safe tile, `+100` makan).
- **Kanvas**: Papan walnut 15×15, emblem pion colorblind (lingkaran merah, segitiga hijau, bintang kuning, wajik biru), lompatan parabola `130ms/petak`, dadu berputar `460ms`, ghost preview tujuan.

---

### 6.6 Ular Tangga Klasik (`ular-tangga`)
**File Frontend**: `public/games/ular-tangga/{boards.js, domain.js, canvasBoard.js, controller.js, onlineClient.js}`  
**File Backend**: `backend-rust/src/games/snakes.rs`, `server/games/ular-tangga/{roomManager.js, routes.js}`

#### Semua 7 Preset Papan (`boards.js`) & 5 Tema
Tema visual: `walnut-cream`, `forest-mint`, `crimson-obsidian`, `midnight-gold`, `terracotta-sand`.

| # | `boardPreset` | Nama | Ukuran | Tangga | Ular | Catatan |
|---|---|---|---|---|---|---|
| 1 | `CLASSIC_MEJA` *(default)* | Klasik Meja Main | `10×10` (100) | `8` (`4→25, 8→31, 13→46, 33→49, 42→63, 50→69, 62→81, 74→92`) | `8` (`27→5, 40→3, 43→18, 54→34, 66→45, 76→58, 89→53, 98→64`) | Seimbang (`walnut-cream`) |
| 2 | `SANTAI_TAMAN` | Taman Santai | `10×10` (100) | `10` (`3→22, 6→25, 11→32, 20→41, 28→53, 36→57, 48→68, 60→82, 71→91, 78→96`) | `5` (`34→15, 51→38, 65→49, 86→67, 94→75`) | Mudah & Cepat (`forest-mint`) |
| 3 | `SARANG_KOBRA` | Sarang Kobra | `10×10` (100) | `6` (`5→26, 14→35, 29→50, 44→64, 61→79, 72→90`) | `11` (`23→4, 37→16, 47→19, 55→24, 68→33, 77→42, 84→52, 92→59, 95→48, 97→63, 99→12`) | Brutal (`crimson-obsidian`) |
| 4 | `ESKALATOR_RUSH` | Kebut Langit | `10×10` (100) | `8` (`2→38, 7→48, 12→68, 21→62, 30→71, 43→84, 52→91, 65→96`) | `8` (`46→9, 58→17, 69→24, 78→31, 85→27, 90→35, 94→41, 98→19`) | Ekstrem (`midnight-gold`) |
| 5 | `LEMBAH_TAKTIS` | Lembah Berliku | `10×10` (100) | `9` (`4→17, 9→29, 19→39, 26→45, 35→56, 49→69, 59→78, 70→89, 80→95`) | `9` (`22→6, 32→14, 42→24, 53→34, 63→44, 74→54, 84→65, 92→73, 97→82`) | Taktis (`terracotta-sand`) |
| 6 | `MINI_64` | Mini Kilat 64 | `8×8` (64) | `6` (`3→22, 6→18, 11→30, 20→42, 35→54, 45→61`) | `6` (`15→4, 27→9, 38→19, 49→29, 56→37, 62→24`) | Cepat 8×8 (`walnut-cream`) |
| 7 | `RANDOM` | Peta Acak | `10×10` / `8×8` | `8` (10×10) / `6` (8×8) | `8` (10×10) / `6` (8×8) | Prosedural tervalidasi (fallback ke `CLASSIC_MEJA` / `MINI_64` setelah 20 percobaan) |

#### Petak Kejutan (`specialTilesEnabled`, default `false`) & Aturan Dadu
- **Jumlah Petak Kejutan**:
  - Frontend JS / Node (`domain.js`): **8 petak** pada `10×10` (`3 EXTRA_ROLL`, `2 SKIP_TURN`, `3 SHIELD`) dan **5 petak** pada `8×8` (`2 EXTRA_ROLL`, `1 SKIP_TURN`, `2 SHIELD`).
  - Backend Rust (`snakes.rs`): **6 petak** (`2 EXTRA_ROLL`, `2 SKIP_TURN`, `2 SHIELD`).
- **3 Efek Petak Kejutan**: `EXTRA_ROLL` (`+1` lempar lagi), `SKIP_TURN` (`❄` beku 1 giliran & membatalkan extra turn), `SHIELD` (`🛡` perisai anti-ular 1× pakai).
- **Aturan Main**: `playerCount` `2..6` (default `2`), `finishRule` (`'BOUNCE_BACK'` default vs `'EXACT_STAY'`), `tripleSixPenalty` (`true`), `mustRollSixToStart` (`false`), `extraTurnOnSix` (`true`), `snakeCancelsExtraTurn` (`false`), `kickOpponent` (`false`, menendang lawan di petak tujuan balik ke `0`), `endOnFirstWinner` (`false`), `turnTimerSeconds` (`0` lokal / `15` online), `disconnectPolicy` (`'BOT_TAKEOVER'` vs `'FORFEIT'`).
- **Kanvas**: Penomoran boustrophedon (zig-zag dari kiri bawah), 4 Z-layer, pipeline animasi 3 tahap (`steps` `140ms/petak` → `pause` `210ms` → `slide` `580ms`), penghargaan pasca-game (`Raja Tangga`, `Korban Ular`), fitur `Auto-Roll` & `Skip Anim`.

---

## 7. Sistem Mini Turnamen (End-to-End)

**File Terkait**:
- Rust: `backend-rust/src/tournament.rs` (~7.099 baris), `backend-rust/src/room/actor.rs`, `backend-rust/src/main.rs`
- Node.js: `server/shared/tournamentStore.js` (~3.557 baris), `server.js`
- Frontend & Data: `public/js/core/tournament.js` (~3.900 baris, lazy-loaded), `data/tournaments.json`

### 7.1 Game Didukung, Format & Skoring
| `gameId` | Nama | Format | Aturan Match Bracket |
|---|---|---|---|
| `catur` | `Catur Kayu` | **`bracket` SAJA** (`points` ditolak) | Prelim `bo1`; main bracket sesuai `chessFormat` (`bo1`, `bo3`, atau default `bo3_semi_final` yaitu `bo3` saat `matchCount <= 2`). Time control: `10+5` (default) atau `5+3`. |
| `meja-memori` | `Meja Memori` | `bracket`, `points` | Prelim `bo1`; main bracket selalu `bo3`. |
| `uno-klasik` | `UNO Klasik` | `bracket`, `points` | `bo1` (Points: Rust `bo1`, Node `ffa_1game`). |
| `ludo-kayu` | `Ludo Kayu` | `bracket`, `points` | `bo1` (Points: Rust `bo1`, Node `ffa_1game`). |
| `ular-tangga` | `Ular Tangga Klasik` | `bracket`, `points` | `bo1` (Points: Rust `bo1`, Node `ffa_1game`). |

Urut Kilat tersedia untuk bracket 1v1 dengan tempo normal dan 6 ubin.

- **`bracket`**: Single-elimination 1v1 (`tableSize = 2`), `maxPlayers` `2..=32` (default `8`).
- **`points`**: Meja FFA multi-pemain sepanjang `totalRounds` (`1..=3`, default `2`), `maxPlayers` `4..=32` (default `8`), `tableSize` (Rust `2..=6`, Node `2..=4`, default `4`).
  - Poin meja: jika `tableCount <= 2` → Peringkat 1 = `3` pt, Peringkat 2 = `1` pt; jika `tableCount >= 3` → Peringkat 1 = `3`, Peringkat 2 = `2`, Peringkat 3 = `1`, Peringkat 4+ = `0`.
  - Tie-breaker klasemen: `points DESC` → `wins DESC` → `joinedAt ASC`.

### 7.2 Enum Status Turnamen, Peserta & Match
- **10 Status Turnamen**: `registration` → `registration_closed` → `bracket_draft` *(Rust menyamarkannya sebagai `registration_closed` untuk non-host)* → `bracket_published` → `active` ⇄ `paused` → `dispute_window` → `payout_pending` → `finished` | `cancelled`.
- **10 Status Peserta**: `registered`, `auto_advance`, `checked_in`, `playing`, `active`, `eliminated`, `wo`, `dq`, `withdrawn`, `champion`.
- **6 Status Match**: `waiting`, `ready`, `checkin`, `playing`, `disputed`, `completed` (`isSealed = true`).

### 7.3 Bracket Revision 2 & 3 (Zero-BYE $N-1$ Pertandingan Nyata)
- **Algoritma $N-1$ Tanpa Kartu BYE**:
  - $pSize = 2^{\lfloor \log_2(N) \rfloor}$, $eCount = N - pSize$ (jumlah match pendahuluan), $autoCount = pSize - eCount$ (seed teratas langsung lolos ke Round 2 dengan `autoAdvanceRound = 2`).
  - Total match selalu persis $N - 1$; tidak pernah ada kartu BYE (`reasonType` tidak pernah `"bye"`).
  - Bila $eCount > 0$, $2 \cdot eCount$ seed terbawah beradu di Round 1 (`"Babak Pendahuluan"`, `isPreliminary = true`, `matchFormat = "bo1"`), dipasangkan terkuat vs terlemah (`autoCount + k` vs `N - 1 - k`).
  - Folding standar seed (`build_standard_seed_order`): `[1, 2]` → `[1, 4, 2, 3]` → `[1, 8, 4, 5, 2, 7, 3, 6]`, dst.
- **Alur Luncur 4 Langkah Ketat & Commit-Reveal**:
  1. `POST /close-registration` (tutup daftar, hapus hold, tutup & email waitlist).
  2. `POST /draw-bracket` (acak seed dengan SHA-256 `drawSeedReveal` & simpan `drawCommitHash = SHA-256(drawSeedReveal)`; mendukung `swapA`/`swapB` saat status `bracket_draft`).
  3. `POST /publish-bracket` (kunci bagan secara publik & email seluruh peserta).
  4. `POST /start` (buka check-in `auto_advance` atau `synchronized` dengan `roundSchedules`).
  - Setiap mutasi menaikkan field `version` untuk optimistik concurrency.

### 7.4 Autentikasi Owner/Host & Pembuatan Turnamen
- **Admin Key**: Header `X-Admin-Key`, dicocokkan secara constant-time terhadap `TOURNAMENT_ADMIN_KEY` (fallback ke `FEEDBACK_ADMIN_KEY`). Akses panel via `/?admin=turnamen` → `GET /api/tournaments/admin/check` → disimpan di `sessionStorage['meja-main-trn-admin-key']`.
- **Host Token**: Token hex 32-char per turnamen (`X-Host-Token`) disimpan di `localStorage['meja-main-tournaments-v1']`.
- **Aturan Identitas Admin**: Admin tidak boleh bermain atau memegang kursi peserta di dalam turnamen.
- **Pembuatan (`POST /api/tournaments`)**: Kode 6 char dari alfabet 31 char `ABCDEFGHJKMNPQRSTUVWXYZ23456789` (tanpa `0/O/1/I/L`). Kapasitas store `MAX_TOURNAMENTS = 100` (evict yang `finished`/`cancelled` paling lama lebih dulu). Parameter penting: `title` (3–60), `hostName`, `gameId`, `format`, `visibility`, `minPlayers`/`maxPlayers`, `prize`, `prizeSource`, `prizeReady`, `scheduleText`, `scheduleMode`, `checkinDelaySecs` (`0..1800`), `checkinToleranceSecs` (Rust `30..3600` / Node `60..3600`, default `600`), `chessFormat`, `chessTimeControl`, `disputeWindowHours` (`0..72`, default `24`), `feedbackRequired` (default `true` saat dibuat), `rules`.

### 7.5 Registrasi Email OTP, Waitlist & Session Recovery
1. **`POST /register/request-otp`**:
   - Wajib `ageConfirmed: true`, `rulesAccepted: true`, dan `feedbackAccepted: true` (jika `feedbackRequired == true`).
   - `fullName` (`3–60` char) & `displayName` opsional (`2–24` char; memblokir `14` kata/pola impersonasi seperti `admin`, `panitia`, `meja main`, `official`, `owner`, `http://`, `.com`, `.id`, dll.). Jika kosong, nama otomatis dibuat unik (`First L.` → `First La.` → angka).
   - **Normalisasi Email & Anti-Spam**: Memetakan `googlemail.com` → `gmail.com`, menghapus `+tag` dan titik `.` pada local-part Gmail; memblokir `16` domain email sekali pakai (`mailinator.com`, `tempmail.com`, `10minutemail.com`, `yopmail.com`, `trashmail.com`, dll.). Satu email ternormalisasi hanya boleh mendaftar sekali.
   - **WhatsApp Opsional**: Format Indonesia `08[1-9]...` (`10–14` digit) atau `628[1-9]...` (`11–15` digit) dengan anti-spam digit berulang.
   - **Deteksi IP**: `ipHash = SHA-256(clientIp)[..16]`; tampilan Host menandai `ipFlag: true` ("IP Sama") jika >1 peserta berbagi `ipHash`.
   - **OTP & Hold**: 6 digit acak disimpan sebagai `SHA-256(otp)` (`otpHash`), berlaku `10 menit`, mengunci slot (`HOLD_EXPIRY_MS = 15 menit`), jeda kirim ulang `60 detik`, maksimal `5` kali salah OTP sebelum pending dihapus (`429 OTP_TOO_MANY_ATTEMPTS`).
   - **Waitlist**: Jika kuota penuh, masuk daftar tunggu; keluar saat `registration` mempromosikan `waitlist[0]` secara FIFO & mengirim email konfirmasi.
2. **`POST /register/verify-otp`**: Menghasilkan `playerToken` (32 char), `participantCode` (8 char), dan single-use `magicToken` (`7 hari`, link `/?tournament=CODE&magic=TOKEN`), lalu mengirim email.
3. **Pemulihan Sesi (`POST /auth/code` & `POST /auth/resend-access`)**:
   - `auth/code` menerima `magicToken` sekali pakai ATAU `participantCode` (+ `email` wajib di Rust), lalu menambahkan `playerToken` baru ke `extraTokens` (max `8` Rust / `6` Node) agar login multi-tab tidak memutus sesi lama.
   - `auth/resend-access` merotasi `magicToken` (menghanguskan link lama) dan selalu mengembalikan `200` generik (anti-enumerasi email).

### 7.6 Room Turnamen Otomatis di Rust dan Node.js
- **Di Rust (`room/actor.rs`, `ws.rs`, `main.rs`)**:
  - Ketika seluruh peserta match check-in dan waktu mulai tercapai, `TournamentStore` menghasilkan `TournamentRoomSpec` dan `main.rs` menjalankan `spawn_tournament_room_actor`.
  - **Aturan Game Terkunci per Game**:
    - `catur`: `{ timePreset: chess_time_control, sideSelection: "RANDOM", allowUndo: false, tournamentMode: true }`
    - `meja-memori`: `{ cardCount: 24, peekSeconds: 3, turnSeconds: 20, skillsEnabled: true }`
    - `uno-klasik`: `{ variant: "classic", gameMode: "quick", turnSeconds: 45, fillWithBots: false }`
    - `ludo-kayu`: `{ mode: "quick", endOnFirstWinner: true }`
    - `ular-tangga`: `{ boardId: "classic" }`
  - Room bersifat `Private` tanpa host (`isHost: false`). Pemain meminta tiket sekali pakai (`POST /matches/:mid/ticket`, TTL `90s` Rust / `120s` Node; Admin ditolak `403 ADMIN_NO_SEAT`) lalu masuk via WS `JoinTournamentRoom { code, ticket, takeOver }`.
  - **Takeover Multi-Perangkat**: Jika kursi sudah aktif di tab/device lain dan `takeOver == false` → `409 SESSION_ACTIVE_ELSEWHERE`. Jika `takeOver == true`, socket lama menerima `SessionTakenOver`.
  - **Spectator**: Siapa pun (termasuk Admin) dapat menonton lewat `SpectateTournamentRoom` (read-only).
  - **Window Persiapan & Budget Reconnect**: Prep `60 detik` (berakhir lebih cepat jika semua peserta masuk); budget reconnect kumulatif **`180 detik` (`180_000 ms`)** per peserta per match (hanya berkurang setelah prep usai & saat tidak di-pause). Habis budget = kalah (`LAWAN_TERPUTUS`), atau `TANPA_PEMENANG` jika keduanya habis dalam `1000ms`.
  - **Bo3 & Tiebreak Catur**: Bo3 first-to-2 wins (jeda antar game `20s`, atau `10s` jika seri non-catur). Jika catur seri: `tiebreak_stage 0 → 1` (rapid `5+3`, tukar warna), jika seri lagi `1 → 2` (**Armageddon**: Putih `5m`, Hitam `4m`, inc `0`, seri = Hitam menang).
  - **Auto-Finalisasi**: Hasil akhir room otomatis memanggil `finalize_match_from_room`, menyegel room (`is_sealed = true`), memajukan pemenang di bagan, dan mengirim `TournamentMatchFinalized`.
- **Di Node.js**: `server/shared/tournamentRooms.js` membuat room privat setelah check-in. `POST /api/tournament-rooms/:code/join` menukar tiket sekali pakai dengan sesi kursi SSE. Pengelola otomatis memulai setelah semua peserta tersambung atau persiapan 60 detik habis, menghitung kuota reconnect 180 detik, menjalankan Bo3/tiebreak catur, dan memfinalisasi hasil. Penonton memakai jalur WebSocket Rust.

### 7.7 Sengketa, Moderasi & Diskualifikasi
- **Laporan Pemain (`POST /matches/:mid/report`, `/ticket-report`, `/dispute`)**:
  - Saat match `playing`: membuat tiket laporan non-blocking.
  - Setelah `completed`: dalam jendela **5 menit** (`REPORT_WINDOW_MS = 300_000`) untuk non-final atau selama `dispute_window` untuk Final (selama match lanjutan belum jalan), laporan peserta match memicu status `disputed` dan menahan match berikutnya (`heldByDisputeMatchId`).
- **Resolusi Admin (`POST /matches/:mid/admin-resolve`)**: 6 aksi = `reject_report`, `resume_match`, `rematch`, `reschedule_final` (max `1x` untuk Final double no-show dengan auto-close `24 jam`), `close_no_champion`, dan `set_result`.
- **Override Hasil (`POST /matches/:mid/result`)**: Mengubah hasil match yang downstream-nya sudah jalan meminta `confirmCascade: true` (`409 CASCADE_CONFIRMATION_REQUIRED`) dan membersihkan bagan lanjutan.
- **Diskualifikasi (`POST /participants/:pid/disqualify`)**: Menggugurkan peserta tanpa menghidupkan kembali lawan yang sudah tereliminasi. Jika juara (`championId`) didiskualifikasi, `runnerUpId` yang layak dipromosikan (di Rust dibatasi hanya saat status `dispute_window`).

### 7.8 Sistem Klaim Hadiah (Opsi B — 2 Langkah) & Enkripsi
- **State Machine `payout.status`**:
  - `unpaid` → `claim_sent` (`POST /payout/send-claim`, batas klaim `7 hari`, link berlaku `72 jam`, dapat diperbarui via `resend-claim`)
  - → `payout_submitted` (setelah `POST /payout/submit` bila `feedbackRequired == true` & `feedbackStatus == "pending"`)
  - → `claim_complete` (setelah Step 2 `POST /payout/feedback` atau `POST /payout/exempt-feedback`, atau langsung jika `!feedbackRequired`)
  - → `correction_requested` (`POST /payout/request-correction`, batas revisi `3 hari`)
  - → `paid` (`POST /payout/mark-paid`, memicu `status = "finished"` & email bukti) | `forfeited` (`POST /payout/forfeit-to-runnerup`, percobaan pertama memindahkan hak klaim ke `runnerUpId`, percobaan kedua menutup hadiah).
- **Field Form Klaim Saat Ini (`#trn-claim-form`)**:
  - **Perubahan Penting (Commit `aa47af4`)**: Seluruh input **Wali / Orang Tua (`<18`) telah dihapus dari UI & payload frontend**.
  - Field yang dikirim saat ini: `claimToken`, `methodType` (`"ewallet" | "bank" | "digital_bank"`), `providerName`:
    - `ewallet`: `DANA`, `GoPay`, `OVO`, `ShopeePay`, `LinkAja`
    - `bank`: `BCA`, `BRI`, `BNI`, `Mandiri`, `BSI`, `CIMB Niaga`, `Permata`, `Danamon`, `BTN`, `OCBC`, `Maybank`, `OTHER`
    - `digital_bank`: `SeaBank`, `Bank Jago`, `Blu by BCA Digital`, `Bank Neo Commerce`, `Jenius`, `Allo Bank`, `Superbank`, `Line Bank`, `Krom Bank`, `Bank Saqu`
  - Plus `accountNumber` (validasi panjang spesifik per bank/ewallet + anti-spam digit) dan `accountName` (huruf & spasi min 3 char, dicocokkan ke `fullName` peserta → `nameMatches`).
  - *(Catatan: backend Rust & Node masih mempertahankan field opsional `isGuardianAccount`/`guardianName` untuk kompatibilitas data lama).*
- **Enkripsi Payout Lintas Backend**: kedua backend menulis AES-256-GCM sebagai Base64 `iv:tag:ciphertext` dan membaca payout Rust lama berformat hex dengan verifikasi HMAC. Gunakan kunci enkripsi yang sama ketika memindahkan backend.
- **Tampilan Publik vs Admin**: Publik hanya melihat `accountMasked` (`••••1234`). Endpoint `GET /payout/admin` mengembalikan nomor rekening hasil dekripsi, `nameMatches`, `duplicateAccountFlag` (cek `SHA-256(accountNumber)` lintas seluruh turnamen untuk cegah multi-akun), dan mencatat audit `VIEW_PAYOUT_DATA`.

### 7.9 Share Undangan, OG SSR & Penyimpanan (`data/tournaments.json`)
- **Link Undangan**: `{origin}/?tournament={CODE}` (deep-link `&magic=`, `&claim=`, `&survey=` otomatis dibersihkan dari URL bar oleh `app.js` lewat `history.replaceState`).
- **Format Teks WhatsApp (`#trn-copy-link-btn`)**: Mencantumkan judul turnamen, game + format, hadiah, jadwal (jika ada), kuota peserta, dan link `/?tournament={CODE}`.
- **Penyimpanan (`TOURNAMENT_STORE_PATH`, default `./data/tournaments.json`)**: Penulisan atomik via file temp per-PID lalu `rename`. Di disk: `accountEncrypted` terenkripsi; `otpHash`, `claimTokenHash`, `accountHash`, `payoutAccountHashes`, `ipHash`, dan `surveyTokens[].tokenHash` di-hash SHA-256; PII (`fullName`, `email`, `whatsapp`) dan token sesi (`hostToken`, `participants[].token`, `magicToken`) disimpan sebagai JSON plaintext.
- **UI Frontend (`tournament.js`)**: 5 tab (`ringkasan`, `peserta`, `bagan`, `hasil`, `hadiah`), polling detail tiap `4.000 ms` & direktori tiap `30.000 ms` (pause otomatis saat tab disembunyikan), akordeon bagan di mobile `<= 760px`, HUD room `#trn-room-hud`, dan banner kembali `#trn-return-banner`.

---

## 8. Layanan Email Transaksional (`email.rs` & `emailService.js`)

- **Env Vars & Pemilihan Provider**:
  - `EMAIL_PROVIDER`: `"resend"`, `"brevo"`, atau `"console"`. Jika kosong: otomatis `"resend"` bila `RESEND_API_KEY` ada, else `"brevo"` bila `BREVO_API_KEY` ada, else `"console"` (cetak ke log/stdout tanpa mengirim jaringan).
  - `EMAIL_FROM` (default `"Meja Main <noreply@mejamain.web.id>"`), `PUBLIC_BASE_URL` (default `"https://mejamain.web.id"`). *Catatan: `RESEND_FROM` tidak dibaca.*
- **Mekanisme Transport**:
  - **Node.js**: Native `fetch` dengan `AbortController` timeout `12s` (+ hook `onSend` untuk testing).
  - **Rust**: Tanpa crate HTTP client; memanggil CLI sistem `curl -sS -f -X POST --max-time 12 -K - <url>` di `spawn_blocking` dengan timeout `15s` sambil mengalirkan header & body via stdin (`-K -`) agar API key tidak bocor di `argv`.
- **10 Template Email (HTML `#FBF1DE` kayu hangat + fallback teks)**:
  1. `otp` (kode OTP 6 digit, `10 menit`)
  2. `confirmed` (kode peserta 8 char + magic link `7 hari`)
  3. `bracket` (lawan Babak 1 / auto-advance + link bagan)
  4. `winner_claim` (link klaim `72 jam`, menyebut alur 2 langkah jika `feedbackRequired`)
  5. `payout_paid` (rekening tersamar + catatan bukti transfer)
  6. `resend_access` (kode peserta + magic link baru `7 hari`)
  7. `waitlist_confirmed` (nomor urut antrean `#N`)
  8. `generic_notice` (tags: `withdraw`, `waitlist_closed`, `cancelled`, `payout_correction`)
  9. `winner_feedback_reminder` (pengingat `24 jam` & `72 jam` untuk Step 2 feedback)
  10. `tournament_survey` (link survei sekali pakai `/?tournament=CODE&survey=TOKEN`)
- **Penanganan Error**: OTP dan Winner Claim menunggu respon provider dan mengembalikan `502` bila gagal; notifikasi lain berjalan fire-and-forget di Rust. *(Lihat Bagian 17 untuk bug tuple 4-elemen di `main.rs` pada 4 email `generic_notice`.)*

---

## 9. Sistem Feedback & Kontrak Silang (`shared/feedbackContract.json`)

- **Penyimpanan**: JSONL di `FEEDBACK_STORE_PATH` (`./data/feedback.jsonl`), antrean memori max `2000` entri.
- **2 Jalur Feedback**:
  1. **General Feedback (`POST /api/feedback`)**: Dari `#feedback-modal` (header/drawer/footer). Kategori: `saran`, `ui`, `bug`, `lainnya`. Nama max `24` char (default `"Anonim"`), pesan `5–600` char. Menolak 33 pola berbahaya XSS/SQLi (`400`) & menghapus `<`/`>`.
  2. **Structured Tournament Feedback (`shared/feedbackContract.json`, `APP_VERSION = "2026.12"`)**:
     - **4 `sourceType`**: `winner_claim` (wajib Step 2 klaim hadiah: rating `1..5`, topik dari 5 pilihan, `jawabanUtama` `20–1000` char, `adaBug` boolean, `detailBug` `<=1000`, `saranLain` `<=1000`), `participant_post_match` (opsional rating `1..5` + komentar `<=500`), `participant_survey` (token email sekali pakai, minimal 1 dari rating/jawaban/adaBug), dan `problem_report` (`topik` + `jawabanUtama` `10–1000`, otomatis `adaBug: true`).
     - **5 Topik Wajib**: `'Gameplay & Aturan'`, `'Alur Turnamen'`, `'Tampilan HP / Desktop'`, `'Bug / Delay / Koneksi'`, `'Lainnya'`.
     - **Normalisasi Teks (`normalizeFeedbackText`)**: Unicode NFC + folding ASCII fullwidth (`\uFF01–\uFF5E`) + hapus karakter kontrol/zero-width/BiDi + rapikan spasi. **Karakter `<` dan `>` dipertahankan apa adanya sebagai plain text** (tidak ditolak, di-escape saat tampil via `textContent`).
     - **Soft Flag `lowQuality: true` (diterima server, namun frontend memberi 1× peringatan lembut)**: (a) karakter sama berulang `>= 6` kali berurutan, (b) rasio karakter unik `< 25%` pada teks `>= 20` char, (c) satu kata mendominasi `> 60%` total kata, atau (d) `< 3` kata.
     - **Keandalan & Fitur Tambahan**: Idempotency via `clientRequestId` / natural composite key; tulis ketat ke disk sebelum masuk memori (`500 FEEDBACK_PERSIST_FAILED`, draf dipertahankan di `sessionStorage`); reminder otomatis `24j` & `72j` (tidak pernah menghanguskan hadiah); pengecualian admin (`POST /payout/exempt-feedback`); `anonymizeParticipant` (ganti nama menjadi `"Peserta Dihapus"`).
     - **Owner Inbox (`?admin=masukan` / tab Owner di `#feedback-modal`)**: Auth via `X-Admin-Key`, 6 filter (`sourceType`, `tournamentCode`, `rating`, `adaBug`, `unreadOnly`, `lowQualityOnly`), ringkasan rata-rata rating pemenang vs peserta lain, tandai dibaca, hapus, dan **Ekspor CSV 21 kolom** dengan sanitasi formula-injection (prefix `'` untuk awalan `=`, `+`, `-`, `@`, `\t`, `\r`).

---

## 10. Frontend Core Shell, Navigasi SPA, Recovery & Lazy Loading

**File**: `public/index.html`, `public/js/core/app.js`, `public/js/core/wsClient.js`, `public/games/shared/{boardLobbyUi.js, boardOnlineBase.js}`, `public/games/registry.js`

### 10.1 Semua 21 View (`#view-*`) & Overlay Utama
`setView(viewName)` menukar class `.hidden` di seluruh 21 view dan mengatur class `#app-shell` (`is-landing`, `is-desk`, `is-playing`, `is-uno-play`, serta `body.is-viewport-locked`):
1. `#view-landing` (`landing`) — Hero, UNO Spotlight, Carousel 6 Game, Keunggulan Emerald, Alur 2 Jalur, Footer.
2. `#view-hub` (`hub`) — Arena Pilih Game (filter `all`/`live`/`online`).
3. `#view-tournament` (`tournament`) — Mini Turnamen + `#trn-admin-panel`.
4. `#view-setup`, 5. `#view-lobby`, 6. `#view-play` — Meja Memori.
7. `#view-seq-setup`, 8. `#view-seq-play`, dan `#view-seq-lobby` untuk room Urut Kilat.
9. `#view-uno-setup`, 10. `#view-uno-lobby`, 11. `#view-uno-play` — UNO Klasik / No Mercy / Kustom (termasuk `#uno-lobby-config-pane` mobile).
12. `#view-catur-setup`, 13. `#view-catur-lobby`, 14. `#view-catur-play` — Catur Kayu.
15. `#view-ludo-setup`, 16. `#view-ludo-lobby`, 17. `#view-ludo-play` — Ludo Kayu.
18. `#view-snakes-setup`, 19. `#view-snakes-lobby`, 20. `#view-snakes-play` — Ular Tangga Klasik.

**Modal & Overlay Penting**: `#join-room-menu`, `#mobile-nav-drawer`, `#loading-overlay`, `#global-alert`, `#rules-modal` (7 tab), `#catur-promo-modal`, 6 result modals (`#result-modal`, `#seq-result-modal`, `#uno-result-modal`, `#catur-result-modal`, `#ludo-result-modal`, `#snakes-result-modal`), `#surrender-modal`, `#uno-color-modal`, `#uno-challenge-modal`, `#trn-problem-modal`, `#feedback-modal`, `#room-chat-fab`/`#room-chat-toast`/`#room-chat-drawer`, `#room-voice-bar`, `#trn-room-hud`, `#trn-return-banner`, `#mem-play-join-req-bar`, `#uno-play-join-req-bar`.

### 10.2 URL Params, History API & `popstate`
- **Query Params saat Boot (`app.js`)**:
  - `?tournament=<CODE>` (+ opsional `&magic=`, `&claim=`, `&survey=`, yang segera dihapus dari URL via `history.replaceState` ke `/?tournament=<CODE>`). *(Catatan: `?turnamen=` dan `?t=` tidak dipakai.)*
  - `?admin=turnamen` → lazy-load `tournament.js` & buka Owner Panel.
  - `?admin=masukan` → buka `#feedback-modal` di tab `'owner'`.
  - `?room=<CODE>` (+ opsional `&game=<ID>`) → coba `tryReconnectOnlineSession(cleanCode)`, atau masuk form `online_join` + cek `fetchRoomInfo` lintas game.
- **Tombol Back (`popstate`)**: Menutup overlay terlebih dahulu (`#surrender-modal` → `#rules-modal` → `#feedback-modal` → `#uno-lobby-config-pane` → `#mobile-nav-drawer` → `#room-chat-drawer` → `.play-actions-list`), lalu di mode main membuka konfirmasi `#surrender-modal` (menjaga `keepCurrentHistoryGuard`), dan di lobi otomatis keluar room (`cleanupActiveSessions`).

### 10.3 Refresh Recovery & Daftar Lengkap Storage Keys
Prioritas pemulihan saat boot:
1. Snapshot lokal eager (`uno-klasik-solo-snapshot`, `meja-memori-local-snapshot`, `urut-kilat-local-snapshot`).
2. Snapshot lokal lazy (`catur-kayu-local-snapshot`, `ludo-kayu-local-snapshot`, `ular-tangga-local-snapshot`).
3. Sesi online (`tryReconnectOnlineSession`: UNO → Catur → Ludo → Ular Tangga → Meja Memori, retry hingga `3×` jeda `450ms`/`900ms`).

- **`sessionStorage` (15 keys)**: `uno-klasik-solo-snapshot`, `meja-memori-local-snapshot`, `urut-kilat-local-snapshot`, `catur-kayu-local-snapshot`, `ludo-kayu-local-snapshot`, `ular-tangga-local-snapshot`, `meja-memori-online-session`, `uno-klasik-online-session`, `catur-kayu-online-session`, `ludo-kayu-online-session`, `ular-tangga-online-session`, `urut-kilat-online-session`, `meja-main-trn-admin-key`, `meja-main-trn-claim-<CODE>`, `meja-main-trn-fb-draft-<CODE>`.
- **`localStorage` (8 keys)**: `meja-memori-muted`, `meja-main-sfx-vol`, `meja-main-reduced-motion`, `meja-main-chat-fab-pos`, `meja-memori-solo-best-<cardCount>`, `meja-main-urut-best-<tileCount>`, `meja-main-tournaments-v1`, `meja-main-trn-pm-dismiss-<CODE>-<PID>`.

### 10.4 Lazy Loading & Dual-Transport Client
- **Eager static import**: `meja-memori`, `uno-klasik`, `urut-kilat`, `rules.js`, `sound.js`, `ruleCardsRenderer.js`, `voiceChat.js`.
- **Dynamic `import()` on demand**: `tournament.js`, `catur/controller.js`, `ludo-kayu/controller.js`, `ular-tangga/controller.js`.
- **Katalog dan hero**: `app.js` memakai `GAME_CATALOG` dari `registry.js` untuk filter Arena. Hero aktif memakai WebP dan markup, dengan `heroPreview.js` sebagai rujukan implementasi lama.
- **Server Browser & Return-to-Lobby**: Meja Memori & UNO melakukan polling direktori tiap `4500ms` (saat tab browse aktif), sedangkan Catur/Ludo/Ular Tangga memakai tombol refresh manual. Host yang menekan keluar/kembali ke lobi saat/sesudah main memanggil `returnToLobby()` agar seluruh pemain kembali ke lobi room bersama-sama.

---

## 11. Fitur Sosial In-Room: Draggable Chat, Emotes & WebRTC Voice Chat

### 11.1 Unified Draggable Room Chat (`app.js`, `index.html`)
- Aktif di lobi & meja main semua 6 game online.
- **Draggable FAB (`#room-chat-fab`)**: Pointer Events dengan ambang drag `6px`, posisi tersimpan sebagai rasio `{ rx, ry }` di `localStorage['meja-main-chat-fab-pos']`, drawer `#room-chat-drawer` dan toast `#room-chat-toast` (`4500ms`) otomatis menyesuaikan kuadran.
- **Zero-Screen-Lift Mobile Typing Bar**: Saat fokus input chat di layar sentuh selama gameplay, drawer memendek menjadi bar `34px` di atas layar (`top: max(42px, env(safe-area-inset-top))`) agar keyboard virtual tidak mendorong kanvas. UNO juga memiliki input inline `#uno-inline-chat-input`.
- **6 Quick-Chat Chips**: `Siap!`, `Gas mulai!`, `Wkwk 😂`, `Tunggu bentar ya`, `Hoki banget!`, `GG! 👏`.
- **Keamanan & Privasi**: Validasi 33 `CLIENT_DANGEROUS_CODE_PATTERNS`, buang `<`/`>`, max `200` char, render via `textContent`, riwayat max `80` pesan in-memory, badge unread hingga `99+`, isolasi join-sequence di server, dan `senderTag` HMAC.
- **UNO Emotes**: 9 stiker `.webp` (`mock, laugh, smug, sweat, angry, clap, cry, gloom, star`), cooldown `1200ms`.

### 11.2 WebRTC Voice Chat (`public/js/core/voiceChat.js`)
- **Topologi**: Peer-to-peer full mesh (`this.peers = Map`) lewat `RTCPeerConnection`.
- **ICE Servers**: STUN Google dan TURN opsional. Kedua backend mengeluarkan kredensial sementara melalui `GET /api/voice/ice` jika `TURN_URLS` dan `TURN_SHARED_SECRET` dikonfigurasi untuk relay yang sudah berjalan.
- **Mode Listen-Only & Alur Signaling**: Pemain tanpa mic tetap dapat mendengarkan: saat pembicara menyalakan mic (`join`), penerima mengirim `hello` langsung (`toPeer`), pembicara membalas `offer`, penerima membalas `answer`, lalu bertukar kandidat `ice` (antrean `pendingIce` max `40`). Matikan mic (`leave`) tetap menjaga koneksi penerima selama peer lain masih on-mic.
- **Kontrol & Indikator Bicara**: Toggle On-Mic (`#room-voice-pill-btn`, `#room-chat-voice-btn`, atau hotkey `M`; tidak ada hold-to-talk PTT atau tombol deafen terpisah). Deteksi bicara menggunakan `AnalyserNode` (`fftSize = 128`) tiap `180ms` dengan ambang `RMS > 0.032` untuk memberi efek glow `.is-speaking`.

---

## 12. Sistem Audio (`sound.js`)

**File**: `public/js/core/sound.js`

- **Sintesis SFX Prosedural**: Menggunakan `_tone`, `_glide`, dan `_noiseBurst` untuk seluruh 6 game + 37+ method UI. `initUiSounds()` memasang listener capture-phase global (`click`, `change`, `pointerdown`, `input` throttled `45ms`, `focusin`, `submit`) + `MutationObserver` modal/drawer dengan jendela deduplikasi `80ms` (`markUiSfxHandled`).
- **Playlist BGM Aktual (`BGM_PLAYLIST` — 5 MP3 di `public/assets/Audio/`)**:
  1. `Afternoon_at_the_Oak_Desk.mp3`
  2. `Coffee_and_Hardcover.mp3`
  3. `Lazy_Porch_Swing.mp3`
  4. `Midnight_Desk_Lamp.mp3`
  5. `Where_the_Water_Rests.mp3`
  - Bila semua MP3 gagal dimuat, otomatis jatuh ke `_startSynthBgm()` (loop lo-fi Rhodes/kalimba 4 akord pada ~73 BPM).
  - **Dynamic Volume Ducking**: `BGM_BASE_VOLUME = 0.24` (lobi/hub) → `0.075` (saat bermain) → `0.022` (saat announcer UNO bersuara), dikalikan `(0.25 + 0.75 * sfxVolume)`.
- **18 File Suara Announcer UNO (`public/assets/Audio/uno/`)**: `uno.mp3`, `skip.mp3`, `reverse.mp3`, `wild.mp3`, `caught.mp3`, serta `plus2`, `plus4`, `plus6`, `plus8`, `plus10`, `plus12`, `plus14`, `plus16`, `plus18`, `plus20`, `plus22`, `plus24`, `plus25.mp3` (11 klip prioritas di-preload sebagai `AudioBuffer`; nominal ganjil seperti `+15` otomatis dipetakan ke terdekat `plus14`/`plus16`).
- **Auto-Unlock & Hemat Baterai**: Audio terbuka pada gestur pengguna pertama (`initAutoBgm`). Saat `document.hidden` (`visibilitychange`) atau `pagehide`, `sound.pauseForBackground()` men-suspend `AudioContext` dan seluruh RAF loop kanvas dijeda (`setPaused(true)`).

---

## 13. Sistem Desain, Aset Visual, Mobile UX, PageSpeed, A11y, Shortcuts & AdSense

### 13.1 Token Desain & Tipografi ("Petualangan Kartu Kayu", `styles.css`)
- **Palet Utama**: Kayu `--wood-deep: #3A2415`, `--wood-mid: #5A3A21`, `--wood-oak: #8A5A30`; Felt `--felt-deep: #1F4D36`, `--felt-mid: #286446`; Linen `--linen-ground: #FBF1DE`, `--linen-surface: #FFFAF0`, `--linen-alt: #F1E2C4`; Brass `--brass: #F5B83D`, `--brass-dark: #C68A14`, `--brass-ink: #2B1A0F`; Teks `--ink-primary: #2B1A0F`, `--ink-on-dark: #FBF1DE`.
- **Warna Pemain P1–P6**: P1 Terracotta `#C6422C`, P2 Ocean `#275D85`, P3 Forest `#1F6844`, P4 Plum `#7A3B5E`, P5 Teal `#1C7C7B`, P6 Berry `#843B76`.
- **Tipografi & Anti-CLS**: `Baloo 2` (600, 700, 800) + `Nunito` (400, 600, 700, 800). Memakai 4 `@font-face` metrik-override (`Baloo2Win`, `Baloo2Fallback`, `NunitoWin`, `NunitoFallback`) di `#critical-css` dan `styles.css`. `fonts.js` menukar `#main-stylesheet` (`/styles.min.css?v=90`) dan `#gfonts-stylesheet` dari `media="print"` ke `media="all"` secara non-blocking.

### 13.2 Aset Visual & Mobile UX
- **Aset WebP Aktif (`public/assets/Bocah Chibi/`)**: `hero-banner.webp?v=4`, `hero-banner-portrait.webp?v=6`, `perks-mascot-transparent-156.webp` & `perks-mascot-transparent.webp`, `hub-icon-trophy.webp`, `hub-mascot-transparent.webp`, `hub-tavern-bg.webp`, `hub-tavern-table-fg.webp`. *(Di disk masih terdapat 24 PNG sumber ~21.2 MB yang tidak dipakai di runtime selain fallback `perks-mascot.png` / `hub-icon-trophy.png` di OG tag.)*
- **Navigasi Mobile**: Tidak ada bottom navbar. `< 980px` memakai tombol `Menu` → `#mobile-nav-drawer` (`width: min(296px, 84vw)`). Saat bermain (`is-playing:not(.is-uno-play)`), `.play-topbar` menyusut menjadi **minimalist navbar `32px` (`30px` landscape)**. Stage kartu (`play`, `seq_play`, `uno_play`) di layar portrait memicu rotasi paksa 90° (`is-force-landscape`) + Fullscreen API.

### 13.3 Pintasan Keyboard & Aksesibilitas Lengkap
| Cakupan | Tombol | Aksi |
|---|---|---|
| Global | `Escape` | Menutup dropdown, drawer, chat, rules, surrender, atau result modal (tidak menutup `#uno-color-modal` / `#uno-challenge-modal`) |
| Room Online (non-typing) | `T` atau `/` | Buka chat room & fokus input |
| Room Online (non-typing) | `M` | Toggle WebRTC On-Mic |
| Meja Memori (`#memory-canvas`) | `Panah`, `Enter`/`Space`, `1`–`3` | Geser fokus kartu, balik kartu, aktifkan skill 1–3 |
| Urut Kilat (`#sequence-canvas`) | `1`–`9`, `Panah` + `Enter`/`Space` | Tekan ubin langsung atau via fokus ring |
| UNO (`#view-uno-play`) | `D`, `P`, `K`, `U`, `C`, `Panah` + `Enter`/`Space`, `1`–`4` (di modal warna) | Draw, Play drawn, Keep drawn, Call UNO, Catch UNO, pilih kartu tangan, pilih warna Wild (`1`=Red..`4`=Blue) |
| Ludo & Ular Tangga | `Space` | Lempar dadu aktif |
| Catur Analyzer | `ArrowLeft`, `ArrowRight`, `Home`, `End`, `Space` | Mundur/maju 1 ply, awal, akhir, auto-play |
| Feedback Owner | `Enter` di `#fb-filter-code` | Muat ulang daftar feedback |

- **A11y**: Petunjuk keycap desktop (`(hover: hover) and (pointer: fine) and (min-width: 980px)`), ARIA `role="dialog"`/`status`/`log`, ikon geometris buta warna pada pemilih warna UNO, fokus `:focus-visible`, dan toggle `reduced-motion` (`localStorage['meja-main-reduced-motion']`).

### 13.4 Google AdSense (`public/ads.txt`, `fonts.js`, `styles.css`)
- Publisher ID: `ca-pub-8407690253451748` (`ads.txt`: `google.com, pub-8407690253451748, DIRECT, f08c47fec0942fa0`).
- **Deferred Loading (`fonts.js`)**: Tidak dimuat di `localhost`/`127.0.0.1`. Di produksi, script `adsbygoogle.js` baru disuntikkan setelah `window.load` + interaksi pertama (`pointerdown`/`keydown`/`scroll`/`touchstart`) atau timer `3500ms`.
- **Supresi In-Game (`styles.css:204-207`)**: `body.is-viewport-locked ins.adsbygoogle, .google-auto-placed { display: none !important; }` agar iklan tidak mengganggu permainan.

---

## 14. Keamanan, Rate Limiting & Privacy Architecture

### 14.1 Header Keamanan & CSP Persis (Rust & Node.js)
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(self), geolocation=(), payment=()`
- `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`
- `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload` *(hanya saat `x-forwarded-proto` = `https`)*
- **CSP 12 Direktif**: `default-src 'self'`; `script-src 'self'` + domain Google AdSense/TrafficQuality/Gstatic; `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`; `font-src 'self' https://fonts.gstatic.com`; `img-src 'self' data: https:`; `media-src 'self'`; `connect-src 'self'` (+ `ws: wss:` di Rust) + domain AdSense; `frame-src 'self'` + domain AdSense; `object-src 'none'`; `base-uri 'self'`; `frame-ancestors 'none'`; `form-action 'self'`.
- **Proteksi Path & IP**: Blokir `..`, `%2e%2e`, `\0`, `\`, dan segmen berawalan `.` (`.env`, `.git`). IP diekstrak dari entri **paling kanan** `X-Forwarded-For` (kecuali `TRUST_CF_HEADER=true` di Rust).
- **Redaksi State Anti-Cheat**: Meja Memori menyembunyikan `symbolId` kartu tertutup (kecuali `hinted` khusus pemilik skill); UNO menyembunyikan `hand` lawan, isi `drawPile`, dan `wasIllegal` saat `CHALLENGE_WD4`; Urut Kilat menyembunyikan pola pada kedua backend; Catur/Ludo/Ular Tangga adalah game informasi terbuka dengan RNG dadu di server.

### 14.2 Tabel Rate Limiting Lengkap
| Bucket | Rust Limit / Window | Node Limit / Window |
|---|---|---|
| Global HTTP | `300 / 60s` (`Retry-After: 10`) | `300 / 60s` (`Retry-After: 10`) |
| WS Upgrade / Frame | Upgrade `30 / 60s`; Frame `90 / 10s` (5 strikes = tutup) | *(SSE max 500 global / 10 per IP)* |
| Room Create / List / Lookup | Create `15/60s`, List `30/60s`, Lookup `30/60s` (Turnamen `40/60s`), ReqPoll `120/60s` | Create `15/60s`, Lookup `20/60s`, Action `60/10s` |
| Room Chat & Emote | Chat `>=600ms` & `6/8s`; Emote `1/1200ms` | Chat `>=600ms` & `6/8s`; Emote `1/1200ms` |
| General Feedback POST | `5 / 600s` | `5 / 600s` |
| Tournament Feedback POST | `15 / 600s` (berbagi key bucket `feedback_submit`) | `15 / 600s` (berbagi key bucket `feedback_submit`) |
| Feedback Admin | List/Delete `20 / 300s`; Read `30 / 300s` | List/Delete `20 / 300s`; Read `30 / 300s` |
| Turnamen Read | Detail/List `240 / 60s`; Survey `120 / 60s` | Detail/List/Other `240 / 60s`; Survey `120 / 60s` |
| Turnamen Admin & Create | Admin `20 / 300s`; Create `+10 / 600s` | Admin `20 / 300s`; Create `+10 / 600s` |
| Turnamen OTP & Resend | `request-otp` `8 / 600s`; `resend-access` & `resend-claim` `10 / 300s` | `request-otp` `8 / 600s`; `resend-access`/`resend-claim` ikut `tournament_write` (`40/60s`) + limit 3/jam per email |
| Turnamen Write Lainnya | `40 / 60s` | `40 / 60s` |

---

## 15. Environment Variables, Build & Deployment (Docker, GHCR, Render)

### 15.1 Inventaris Lengkap Environment Variables
| Env Var | Backend | Default | Fungsi |
|---|---|---|---|
| `PORT` | Rust / Node | `10000` (Rust) / `3000` (Node) | Port bind `0.0.0.0` |
| `NODE_ENV` | Node | *(unset)* | Mematikan log IP LAN saat `'production'` |
| `RUST_LOG` | Rust | `"info"` | Filter log `tracing` |
| `PUBLIC_DIR` | Rust | `"public"` / `"../public"` | Direktori file statis & `index.html` |
| `ALLOWED_ORIGIN` | Rust | `None` (same-origin) | Mengaktifkan `CorsLayer` (`"*"` atau origin exact) & cek WS/POST |
| `TRUST_CF_HEADER` | Rust | `false` | Mempercayai header `cf-connecting-ip` |
| `MAX_ROOMS` | Rust | `1000` | Batas maksimum room aktif |
| `MAX_ROOMS_PER_IP` | Rust | `5` | Batas room dibuat per IP |
| `MAX_LISTENERS_PER_ROOM` | Rust | `12` | Batas koneksi WS (pemain + spectator) per room |
| `MAX_WS_CONNECTIONS` | Rust | `1000` | Batas global koneksi WebSocket |
| `MAX_WS_PER_IP` | Rust | `12` | Batas koneksi WebSocket per IP |
| `MAX_WS_MESSAGE_BYTES` | Rust | `16384` | Ukuran maksimal frame/pesan WS |
| `WS_IDLE_TIMEOUT_SEC` | Rust | `75` (`15..=300`) | Timeout idle WebSocket |
| `GRACE_PERIOD_SEC` | Rust | `45` (`10..=120`) | Masa tenggang putus koneksi room non-turnamen |
| `ROOM_IDLE_TTL_SEC` | Rust | `7200` (`>=60`) | TTL tutup room tanpa koneksi aktif |
| `FEEDBACK_STORE_PATH` | Rust & Node | `./data/feedback.jsonl` | Path file JSONL feedback |
| `FEEDBACK_ADMIN_KEY` | Rust & Node | *(kosong)* | Kunci admin `X-Admin-Key` feedback (+ fallback turnamen) |
| `TOURNAMENT_STORE_PATH` | Rust & Node | `./data/tournaments.json` | Path file JSON turnamen |
| `TOURNAMENT_ADMIN_KEY` | Rust & Node | Fallback `FEEDBACK_ADMIN_KEY` | Kunci admin `X-Admin-Key` turnamen |
| `PAYOUT_ENCRYPTION_KEY` | Rust & Node | *(kosong)* | Kunci enkripsi nomor rekening hadiah |
| `EMAIL_PROVIDER` | Rust & Node | Auto (`resend`/`brevo`/`console`) | Transport email transaksional |
| `RESEND_API_KEY` | Rust & Node | *(kosong)* | API key Resend |
| `BREVO_API_KEY` | Rust & Node | *(kosong)* | API key Brevo |
| `EMAIL_FROM` | Rust & Node | `"Meja Main <noreply@mejamain.web.id>"` | Identitas pengirim email |
| `PUBLIC_BASE_URL` | Rust & Node | `"https://mejamain.web.id"` | Base URL untuk tautan di email |
| `TURN_URLS` | Rust dan Node | *(kosong)* | URL `turn:` atau `turns:` yang dipisahkan koma |
| `TURN_SHARED_SECRET` | Rust dan Node | *(kosong)* | Secret relay untuk kredensial TURN sementara |

### 15.2 Deployment & Perintah Kerja
- **Rust Production Container (`Dockerfile.rust`)**: 4-stage `cargo-chef` + `debian:trixie-slim`, port `10000`, `mkdir -p /app/data`, user `appuser`, healthcheck `curl -fsS http://127.0.0.1:${PORT:-10000}/api/health`.
- **CI/CD (`.github/workflows/build-rust-image.yml`)**: Otomatis build & push `ghcr.io/<repo>:rust-latest` & `rust-<sha>` saat ada push ke `main` pada `backend-rust/**`, `public/**`, atau `Dockerfile.rust`.
- **Node Container (`Dockerfile`, `Dockerfile.node`, `render.yaml`)**: `node:22-alpine`, port `3000`, healthcheck `/api/health`.
- **Perintah Lokal**:
  - `npm run build:css` — minify `styles.css` → `styles.min.css`
  - `npm start` — jalankan server Node.js
  - `npm test` — jalankan seluruh 16 file test Node.js (`node --test tests/*.test.js`)
  - `cargo build --release` / `cargo test` (di dalam `backend-rust/`) — build & test backend Rust.

---

## 16. Test Suite & Kualitas Kode

### 16.1 Katalog Tes Node.js
| # | File | Baris | Suites | Tests | Cakupan Utama |
|---|---|---:|---:|---:|---|
| 1 | `tests/catur.test.js` | 478 | 2 | 14 | FIDE rules, castling, EP pin, stalemate, dead pos, 3/5-fold, 50/75-move, clock, Bot 4 level, HTTP `/api/catur/rooms` |
| 2 | `tests/caturAnalyzer.test.js` | 88 | 0 | 3 | `analyzeChessMatch` Scholar Mate, queen blunder, `evalToWhitePercent` |
| 3 | `tests/caturBot.test.js` | 153 | 0 | 9 | Chess MASTER Mate-in-2/queen safety/K+Q mate/book bypass; Ludo HARD danger; UNO 7-Swap tactical |
| 4 | `tests/ludoKayu.test.js` | 341 | 2 | 11 | 2P diagonal, Quick Mode, Wajib Makan, safe tiles/stack, triple-6, Bot AI, HTTP `/api/ludo/rooms` |
| 5 | `tests/mejaMemori.test.js` | 726 | 3 | 12 | 200 kartu, 100 pasang simbol, streak, peek/turn timers, 12 skills, HTTP+SSE |
| 6 | `tests/returnToLobby.test.js` | 270 | 1 | 4 | `returnToLobby` di seluruh 5 manager + HTTP guard & SSE broadcast |
| 7 | `tests/roomChat.test.js` | 344 | 1 | 3 | Sanitasi BiDi, HMAC tag, isolasi history joiner baru, blokir XSS/SQLi, rate limit, kick revoke |
| 8 | `tests/security.test.js` | 274 | 1 | 6 | CSP/AdSense/HSTS, traversal/dotfile, anti-`__proto__`, `503`/`429`, rightmost XFF, feedback admin |
| 9 | `tests/serverBrowser.test.js` | 330 | 1 | 2 | Public/private room listing, blokir direct join private, join request & mid-game ACC |
| 10 | `tests/soundUi.test.js` | 158 | 0 | 5 | 37 method SFX Node-safe, `markUiSfxHandled`, `syncLobbyPresence`, `syncTurnState`, `syncConnectionState` |
| 11 | `tests/tournament.test.js` | 918 | 1 | 7 | Bracket N-1 tanpa BYE, points mode, Gmail norm/disposable, OTP, dispute/payout, T1–T37 |
| 12 | `tests/tournamentFeedback.test.js` | 786 | 1 | 5 | Kontrak `shared/feedbackContract.json`, 15 golden fixtures, low-quality, reminder, anonymize, CSV |
| 13 | `tests/ularTangga.test.js` | 365 | 2 | 11 | 7 preset + Random, special tiles, kick, bounce/exact, triple-6, HTTP `/api/ular-tangga/rooms` |
| 14 | `tests/unoKlasik.test.js` | 1521 | 2 | 26 | 108 dek, aksi, WD4 challenge, 2s catch window, SSE tickets, bot, last_loser, cumulative wins |
| 15 | `tests/unoNoMercy.test.js` | 958 | 2 | 14 | 174 dek, hierarchy stacking, Skip Everyone, Discard All, Wild Rev+4, 0/7, Roulette, Mercy +250 |
| 16 | `tests/urutKilat.test.js` | 140 | 1 | 2 | Playback → input solo, skor, surrender 3P lokal |
| 17 | `tests/urutKilatOnline.test.js` | — | — | — | Room privat, voice signaling, keamanan urutan, rematch, dan bergabung kembali |

- Pengujian saat ini mencakup opsi UNO, sesi room Urut Kilat, Catur, dan otomatisasi turnamen. Kartu pembuka Wild yang legal tetap dapat memindahkan UNO ke fase pemilihan warna.

### 16.2 Unit Test Rust
- Pengujian mencakup engine Meja Memori, Urut Kilat, UNO, dan Catur, lifecycle room, autentikasi WebSocket, chat, kontrak feedback, dan penyimpanan turnamen.

---

## 17. Daftar Lengkap Bug Teridentifikasi, Kesenjangan Paritas Tersisa (Rust vs Node.js) & Tech Debt

### 17.1 Semua Kesenjangan Paritas Tersisa Turnamen (Rust vs Node.js)
| # | Area | Rust (`tournament.rs`, `main.rs`, `email.rs`) | Node.js (`tournamentStore.js`, `server.js`, `emailService.js`) | Dampak |
|---|---|---|---|---|




| 5 | **Filter `?status=`** | Mendukung grup `"running"` & `"finished"` | Perbandingan string persis (`===`) | Filter `"Berlangsung"` di Node mengembalikan 0 item |
| 6 | **Redaksi `bracket_draft`** | Menyamarkan status publik jadi `registration_closed` | Membocorkan `status: "bracket_draft"` ke publik | Kebocoran status minor di Node |
| 7 | **Waktu Buka `drawSeedReveal`** | Hanya setelah `dispute_window`/`payout_pending`/`finished` | Sudah dibuka sejak `bracket_published` | Seed RNG terbuka terlalu awal di Node |
| 8 | **Isolasi Identitas Admin** | Memaksa `viewer_pid = None` bila `is_host == true` | Memungkinkan `isHost` & `viewerParticipantId` bersamaan | Melanggar invarian Rev 3 di Node |
| 9 | **Validasi Karakter Nama** | Izinkan huruf, spasi, `-`, `.` | Hanya huruf & spasi tunggal (sama seperti frontend) | Nama bertanda hubung/titik lolos API Rust tapi ditolak UI/Node |
| 10 | **Pemicu Waitlist OTP** | Menghitung `active + holds >= maxPlayers` lalu auto-waitlist | Cek `active >= maxPlayers`, kembalikan `409 TOURNAMENT_FULL` kecuali `joinWaitlist: true` | Beda perilaku saat kuota hampir penuh |
| 11 | **Cek Email `POST /auth/code`** | Wajib cocok email bila `normalized_email` ada | Email opsional | Node izinkan login kode saja |
| 12 | **Limit `resend-access`** | `10/5m` IP + `60s` cooldown email + `5/jam` | `40/1m` IP + `3/jam` email | Perbedaan batas anti-spam |
| 13 | **TTL Tiket Match** | `90s` | `120s` | Perbedaan minor |
| 14 | **Keluar Saat `bracket_draft`** | Hapus draft & balik ke `registration_closed` | Membiarkan peserta hantu di `matches` draft | Butuh undi ulang manual di Node |
| 15 | **Points Clamp & Label** | `tableSize` `2..=6`, `"Ronde N"`, `"bo1"`, min tol `30s`, `16` match → `"Babak 32 Besar"` | `tableSize` `2..=4`, `"Putaran N"`, `"ffa_1game"`, min tol `60s`, `16` match → `"Babak N"` | Drift label & rentang |
| 16 | **Status Izin `POST /pause`** | Hanya `active` | `active` & `dispute_window` | Rust tidak bisa pause saat `dispute_window` |
| 17 | **Guard DQ Juara** | Promosi `runnerUpId` hanya saat `dispute_window` | Promosi kapan pun `championId == pid` | Rust menolak DQ juara saat `payout_pending` |
| 18 | **Auth `POST /matches/:mid/room`** | Host/Admin saja (`403 SYSTEM_MANAGED_ROOM`) | Host/Admin + peserta match | Node izinkan peserta tempel room manual |
| 19 | **`admin-dispute` Hold** | Pause `RoomActor` live, tidak set `held_by_dispute_match_id` | Set `heldByDisputeMatchId`, tanpa pause room | Semantik pembekuan berbeda |

| 21 | **Retensi Audit Log** | Simpan `200` entri (kirim `60`) | Simpan `150` entri (kirim `60`) | Minor |
| 22 | **OG SSR `GET /`** | Hardcode `og:url` `mejamain.web.id`, tidak inject `og:image` & tidak dukung `?room=` | Dinamis dari header, inject `og:image`, dukung `?room=` | Node lebih lengkap |
| 23 | **Transfer `accountHash` & `cancel`** | Lupa hapus `payout.account_hash` saat transfer ke runner-up; `cancel` set `no_champion = true` | Hapus `accountHash`; `cancel` biarkan `noChampion = false` | Drift state minor |
| 24 | **Bug Email Notice Rust (BUG)** | `main.rs` baris `1332, 1407, 1678, 2832` salah memasukkan teks pesan (elemen ke-4 tuple) ke argumen `tournament_code` pada `send_generic_notice_email` | `fetch` native, mengirim `tournamentCode` yang benar | Link CTA email rusak di 4 aksi Rust (`leave`, `close-reg`, `cancel`, `request-correction`) |

### 17.2 Daftar Bug & Tech Debt Kode Lainnya
1. **Bug `ludo-kayu/bot.js` L39**: Membaca `state.rules?.mustCaptureToEnterHome` alih-alih `state.rules.wajibMakan`, menonaktifkan prioritas makan/membuntuti bot saat mode Wajib Makan aktif.

3. **Bug Duplikasi Markup `public/index.html`**: Terdapat **7 salinan tersembunyi** panel aturan `.rules-panel` Catur/Ludo/Ular Tangga yang tidak sengaja tertempel di dalam modal lain (`#surrender-modal`, `#result-modal`, `#seq-result-modal`, `#uno-color-modal`, `#uno-challenge-modal`, `#uno-result-modal`, `#feedback-owner-panel`), serta `styles.css:1-54` mengulang rule `html.is-css-swapping *` sebanyak 4 kali.


6. **Aset Legacy**: `public/js/core/heroPreview.js` menyimpan pratinjau kanvas lama. Folder `public/assets/Bocah Chibi/` menyimpan sumber PNG dan WebP yang dipakai antarmuka.


---

## 18. Quick-Start Guide & Checklist Sinkronisasi untuk AI Agent

Gunakan panduan ini sebelum memodifikasi kode agar tidak ada file terkait yang terlewat:

1. **Mengubah Aturan atau State Game**:
   - Ubah engine frontend di `public/games/<game>/` (dan `public/js/shared/` jika Meja Memori).
   - Ubah engine Rust di `backend-rust/src/games/<game>.rs` (+ `protocol.rs` / `room/actor.rs` jika ada aksi WS baru).
   - Ubah engine Node.js di `server/games/<game>/roomManager.js` (+ `routes.js` jika ada endpoint REST baru).
   - Perbarui tab aturan di `public/index.html` (`#rules-modal`) & `public/js/core/ruleCardsRenderer.js`.
   - Jalankan `npm test` dan `cargo test`.
2. **Mengubah Tampilan UI, CSS, atau JS Frontend**:
   - Edit `public/styles.css` → **wajib** jalankan `npm run build:css` untuk meng-update `public/styles.min.css`.
   - Naikkan angka versi `?v=` di `public/index.html` (untuk `styles.min.css?v=...`) atau `app.js` (untuk lazy modules `tournament.js`, `catur`, `ludo-kayu`, `ular-tangga`).
   - Pastikan mobile landscape (`max-height: 540px`), minimalist navbar (`< 980px`), dan keyboard shortcuts (`app.js`) tidak rusak.
3. **Mengubah Kontrak Feedback / Validasi**:
   - **Wajib** sinkronkan keempat tempat: `shared/feedbackContract.json`, `public/js/core/feedbackValidation.js`, `server/shared/feedbackStore.js`, dan `backend-rust/src/feedback.rs`, lalu verifikasi dengan `tests/tournamentFeedback.test.js` + `cargo test`.
4. **Mengubah Alur Mini Turnamen / Email**:
   - Sinkronkan `backend-rust/src/tournament.rs` + `main.rs` + `email.rs` dengan `server/shared/tournamentStore.js` + `server.js` + `emailService.js` dan `public/js/core/tournament.js`.
   - **Perhatian khusus**: Jangan ubah skema enkripsi payout hanya di satu backend tanpa migrasi, dan ingat Node `server.js` hanya dipakai untuk kompatibilitas/test sedangkan produksi memakai `Dockerfile.rust` (`backend-rust/`).
5. **Mengubah Pesan WebSocket `/ws`**:
   - Sinkronkan `backend-rust/src/protocol.rs` + `ws.rs` + `room/actor.rs` dengan `public/js/core/wsClient.js` + `public/games/shared/boardOnlineBase.js` + `<game>/onlineClient.js`.
   - Pastikan penamaan tag enum JSON tetap **PascalCase** (`ClientMessage`/`ServerMessage`) dan field payload tetap **camelCase**.

---

## 19. Pembaruan Terbaru (2026-12-10 s/d 2026-12-11, Commit `6998912`)

Ringkasan progres yang sudah di-commit, di-push ke `origin/main`, dan menjadi baseline aktif untuk pekerjaan berikutnya (termasuk Tahap 3 Meja Properti):

### 19.1 Sambung Kata — Upgrade Kamus, Validasi Cerdas, Streak & Bot Timing
- **Dokumentasi & Skrip**: `docs/games/SAMBUNG_KATA_UPGRADE.md`, `scripts/import-sambung-kata-dict.mjs`.
- **Database Kamus & Seeds**: `data/sambung-kata-dictionary.sqlite` + 5 dataset seed di `data/sambung-kata/seeds/` (`culture_science_food.json`, `fauna_flora.json`, `geography.json`, `regional_id.json`, `slang_daily.json`), dikelola oleh `server/games/sambung-kata/dictionaryDb.js`. `Dockerfile` sudah menyalin `COPY data ./data`.
- **Normalisasi & Validasi Bertingkat**:
  - `public/games/sambung-kata/normalizer.js` untuk normalisasi & sanitasi input.
  - `server/games/sambung-kata/wordValidator.js`: validasi aturan → kamus lokal SQLite → morfologi imbuhan Indonesia (`id-morphology`) → MediaWiki (`word|CapWord`) → Gemini Flash (`thinkingConfig: { thinkingBudget: 0 }`, `confidence >= 0.75`), tanpa meracuni DB dengan `REJECTED` permanen saat AI tidak tersedia.
- **Gameplay, Mode & Bot**:
  - Sistem Streak & bonus poin, Achievement, mode Lobby (Bebas, Klasik, Santai, Kategori, Custom), serta Admin Dictionary API (`server/games/sambung-kata/routes.js`).
  - Delay berpikir bot diperlambat agar realistis di `public/games/sambung-kata/bot.js` dan `backend-rust/src/games/sambung_kata.rs` (`santai`, `normal`, `cerdas`, `master`).
- **Aset & UI**: Penambahan aset `public/assets/Bocah Chibi/woman_*.png`, perbaikan loading hub & mobile UI Sambung Kata.

### 19.2 Meja Properti (Monopoli Meja Main v2.0) — Tahap 1 & Tahap 2 (`DONE`)
- **Keputusan Desain Kunci**:
  - `turnOrder` dipakai untuk **semua** urutan aksi gameplay (giliran, lelang properti, lelang bangunan, urutan proses kartu K15/D09); `seat` (0–5) murni untuk identitas kursi, posisi visual, dan deterministic tie-break.
  - **0 crate baru** di `backend-rust/Cargo.toml` (lingkungan build lokal tidak bisa mengakses `crates.io` karena `SEC_E_UNTRUSTED_ROOT`).
  - Feature flag `ENABLE_MEJA_PROPERTI` default `false`; 7 game existing tetap tidak berubah.
- **Tahap 1 — Pure Rust Engine (`backend-rust/src/games/property/`)**:
  - Modul: `rng.rs`, `estate.rs`, `deals.rs`, `turn.rs`, `mod.rs`, `tests.rs` (RNG deterministik, integer money, balanced ledger, continuation stack, unit test lengkap termasuk fixture `turnOrder != seat`).
- **Tahap 2 — Room Actor, `/ws` `property.*`, Persistence, Handover & Transport Guard**:
  - Migrasi SQL additive 11 tabel (§15): `backend-rust/migrations/0001_meja_properti.sql`.
  - `store.rs`: trait `PropertyStore`, `PostgresPropertyStore` (transaksi atomik via `psql` `BEGIN; ... COMMIT;` ke `DATABASE_URL`) dan `InMemoryPropertyStore` untuk test.
  - `dto.rs`: allowlist ketat `PublicMatchDto` / `PrivatePlayerDto` (menjaga `seed`, urutan deck, `heldCardIds` lawan, dan detail trade privat).
  - `guard.rs`: batas frame 16 KiB, JSON depth 12, tolak duplicate keys/float/NaN/unknown fields, token bucket rate limit (`10/5/40`, sync `1/s`), violation strikes, dan outbound gate (`32 pesan / 512 KiB`).
  - `adapter.rs`: `PropertyRoomEngine` (commit-before-publish, idempotency sebelum stale check, grace 60 detik tanpa auto-surrender, `controllerEpoch` increment + `STALE_EPOCH` stub `submit_bot_action_for_epoch_at`, pause maks 10 menit dengan rebase deadline).
  - Terhubung ke `config.rs`, `main.rs`, `protocol.rs`, `ws.rs`, `games/mod.rs`, `room/registry.rs`, `room/actor.rs`, serta diuji di `integration_tests.rs`.
- **Docker**: `Dockerfile.rust` sudah menyalin `backend-rust/migrations ./migrations` agar `include_str!` berhasil di Docker build.

### 19.3 Status Verifikasi & Langkah Berikutnya
- **Test Baseline Terakhir**:
  - `cargo test`: **87/87 passed, 0 failed** (43 game existing + 44 `games::property`).
  - `npm test`: **169/169 passed, 0 failed** (20 suite; jalankan berurutan setelah `cargo test`, jangan paralel).
- **Pekerjaan Selanjutnya (Tahap 3 Meja Properti)**:
  - Implementasi Bot AI 3 level (`Easy`/`Medium`/`Hard` + valuasi `JAIL_CARD`) di `backend-rust/src/games/property/bot.rs`, integrasi loop bot berbasis `controllerEpoch`, uji 1000-seed (`T43`), `T72`, dan load test `T76` (`RSS < 70%` dari 512 MB).
  - Catatan: lihat detail per-task di `contexts/antigravity_tahap1-meja-properti.md` dan `contexts/antigravity_tahap2-meja-properti.md`.
