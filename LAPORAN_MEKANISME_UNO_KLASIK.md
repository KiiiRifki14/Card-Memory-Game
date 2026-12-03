# Laporan Lengkap Mekanisme Permainan UNO Klasik (Meja Main)

Dokumen ini menjelaskan secara menyeluruh seluruh fitur, pengaturan pra-permainan (Setup & Lobi Online), aturan inti, mekanisme in-game, antarmuka meja, audio, kontrol, serta arsitektur sinkronisasi real-time pada permainan **UNO Klasik** di platform **Meja Main**.

---

## 1. Gambaran Umum Mode Permainan

UNO Klasik di Meja Main menyediakan tiga jalur masuk utama di halaman persiapan (`#view-uno-setup`):

| Mode Tab | Deskripsi | Jumlah Pemain | Sumber Eksekusi Logika |
| :--- | :--- | :--- | :--- |
| **Solo vs Bot AI** | Pemain (`P1`) melawan 1 hingga 3 Bot AI di perangkat lokal. | 2 - 4 kursi meja | `UnoLocalRunner` ([localRunner.js](public/games/uno-klasik/localRunner.js)) + `engine.js` |
| **Buat Room Baru** | Pemain menjadi **Host** dan membuat room online dengan kode unik 6 karakter serta tautan undangan. | 2 - 4 pemain (bisa diisi Bot) | `UnoRoomManager` ([roomManager.js](server/games/uno-klasik/roomManager.js)) + SSE |
| **Masuk Room** | Pemain bergabung ke room online teman menggunakan kode 6 karakter atau link undangan (`?room=KODE&game=uno-klasik`). | 2 - 4 pemain | `UnoOnlineClient` ([onlineClient.js](public/games/uno-klasik/onlineClient.js)) |

Catatan kompatibilitas tautan undangan: sistem memeriksa `gameId` pada server sebelum mengizinkan pemain masuk, sehingga kode room milik game lain (misalnya Meja Memori) tidak dapat nyasar masuk ke room UNO Klasik.

---

## 2. Pengaturan Pra-Permainan & Lobi Online

Sebelum pertandingan dimulai, seluruh aturan meja dapat dikonfigurasi pada panel pengaturan di halaman Setup (Solo & Buat Room) maupun langsung di **Ruang Tunggu Online (`#view-uno-lobby`)**.

### 2.1 Daftar Pengaturan Aturan Meja

1. **Total Kursi Meja / Kapasitas Room (`maxPlayers`)**
   - Pilihan: **2**, **3**, atau **4** pemain/kursi (bawaan: `4`).
   - Di Lobi Online, Host dapat mengubah kapasitas kursi secara langsung, namun tidak dapat menurunkannya di bawah jumlah pemain yang sudah terlanjur bergabung di lobi.

2. **Jumlah Kartu Awal per Pemain (`initialHandSize`)**
   - Preset cepat: **7** (*Standar*), **10** (*Seru*), **15** (*Panjang*), **20** (*Maraton*).
   - Slider & input kustom: **`5` hingga `20` kartu** per pemain.
   - **Penskalaan Dek Otomatis**: Jika total kartu yang dibagikan di awal melebihi `56` (`activeCount * initialHandSize > 56`) atau Mode Tumpuk Ekstrem aktif, mesin otomatis menggandakan dek menjadi **2 dek** agar tumpukan ambil tidak cepat habis.

3. **Akhir Ronde (`finishMode`)**
   - **`1 Pemenang`** (`first_win`, bawaan): Ronde langsung berakhir begitu ada **1 pemain pertama** yang menghabiskan seluruh kartunya.
   - **`Sisa 1 Kalah`** (`last_loser`): Ketika seorang pemain habis kartunya, ia mendapat peringkat podium (`Juara 1`, `Juara 2`, dst.) dan menonton dari pinggir meja sementara permainan **terus berlanjut** hingga hanya tersisa **1 pemain terakhir yang kalah** (`loserId`).
   - **Batasan Penting**: Mode `Sisa 1 Kalah` membutuhkan **minimal 3 kursi/pemain**. Pada meja atau room berkapasitas 2 orang, tombol `Sisa 1 Kalah` otomatis dinonaktifkan (`disabled`) dan dikembalikan ke `1 Pemenang`.

4. **Mode Skor (`gameMode`)**
   - **`Quick Match`** (`quick`, bawaan): Pertandingan selesai dalam **1 ronde cepat**. Untuk menjaga progres rivalitas di room yang sama, sistem mencatat akumulasi **jumlah kemenangan di room (`wins`)** per pemain dan menampilkannya dalam bentuk lencana bintang (`★ Nx`) di papan peringkat hasil, lobi online, serta kartu profil pemain.
   - **`500 Poin`** (`points500`): Permainan berlangsung multi-ronde. Setiap akhir ronde, pemenang mendapatkan poin dari **seluruh sisa kartu milik lawan yang belum selesai**. Pertandingan berakhir (`GAME_OVER`) ketika ada pemain mencapai total **>= 500 poin** (`UNO_POINT_TARGET = 500`).

5. **Timer Per Giliran (`turnSeconds`)**
   - Preset: **10d** (*Kilat*), **20d** (*Standar*, bawaan), **30d** (*Santai*), **60d** (*Lama*), atau **Bebas** (`0` / tanpa batas waktu).
   - Validasi normalisasi menerima nilai `0` (mati) atau rentang `10` hingga `60` detik.

6. **Aturan Wild +4 (`wildDraw4Rule`)**
   - **`Challenge` (Boleh Bluff)** (bawaan): Kartu `Wild +4` boleh dimainkan kapan saja, termasuk saat pemain sebenarnya masih memiliki kartu dengan warna aktif meja (menggertak/*bluff*). Korban berhak menerima penalti atau menantang keabsahan langkah tersebut.
   - **`Strict` (Terkunci)**: Kartu `Wild +4` otomatis **terkunci/tidak boleh dimainkan** selama pemain masih memiliki minimal 1 kartu dengan warna yang sama dengan `activeColor` meja (kecuali ketika dipakai untuk membalas/menumpuk serangan pada Mode Tumpuk Ekstrem).

7. **Mode Tumpuk Ekstrem (`allowStacking`)**
   - Sakelar Nyala/Mati (bawaan antarmuka klien: **Nyala**; default API mentah server jika tidak dikirim: **Mati**).
   - **Saat Mati**: Menggunakan 1 dek standar **108 kartu** tanpa penumpukan penalti (`+2` / `+4` langsung menghukum korban).
   - **Saat Nyala**: Menggunakan **2 dek + 11 kartu Mega Plus (`+6`, `+8`, `+10`, `+25`) = 227 kartu**, serta mengaktifkan aturan **tumpuk penalti berantai** hingga batas maksimum **`+100` kartu** dalam satu rantai serangan.

8. **Isi Kursi Kosong dengan Bot (`fillWithBots`, khusus Online)**
   - Jika aktif, Host dapat langsung memulai permainan meski kursi room belum terisi penuh oleh pemain manusia; seluruh kursi kosong otomatis diisi oleh `Bot UNO 1..N` saat tombol **Mulai UNO** ditekan.
   - Riwayat kemenangan (`wins`) Bot di room Quick Match ikut tersimpan dan dipertahankan antar-pertandingan di room yang sama.

### 2.2 Mekanisme Ruang Tunggu Online (`#view-uno-lobby`)

- **Identitas & Undangan**: Menampilkan kode room 6 karakter, tombol **Salin Kode**, tombol **Salin Link** (membuat URL siap klik `?room=KODE&game=uno-klasik`), indikator jumlah pemain (`X / Y Pemain`), dan ringkasan aturan meja aktif.
- **Sistem Siap Bermain (*Ready Check*)**:
  - Host otomatis berstatus **Host · Siap**.
  - Seluruh pemain tamu wajib menekan tombol **Siap Bermain** hingga statusnya menjadi **Siap** sebelum tombol **Mulai UNO** milik Host dapat ditekan.
  - Syarat tombol **Mulai UNO** aktif: Host + seluruh tamu berstatus siap + minimal 2 pemain aktif (atau `Bot: Aktif`), serta jika mode `Sisa 1 Kalah` dipilih maka jumlah total kursi terisi (manusia + Bot) minimal 3.
- **Hak Eksklusif Host & Kick**:
  - Hanya Host yang dapat mengubah seluruh pengaturan aturan di lobi (tamu melihat kontrol dalam kondisi terkunci yang otomatis ter-update real-time via SSE).
  - Host dapat mengeluarkan pemain lain di lobi menggunakan tombol **Kick**. Pemain yang di-kick langsung menerima notifikasi `kicked`, koneksi SSE-nya diputus, dan `playerToken`-nya dicabut.
- **Chat Room Lobi**:
  - Tersedia melalui tombol gelembung chat mengambang (`#room-chat-fab`) dengan lencana angka pesan belum terbaca, toast pratinjau pesan baru, **6 chip pesan cepat** (`Siap!`, `Gas!`, `Wkwk 😂`, `Bentar ya`, `Hoki!`, `GG 👏`), serta input pesan hingga 200 karakter.

---

## 3. Komposisi Dek, Simbol Kartu, & Nilai Poin

### 3.1 Dek Standar (108 Kartu)

Setiap warna (**Merah**, **Kuning**, **Hijau**, **Biru**) memiliki **25 kartu**:
- **Kartu Angka**: `0` (1 lembar), `1` sampai `9` (masing-masing 2 lembar) = 19 kartu/warna (total 76 kartu).
- **Kartu Aksi Berwarna**: `Skip` (2 lembar), `Reverse` (2 lembar), `+2` / `Draw Two` (2 lembar) = 6 kartu/warna (total 24 kartu).
- **Kartu Wild (Hitam/Liar)**: `Wild Ganti Warna` (4 lembar) dan `Wild +4` (4 lembar) = 8 kartu.

Untuk aksesibilitas visual (ramah buta warna), setiap warna pada kartu dan pemilih warna Wild dilengkapi **simbol bentuk unik**:
- **Merah**: Berlian (*Diamond*)
- **Kuning**: Lingkaran (*Circle*)
- **Hijau**: Segitiga (*Triangle*)
- **Biru**: Kotak Tumpul (*Rounded Square*)

### 3.2 Dek Mode Tumpuk Ekstrem (227 Kartu)

- **2x Dek Standar**: `2 x 108 = 216 kartu`.
- **Kartu Mega Plus Eksklusif** (11 kartu):
  - `Wild +6` (4 lembar)
  - `Wild +8` (3 lembar)
  - `Wild +10` (2 lembar)
  - `Wild +25` (2 lembar)

### 3.3 Nilai Poin per Kartu (Mode 500 Poin)

| Jenis Kartu | Poin |
| :--- | :--- |
| Kartu Angka `0` - `9` | Sesuai angka nominal (`0` - `9` poin) |
| Kartu Aksi Berwarna (`Skip`, `Reverse`, `+2`) | `20` poin |
| Kartu Wild (`Wild`, `+4`, `+6`, `+8`, `+10`, `+25`) | `50` poin |

---

## 4. Mekanisme In-Game: Pembukaan Ronde (`startUnoRound`)

1. **Rotasi Dealer & Pembagian Kartu**:
   - Di Ronde 1, `dealerIndex` diset ke kursi terakhir sehingga `P1` (kursi indeks 0) menjadi pemain pertama yang jalan (kecuali diubah oleh kartu pembuka). Pada ronde lanjutan mode 500 Poin, posisi Dealer berputar ke pemain aktif berikutnya (`rotateDealer: true`).
   - Setiap pemain aktif dibagikan `initialHandSize` kartu satu per satu secara bergilir.
2. **Validasi Kartu Pembuka (*Opener*)**:
   - Kartu `Wild +4` dan seluruh kartu `Mega Plus` (`>= +4`) **dilarang menjadi kartu pembuka**. Jika terambil di puncak dek saat pembukaan, kartu dikembalikan ke dek dan dikocok ulang (hingga maksimal 25 percobaan).
3. **Efek Khusus Kartu Pembuka**:
   - **Kartu Angka**: Pemain pertama setelah Dealer langsung jalan.
   - **`Wild Ganti Warna`**: Pemain pertama langsung membuka modal pilihan warna awal, lalu tetap memegang gilirannya untuk bermain (`isOpenerWild`).
   - **`Skip`**: Pemain pertama dilewati; giliran langsung loncat ke pemain kedua setelah Dealer.
   - **`Reverse`**: Arah putaran meja berubah berlawanan jarum jam (`direction = -1`), dan **Dealer** menjadi pemain pertama yang jalan.
   - **`+2` (`draw2`)**:
     - Jika Mode Tumpuk **Mati**: Pemain pertama langsung mengambil 2 kartu penalti dan gilirannya dilewati.
     - Jika Mode Tumpuk **Nyala**: Meja masuk ke status `isStackingActive = true` dengan beban awal `+2`; pemain pertama berkesempatan menumpuk atau mengambil 2 kartu.

---

## 5. Mekanisme In-Game: Alur Giliran, Main Kartu, & Ambil Kartu

### 5.1 Aturan Kesesuaian Kartu (`isCardPlayable`)

Pada kondisi normal (`isStackingActive === false`), sebuah kartu di tangan sah dimainkan jika memenuhi salah satu syarat:
1. Warna kartu sama dengan **warna aktif meja** (`card.color === activeColor`).
2. Nilai atau simbol kartu sama dengan **kartu paling atas di tumpukan buangan** (`card.value === topCard.value`).
3. Kartu berwarna **Wild**:
   - `Wild`, `Wild +6`, `Wild +8`, `Wild +10`, `Wild +25` selalu sah dimainkan.
   - `Wild +4`: selalu sah pada aturan `Challenge`; hanya sah pada aturan `Strict` apabila tangan pemain tidak mengandung satu pun kartu berwarna `activeColor`.

Pada layar, hanya kartu yang sah dimainkan saat giliran Anda yang menyala terang (kartu lain diredupkan agar pemain langsung melihat opsi valid).

### 5.2 Mekanisme Ambil Kartu & Pilihan `Simpan (Lewat)`

Sistem membedakan kondisi ketika pemain tidak punya kartu yang bisa turun dengan ketika pemain memilih mengambil kartu secara sukarela:

1. **Auto-Draw (Tidak Ada Kartu yang Bisa Jalan)**:
   - Jika saat giliran Anda `playableCardIds` kosong (baik kondisi normal maupun saat gagal menumpuk serangan), UI secara otomatis menjalankan aksi ambil kartu setelah jeda singkat (`650 ms` untuk ambil 1 kartu, `750 ms` untuk ambil penalti tumpukan) agar ritme permainan tetap mulus.

2. **Ambil Kartu Sukarela saat Masih Punya Kartu Valid**:
   - Jika pemain sudah memiliki kartu yang bisa dimainkan tetapi memilih klik Dek / tombol **`Ambil 1 Kartu`**:
     - **Skenario A (Kartu Terambil Bisa Dimainkan)**: Game masuk ke status `WAITING_DRAWN_ACTION`. Hanya kartu hasil pengambilan (`drawnCardId`) yang berpendar biru/dapat dimainkan saat fase ini, dan tombol berubah menjadi **`Mainkan Kartu Diambil`** serta **`Simpan (Lewat)`**.
     - **Skenario B (Kartu Terambil TIDAK Bisa Dimainkan, namun Tangan Masih Punya Kartu Valid Awal)**: Game tetap berada pada status `PLAYING` dengan `hasDrawnThisTurn = true`. Pemain **tidak dapat mengambil kartu kedua kalinya** (`ALREADY_DRAWN`), namun **seluruh kartu awal di tangan yang valid tetap menyala dan tetap bisa diturunkan**. Di saat yang sama, tombol **`Ambil 1 Kartu`** otomatis berganti menjadi **`Simpan (Lewat)`** sehingga pemain bebas memilih: menurunkan kartu yang sudah ada atau menyimpan kartu dan melewati giliran.
     - **Skenario C (Kartu Terambil Tidak Bisa Dimainkan & Tangan Kosong dari Kartu Valid)**: Giliran otomatis berpindah ke pemain berikutnya (`draw_pass`).

3. **Daur Ulang Dek (`drawCardsFromPile`)**:
   - Setiap kali `drawPile` habis saat penarikan kartu/penalti, seluruh kartu di `discardPile` kecuali 1 kartu teratas otomatis diambil dan dikocok ulang menjadi `drawPile` baru. Jika `drawPile` dan `discardPile` benar-benar habis total (hanya tersisa 1 kartu di tengah), penarikan berhenti dengan aman tanpa error.

---

## 6. Mekanisme Kartu Aksi, Mode Tumpuk, & Tantangan Wild +4

### 6.1 `Skip` & `Reverse`

- **`Skip`**: Pemain aktif berikutnya dilewati 1 langkah; di kanvas muncul efek **Zoom-Shake** lambang Skip merah beserta panah penunjuk ke kursi korban.
- **`Reverse`**:
  - Pada meja berisi **>= 3 pemain aktif** (belum menyerah/belum habis kartu), `Reverse` membalik arah putaran (`direction *= -1`), mengubah arah putaran dua panah bercahaya di tengah meja, dan memutar logo **Reverse** 2-panah melingkar dengan animasi **Zoom-Shake** searah putaran baru.
  - Pada meja berisi **tepat 2 pemain aktif** (termasuk meja 3-4 orang yang tersisa 2 pemain aktif karena pemain lain sudah keluar/selesai), `Reverse` otomatis bekerja sebagai **`Skip`**.

### 6.2 `Wild` & Pemilihan Warna (`CHOOSING_COLOR`)

- Memainkan kartu berjenis `Wild` memicu **Modal Pilih Warna** (Merah, Kuning, Hijau, Biru; bisa diklik atau pakai tombol keyboard `1`, `2`, `3`, `4`).
- **Pengecualian Kartu Terakhir**: Jika pemain memainkan `Wild` / `Wild +4` / `Mega Plus` sebagai **kartu terakhir di tangan (`hand.length === 0`)**, kemenangan atau urutan finis diproses **sebelum** pemilihan warna sehingga permainan tidak memaksa pemain memilih warna setelah menang.

### 6.3 Mode Tumpuk Penalti (`allowStacking`)

- Ketika kartu `+2`, `+4`, `+6`, `+8`, `+10`, atau `+25` dimainkan saat Mode Tumpuk aktif, `isStackingActive` menyala dan nilai `pendingDrawCount` bertambah sesuai nominal kartu.
- **Aturan Hierarki Tumpuk (`canStackCard`)**: Pemain berikutnya hanya bisa menumpuk dengan kartu penalti yang nilainya **lebih besar atau sama (`cardAmt >= topAmt`)**:
  - Di atas `+2`: boleh ditumpuk `+2`, `+4`, `+6`, `+8`, `+10`, atau `+25`.
  - Di atas `+4`: boleh ditumpuk `+4`, `+6`, `+8`, `+10`, atau `+25` (`+2` ditolak).
  - Di atas `+6` / `+8` / `+10` / `+25`: hanya boleh ditumpuk kartu dengan nilai `>=` kartu teratas.
- **Batas Maksimal Penumpukan**: Jika `pendingDrawCount` mencapai batas **`+100` kartu** (`UNO_MAX_STACK_PENALTY = 100`), penumpukan berhenti dan korban wajib mengambil `+100` kartu tersebut.
- **Gagal Bertahan**: Korban yang mengklik Dek / tombol `Ambil +N Penalti` (atau habis waktu) menarik seluruh `pendingDrawCount` kartu, mereset tumpukan, dan gilirannya dilewati.

### 6.4 Tantangan `Wild +4` (`CHALLENGE_WD4`)

Berlaku ketika `wildDraw4Rule === 'challenge'`:
1. Saat pelaku memainkan `Wild +4`, mesin mencatat `wasIllegal` (bernilai `true` jika sebelum `+4` dilempar, tangan pelaku sebenarnya masih memiliki kartu berwarna sama dengan `activeColor` meja sebelumnya) dan `previousActiveColor`.
2. Korban menerima **Modal Serangan Wild +4** dengan opsi:
   - **`Terima (+4 / +N Kartu)`**: Mengambil seluruh kartu penalti dan kehilangan giliran.
   - **`Tantang Bluff!`**: Memeriksa bukti `wasIllegal`:
     - **Tantangan Berhasil** (*pelaku terbukti bluff*): Pelaku dihukum mengambil **4 kartu**, sedangkan korban bebas dari penalti dan **tetap memegang gilirannya**.
     - **Tantangan Gagal** (*Wild +4 ternyata sah*): Korban dihukum mengambil **6 kartu (`4 + 2`)** dan kehilangan gilirannya.
   - **`Balas Tumpuk (+4/+6/...)`** *(jika Mode Tumpuk aktif & korban punya kartu `>= +4`)*: Membatalkan tantangan dan melempar balik tumpukan ke pemain berikutnya setelah memilih warna baru.
3. **Aturan Tumpuk + Challenge**: Dalam Mode Tumpuk aktif, opsi `Tantang Bluff!` hanya terbuka **pada lemparan `Wild +4` pertama** (`challengeEligible === true`). Jika `Wild +4` tersebut hasil menumpuk di atas `+2` atau `+4` lain, korban hanya dapat Menerima atau Membalas Tumpuk.

### 6.5 Penalti Kartu Terakhir pada Mode 500 Poin

Jika pemain memenangkan ronde (`hand.length === 0`) dalam mode **500 Poin** dengan menjatuhkan kartu penalti (`+2`, `+4`, `+6`, `+8`, `+10`, `+25`), korban di kursi berikutnya dipaksa mengambil seluruh kartu penalti tersebut (termasuk akumulasi tumpukan jika ada) **sebelum** poin dari sisa kartu lawan dijumlahkan untuk pemenang.

---

## 7. Sistem Teriak "UNO!" & Tangkap Lupa UNO

1. **Kondisi Teriak `UNO!` (`callUno`)**:
   - **Pre-Call (Sebelum Turun ke 1 Kartu)**: Saat giliran pemain aktif (`PLAYING` atau `WAITING_DRAWN_ACTION`), tangan berisi **2 kartu**, dan minimal **1 kartu sah dimainkan**, tombol bola emas **`UNO!`** di sisi kanan bawah merasa hijau menyala aktif. Menekan tombol ini sebelum menurunkan kartu menandai `hasCalledUno = true`.
   - **Post-Call (Terlambat Belum Tertangkap)**: Jika pemain sudah terlanjur turun ke **1 kartu** tanpa pre-call (`unoVulnerablePlayerId === player.id`), pemain masih bisa menekan tombol `UNO!` untuk mengamankan diri **sebelum** ada lawan yang menekan tombol Tangkap.
   - **Di Luar Kondisi**: Menekan `UNO!` di luar kondisi sah diabaikan secara aman tanpa penalti palsu.
2. **Jendela Tangkap UNO (`catchUno`)**:
   - Apabila pemain turun menjadi 1 kartu tanpa pre-call (`!hasCalledUno`), `unoVulnerablePlayerId` menjadi terbuka dan seluruh lawan melihat tombol **`Tangkap UNO! (<Nama>)`**.
   - Lawan yang pertama kali menekan tombol tersebut memberi target hukuman **+2 kartu** (`uno_catch`) dan otomatis menutup jendela tangkap (anti *double-catch*).
   - Jendela tangkap otomatis tertutup begitu pemain lain melakukan aksi sukarela di gilirannya, atau jika jumlah kartu target kembali bertambah.
3. **Jeda Hukuman Tertunda (`pendingAutoPenalty = 2000 ms`)**:
   - Pada mode non-stacking, jika seorang pemain lupa memanggil UNO tepat saat menjatuhkan `+2` atau `+4`, eksekusi penalti korban ditahan selama **2 detik** (`2000 ms`) agar jendela tangkap tetap terbuka dan lawan (termasuk korban) punya kesempatan nyata untuk menangkap lupa UNO.
4. **Kecerdasan Bot terhadap UNO**:
   - Bot memiliki peluang **88%** (`rng() < 0.88`) untuk ingat memanggil UNO saat turun dari 2 ke 1 kartu (12% bisa lupa sehingga bisa ditangkap pemain!).
   - Jika pemain manusia lupa UNO, Bot menunggu jeda reaksi realistis (`2000 - 2650 ms` di Solo; ~`2000 - 2500 ms` di Online) sebelum menangkap.

---

## 8. Timer, AFK / Timeout, Menyerah, & Akhir Pertandingan

### 8.1 Indikator Cincin Cooldown di Profil

Ketika `turnSeconds > 0` dan giliran seorang pemain sedang berjalan:
- **Anda (`P1` di pojok kiri bawah)**: Kartu profil `#uno-viewer-profile` menampilkan **cincin progres melingkar** (SVG progress ring) yang menyusut seiring sisa waktu, berubah warna menjadi merah saat sisa `<= 5 detik`, disertai lencana angka detik (`20d`, `19d`, dst.).
- **Lawan (Kiri / Atas / Kanan meja)**: Cincin progres dan angka countdown digambar langsung mengelilingi lingkaran avatar di kartu profil masing-masing lawan di atas kanvas meja.

### 8.2 Resolusi Habis Waktu (`timeoutPlayerTurn`)

Jika waktu habis sebelum pemain bertindak:
- **`PLAYING` (Normal)**: Pemain **tidak** mengambil atau mengeluarkan kartu; giliran langsung di-skip.
- **`PLAYING` (`isStackingActive`)**: Seluruh beban `pendingDrawCount` diambil ke tangan dan giliran di-skip.
- **`WAITING_DRAWN_ACTION`**: Kartu hasil pengambilan disimpan ke tangan dan giliran di-skip.
- **`CHOOSING_COLOR`**: Warna yang paling banyak dimiliki di tangan pemain dipilih otomatis.
- **`CHALLENGE_WD4`**: Penalti dianggap diterima (`accept`) dan giliran di-skip.

### 8.3 Perlindungan Anti-AFK di Room Online

Di server online (`UnoRoomManager`), jika seorang pemain manusia mengalami **2 kali timeout berturut-turut** (`consecutiveTimeouts >= 2`), sistem menganggap pemain tersebut terputus/AFK dan mengeksekusi **`surrenderPlayer`** (`timeout_surrender`). Melakukan aksi apa pun di gilirannya langsung mereset penghitung `consecutiveTimeouts` kembali ke `0`.

### 8.4 Menyerah (`surrenderPlayer`) & Keluar Room

- Pemain yang menyerah atau keluar saat pertandingan berjalan seluruh kartu tangannya **dikembalikan ke `drawPile` dan dikocok ulang** agar jumlah kartu di dek tidak hilang.
- Jika yang keluar adalah Host room online, hak Host otomatis dialihkan ke pemain manusia aktif berikutnya (`_reassignHost`).
- Apabila pemain yang tersisa tinggal **1 orang**, pemain terakhir otomatis dinyatakan menang (`game_over_surrender`), termasuk pada mode `Quick Match` (menambah `wins + 1`).

### 8.5 Akhir Ronde (`ROUND_OVER`) & Akhir Game (`GAME_OVER`)

- Pada mode **500 Poin** jika belum ada pemain mencapai `>= 500` poin: status menjadi `ROUND_OVER`, menampilkan modal rincian nilai sisa kartu per pemain dan tombol **Main Lagi / Ronde Berikutnya** (memanggil `nextRound` dengan rotasi Dealer).
- Jika target `>= 500` poin tercapai atau pada **Quick Match**: status menjadi `GAME_OVER`. Di Mode Solo, tombol **Main Lagi** langsung memulai pertandingan baru (dan di Quick Match mempertahankan riwayat `★ Nx` selama belum kembali ke menu). Di Mode Online, tombol **Main Lagi / Kembali ke Lobi** milik Host mengembalikan seluruh peserta ke `#view-uno-lobby` dengan `wins` terjaga untuk tanding ulang.

---

## 9. Antarmuka Meja In-Game, Emote, Chat, Audio, & Kontrol

### 9.1 Tata Letak Meja (`#view-uno-play` & `tableCanvas.js`)

- **Topbar Meja**: Menampilkan judul mode, status giliran & jumlah kartu tiap pemain (`P1..P4`, termasuk label `JALAN`, `UNO!`, `DI-SKIP`), status koneksi SSE (`Langsung` / `Menyambung...` / `Terputus`), serta tombol `Menyerah`, `Main Ulang` (Solo), `Menu`, `Suara`, dan `Aturan`.
- **Meja Kanvas**: Latar belakang ilustrasi meja kayu & felt hijau ringan (`uno-table-bg.webp`, `1600x900`, `48,5 KB`), tumpukan **Dek** (menampilkan ketebalan ekstra saat 2 dek), tumpukan **Buangan** (hingga 3 kartu terakhir), serta **2 panah putaran bercahaya** yang warnanya dinamis mengikuti warna aktif meja (`activeColor`).
- **Animasi Meja**:
  - Animasi pembagian kartu di awal ronde (*dealing flight*).
  - Kartu melayang dari kursi pemain ke Buangan atau dari Dek ke kursi pemain saat menarik kartu/penalti.
  - Efek dramatis **Zoom-Shake** di tengah meja untuk `UNO!`, `SKIP!` (dengan panah mengarah ke korban), dan logo **Reverse** 2-panah melingkar yang ikut berputar searah putaran baru.
- **Navigasi Kartu Tangan Padat**:
  - Kartu yang dapat dimainkan otomatis terangkat lebih tinggi di atas tumpukan ketika kartu tangan banyak/rapat.
  - Jika kartu melebihi lebar layar, muncul tombol panah gulir `<` dan `>` di kiri/kanan tangan pemain.
- **Tombol Bola `UNO!` & Aksi**:
  - Tombol bulat emas `UNO!` berada di sudut kanan bawah di dalam area felt hijau meja, tepat di bawah tombol kontekstual (`Ambil 1 Kartu` / `Mainkan Kartu Diambil` / `Simpan (Lewat)` / `Tangkap UNO!`).

### 9.2 Sistem Emote Chibi & Chat In-Game

- **9 Stiker Emote Chibi** (tombol senyum di pojok kiri bawah, di samping profil `P1`):
  1. `mock` ("Wleee!")
  2. `laugh` ("Hahaha!")
  3. `smug` ("Santai~")
  4. `sweat` ("Gawat!")
  5. `angry` ("Awas Ya!")
  6. `clap` ("GG!")
  7. `cry` ("Hiks!")
  8. `gloom` ("Pasrah...")
  9. `star` ("Mantap!")
- **Cooldown & Respons**: Anti-spam cooldown **1,2 detik** per pemain di klien maupun server. Di mode Solo, Bot sesekali merespons emote pemain (~55% peluang setelah `850 ms`) dan otomatis mengeluarkan emote ejekan (`mock`, `laugh`, `smug`) saat berhasil menyerang pemain dengan Skip / kartu Plus / Tangkap UNO.
- **Chat Inline (Mode Online)**: Di sebelah tombol emote muncul bilah ketik langsung (`#uno-inline-chat-form`, maks 220 karakter) dan tombol buka laci riwayat pesan (`#uno-inline-chat-log-btn`) lengkap dengan notifikasi toast di atas meja saat pesan masuk.

### 9.3 Audio & Efek Suara (`sound.js`)

- **Musik Latar (BGM)**: 3 trek lo-fi instrumental meja (`Afternoon_at_the_Oak_Desk.mp3`, `Coffee_and_Hardcover.mp3`, `Midnight_Desk_Lamp.mp3`) dengan *fallback* synthesizer WebAudio otomatis jika berkas gagal dimuat.
- **Voiceover & Stinger UNO**: Suara rekaman khusus untuk `uno`, `skip`, `reverse`, `wild`, `caught`, dan `plus2` hingga `plus25` (otomatis mengecilkan volume BGM sementara saat suara pengumuman berbunyi) plus efek suara gesekan kartu dan emote.

### 9.4 Pintasan Keyboard (Aksesibilitas Desktop)

| Tombol | Fungsi |
| :--- | :--- |
| `Panah Kiri` / `Panah Kanan` | Menggeser fokus pemilihan kartu di tangan |
| `Enter` atau `Spasi` | Memainkan kartu tangan yang sedang terfokus |
| `D` | Mengambil 1 kartu (atau mengambil penalti tumpukan) dari Dek |
| `U` | Berteriak `UNO!` |
| `C` | Menangkap lawan yang lupa `UNO!` |
| `1` / `2` / `3` / `4` | Memilih Merah / Kuning / Hijau / Biru saat Modal Warna Wild terbuka |
| `Esc` | Menutup laci chat, modal aturan, atau modal hasil |

---

## 10. Keamanan, Sinkronisasi Real-Time, & API Online

1. **Kerahasiaan Kartu Tangan**: Fungsi `sanitizeViewerState(state, viewerId)` hanya mengirimkan isi kartu `hand` untuk pemain penerima saja; pemain lain hanya menerima `cardCount` (jumlah kartu), serta menyembunyikan flag `wasIllegal` selama status `CHALLENGE_WD4` belum selesai agar tidak bisa diintip lewat Inspector/Network.
2. **Otentikasi & SSE Sekali Pakai**:
   - Setiap aksi POST memakai header `X-Player-Token` yang diverifikasi dengan `crypto.timingSafeEqual`.
   - Koneksi live `GET /api/uno/rooms/:code/events` memakai tiket sekali pakai berdurasi 30 detik dari `POST /api/uno/rooms/:code/sse-ticket` dan menolak token panjang langsung di query URL.
3. **Anti Double-Click (`expectedVersion`)**: Aksi giliran (`play`, `choose-color`, `draw`, `resolve-drawn`, `challenge`, `next-round`, `rematch`) memeriksa `expectedVersion === stateVersion` dan menolak permintaan usang dengan HTTP `409 VERSION_CONFLICT`. Khusus `callUno` dan `catchUno` sengaja dikecualikan agar balapan teriak/tangkap UNO tetap responsif seketika.
4. **Pembatasan Laju (*Rate Limiter* Server)**:
   - Buat room (`POST /api/uno/rooms`): maks **15 permintaan / 60 detik** per IP.
   - Cek info / masuk room (`info` / `join`): maks **20 permintaan / 60 detik** per IP.
   - Aksi permainan in-game: maks **60 permintaan / 10 detik** per IP.
