# Aktivasi kembali Supabase

Runtime Node sudah memilih Supabase ketika `SAMBUNG_KATA_DATABASE_URL` tersedia.
Supabase menyimpan mutasi kamus; snapshot lokal mempercepat bootstrap dan indeks
memori melayani gameplay. SQLite masih digunakan untuk metadata lokal.
Turnamen/feedback memakai `MEJA_MAIN_DATABASE_URL`, atau URL kamus jika kosong.

## Konfigurasi Render

Isi `SAMBUNG_KATA_DATABASE_URL` dengan Session Pooler port 5432 dan password asli.
Password yang mengandung karakter khusus harus di-URL-encode. Jangan commit `.env`.
Render memakai environment dashboard, bukan `.env` lokal.

Pertahankan snapshot yang cocok dengan database target dan atur:

```dotenv
SAMBUNG_KATA_DISABLE_FULL_BOOTSTRAP=true
SAMBUNG_KATA_OPTIONAL_DB_DELTA=true
SAMBUNG_KATA_PAUSE_USAGE_WRITES=false
SAMBUNG_KATA_SEPARATE_USAGE=true
SAMBUNG_KATA_WRITE_OVERLAY=false
```

Snapshot dari database lain tidak boleh memakai cursor `lastSeq` lama: ekspor ulang
snapshot setelah restore agar delta tidak terlewat. Jangan menjalankan restore pada
database berisi data tanpa meninjau konflik; script restore existing menimpa baris
yang key-nya sama.

## Pemeriksaan

Setelah mengisi password lokal, jalankan `node scripts/check-supabase.mjs`.
Pemeriksaan memakai TLS terverifikasi dan transaksi READ ONLY; tidak membuat tabel
atau menyalin data. Hasil sukses memerlukan seluruh 11 tabel dan minimal satu kata.
Pemeriksaan ini belum membuktikan izin tulis atau seluruh kompatibilitas skema.

Saat deployment yang disetujui dilakukan, periksa log `Dictionary bootstrap`
menunjukkan mode snapshot-delta/snapshot-seq-delta dan `Durable app stores connected`.
Fallback `snapshot-only` berarti gameplay tersedia tetapi penulisan kamus belum pulih.
Pantau `/api/ready`, restart, RSS, dan egress sebelum menyatakan produksi pulih.
Tidak ada deployment atau migrasi data produksi dilakukan dalam pekerjaan ini.
