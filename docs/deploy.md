# Deploy ke staging

Alamat: `https://projects-staging.assistlabs.co`. Produksi belum dibuat.

## Pertama kali di komputer baru

1. Jalankan `npx cf auth login`.
2. Buat `.dev.vars.staging` berisi `BETTER_AUTH_SECRET` dan `SIGNUP_ALLOWLIST` (email dipisah koma). File ini tidak masuk git.

## Deploy otomatis

Setiap push ke `feat/cloudflare-backend` menjalankan `.github/workflows/staging.yml`: semua pemeriksaan, lalu migrasi, deploy, dan smoke test. Jika satu langkah gagal, langkah berikutnya tidak jalan.

Pasang dua secret ini **sebelum push pertama**, di GitHub → Settings → Secrets and variables → Actions:

- `CLOUDFLARE_ACCOUNT_ID`: ID akun Cloudflare.
- `CLOUDFLARE_API_TOKEN`: token khusus untuk ini, dibuat di Cloudflare → My Profile → API Tokens → Create Custom Token. Izinnya:
  - Account → Workers Scripts → Edit
  - Account → D1 → Edit
  - Zone → Workers Routes → Edit, hanya untuk `assistlabs.co`

Izin ini sudah cukup untuk deploy staging. Token ini berlaku untuk semua Worker dan database di akun, jadi jangan dipakai di tempat lain.

`BETTER_AUTH_SECRET` dan `SIGNUP_ALLOWLIST` tidak perlu ada di GitHub, karena sudah terpasang di Worker.

## Deploy dari komputer sendiri

1. `npm run db:migrate:staging` jika ada migrasi baru. Migrasi selalu dijalankan sebelum deploy.
2. `npm run deploy:staging`. Secret yang sudah terpasang tidak berubah.
3. `node scripts/smoke-staging.mjs https://projects-staging.assistlabs.co`. Semua baris harus `PASS`.

## Migrasi database

Migrasi jalan sebelum kode baru terpasang, jadi untuk sesaat kode lama memakai database baru. Karena itu migrasi hanya boleh menambah tabel atau kolom. Menghapus atau mengganti nama kolom dilakukan di deploy berikutnya, setelah tidak ada kode yang memakainya.

Mengembalikan kode ke versi lama tidak mengembalikan isi database.

## Tugas harian

Setiap hari pukul 02.17 WIB, Worker menghapus baris `change_log` yang lebih tua dari 7 hari. Isinya hanya catatan apa yang berubah, bukan task atau project. Jadwalnya ada di `cloudflare.config.ts`, dan ikut terpasang saat deploy.

## Email undangan

Email undangan dikirim lewat pengaturan yang sama dengan email verifikasi. Batasnya 50 email undangan sehari untuk tiap workspace dan untuk tiap pengirim, termasuk kirim ulang, 20 alamat sekali kirim, dan satu email per menit ke orang yang sama. Batas ini ada di `worker/invites.js`, `worker/commands/members.js` dan `shared/limits.js`.

Jika email gagal terkirim, undangannya tetap tersimpan dan bisa dikirim ulang dari halaman Members.

## Mengubah daftar email yang boleh daftar

Ubah `SIGNUP_ALLOWLIST` di `.dev.vars.staging`, lalu jalankan `npm run deploy:staging -- --secrets-file .dev.vars.staging`.

Orang yang diundang ke workspace tidak perlu ada di daftar ini. Undangan membuka pendaftaran untuk alamat itu saja, selama undangannya masih berlaku (7 hari). Siapa yang boleh mengundang diatur di workspace, jadi orang di daftar ini bisa membawa orang lain masuk.

Mengganti `BETTER_AUTH_SECRET` membuat semua orang harus login ulang.

## Login dengan Google

Tombol Google baru muncul setelah kedua secret terpasang.

1. Di Google Cloud Console, buat OAuth client jenis "Web application" dengan redirect URI `https://projects-staging.assistlabs.co/api/auth/callback/google`.
2. Tambahkan `GOOGLE_CLIENT_ID: bindings.secret()` dan `GOOGLE_CLIENT_SECRET: bindings.secret()` ke `env` di `cloudflare.config.ts`. Jangan lakukan ini sebelum nilainya siap.
3. Isi keduanya di `.dev.vars.staging`, lalu jalankan `npm run deploy:staging -- --secrets-file .dev.vars.staging`.

## Header keamanan

Aturannya ada di `public/_headers`. Jika aplikasi perlu memuat sesuatu dari domain baru, tambahkan domain itu di sana. Tes browser gagal jika ada yang terblokir.
