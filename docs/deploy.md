# Deploy ke staging

Alamat: `https://projects-staging.assistlabs.co`. Produksi belum dibuat.

## Pertama kali di komputer baru

1. Jalankan `npx cf auth login`.
2. Buat `.dev.vars.staging` berisi `BETTER_AUTH_SECRET` dan `SIGNUP_ALLOWLIST` (email dipisah koma). File ini tidak masuk git.

## Setiap deploy

1. `npm run db:migrate:staging` jika ada migrasi baru. Migrasi selalu dijalankan sebelum deploy.
2. `npm run deploy:staging`. Secret yang sudah terpasang tidak berubah.
3. `node scripts/smoke-staging.mjs https://projects-staging.assistlabs.co`. Semua baris harus `PASS`.

## Mengubah daftar email yang boleh daftar

Ubah `SIGNUP_ALLOWLIST` di `.dev.vars.staging`, lalu jalankan `npm run deploy:staging -- --secrets-file .dev.vars.staging`.

Mengganti `BETTER_AUTH_SECRET` membuat semua orang harus login ulang.
