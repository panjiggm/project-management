# Deploy

Alamat staging: `https://projects-staging.assistlabs.co`. Alamat produksi: `https://projects.assistlabs.co`. Kecuali bagian "Produksi", semua di bawah ini tentang staging.

## Pertama kali di komputer baru

1. Jalankan `npx cf auth login`.
2. Buat `.dev.vars.staging` berisi `BETTER_AUTH_SECRET`, `SIGNUP_ALLOWLIST` (email dipisah koma), `GOOGLE_CLIENT_ID`, dan `GOOGLE_CLIENT_SECRET`. File ini tidak masuk git.

## Deploy otomatis

Setiap push ke `main` menjalankan `.github/workflows/staging.yml`: semua pemeriksaan, lalu migrasi, deploy, dan smoke test. Jika satu langkah gagal, langkah berikutnya tidak jalan.

Pasang dua secret ini **sebelum push pertama**, di GitHub → Settings → Secrets and variables → Actions:

- `CLOUDFLARE_ACCOUNT_ID`: ID akun Cloudflare.
- `CLOUDFLARE_API_TOKEN`: token khusus untuk ini, dibuat di Cloudflare → My Profile → API Tokens → Create Custom Token. Izinnya:
  - Account → Workers Scripts → Edit
  - Account → D1 → Edit
  - Account → Workers R2 Storage → Edit, hanya jika deploy ditolak karena bucket
  - Zone → Workers Routes → Edit, hanya untuk `assistlabs.co`

Token ini berlaku untuk semua Worker, database, dan bucket di akun, jadi jangan dipakai di tempat lain.

Secret aplikasinya sendiri (isi `.dev.vars.staging`) tidak perlu ada di GitHub, karena sudah terpasang di Worker.

## Deploy dari komputer sendiri

1. `npm run db:migrate:staging` jika ada migrasi baru. Migrasi selalu dijalankan sebelum deploy.
2. `npm run deploy:staging`. Secret yang sudah terpasang tidak berubah.
3. `node scripts/smoke.mjs https://projects-staging.assistlabs.co`. Semua baris harus `PASS`.

Versi pertama yang bisa disambungkan ke Claude butuh migrasi `0011_oauth_server.sql` terpasang **sebelum** kodenya. Alur GitHub sudah berurutan begitu. Tidak ada secret baru.

## Produksi

Push ke GitHub tidak menyentuh produksi. Database, bucket, dan secret-nya terpisah dari staging.

Untuk men-deploy: GitHub → Actions → Production → Run workflow, dari `main`. Alurnya (`.github/workflows/production.yml`) menjalankan semua pemeriksaan, mencatat titik pemulihan database, lalu migrasi, deploy, dan smoke test. Titik pemulihan itu ada di log langkah "Note the restore point". Cara memakainya ada di bagian "Memulihkan database". Alur ini memakai dua secret GitHub yang sama dengan staging.

Coba dulu perubahannya di staging. Mengubah secret aplikasi hanya bisa dari komputer sendiri, dengan `--secrets-file .dev.vars.production`.

Yang dilakukan saat produksi pertama kali dibuat, pada 28 Desember 2026:

1. Database `assistlabs-projects` dan bucket `assistlabs-projects-files` sudah dibuat di wilayah APAC, dan ID database-nya sudah tertulis di `cloudflare.config.ts` dan `package.json`. Bucket-nya tidak boleh dibuat publik.
2. Buat `.dev.vars.production` dengan empat nama yang sama seperti `.dev.vars.staging`. `BETTER_AUTH_SECRET` harus baru, bukan milik staging. Kredensial Google boleh sama. File ini tidak masuk git.
3. `npm run db:migrate:production`, lalu `npm run deploy:production -- --secrets-file .dev.vars.production`.
4. `node scripts/smoke.mjs https://projects.assistlabs.co`. Semua baris harus `PASS`.

Jika GitHub sedang bermasalah, produksi tetap bisa di-deploy dari komputer sendiri: `npm run db:bookmark:production`, `npm run db:migrate:production`, `npm run deploy:production`, lalu smoke test.

`deploy:production` memakai `--no-provision`. Tanpa itu, `cf deploy` membuat sendiri database atau bucket yang belum ada, dan salah ketik nama bisa membuat aplikasi jalan dengan database kosong.

## Migrasi database

Migrasi jalan sebelum kode baru terpasang, jadi untuk sesaat kode lama memakai database baru. Karena itu migrasi hanya boleh menambah tabel atau kolom. Menghapus atau mengganti nama kolom dilakukan di deploy berikutnya, setelah tidak ada kode yang memakainya.

Mengembalikan kode ke versi lama tidak mengembalikan isi database.

## File

Isi file ada di bucket R2 `assistlabs-projects-staging-files`, dan catatannya di tabel `file`. Bucket dibuat sekali, sebelum deploy pertama yang memakainya:

```bash
npx cf r2 buckets create --name assistlabs-projects-staging-files --location-hint apac
```

Bucket ini tidak boleh dibuat publik. Semua unduhan lewat Worker, yang mengecek hak akses setiap kali.

Batasnya 50 MB per file dan 2 GB per workspace, di `shared/limits.js`. Kuota gratis R2 10 GB dipakai bersama oleh semua bucket di akun. File yang dihapus tetap dihitung sampai benar-benar terhapus, 7 hari kemudian.

Jangan menghapus objek langsung di bucket. App tetap menampilkan file-nya, tetapi tidak bisa membukanya.

## Tugas harian

Setiap hari pukul 02.17 WIB, Worker menghapus:

- **Selamanya**, semua yang dihapus orang lebih dari 7 hari lalu: file, komentar, subtask, task, project, dan workspace, beserta isinya. Yang diarsipkan tidak ikut.
- Unggahan yang tidak selesai dalam 1 hari, misalnya karena browser ditutup. Yang dibatalkan langsung terhapus.
- Catatan perubahan (`change_log`) yang lebih tua dari 7 hari dan notifikasi yang lebih tua dari 90 hari.
- Catatan email undangan yang lebih tua dari 2 hari.
- Sesi dan link yang kedaluwarsa, serta catatan percobaan login yang lebih tua dari 1 hari.
- Token aplikasi tersambung yang kedaluwarsa, serta aplikasi yang mendaftar lebih dari 7 hari lalu dan tidak (lagi) diizinkan siapa pun.

Jadwalnya ada di `cloudflare.config.ts`, dan ikut terpasang saat deploy. Log-nya hanya berisi jumlah. Jika satu bagian gagal, bagian lain tetap jalan, run-nya tercatat gagal, dan sisanya dicoba lagi malam berikutnya.

## Membuka akun yang kehilangan 2FA

Untuk orang yang kehilangan ponsel **dan** semua kode cadangannya. Pastikan dulu bahwa orang itu memang pemilik akunnya, misalnya lewat telepon atau bertemu langsung. Email saja tidak cukup, karena orang yang menguasai emailnya bisa mengganti password dan hanya tertahan oleh 2FA.

Perintah di bawah memakai ID **staging**. Untuk produksi, ganti dulu ID-nya dengan `e65a99c6-2157-4ba8-911a-58986a839746`.

Ganti `EMAIL` dengan alamatnya dalam huruf kecil:

```bash
npx cf d1 query 208e2316-01be-49c7-8d25-a476571ca6cb --sql "delete from two_factor where user_id = (select id from user where email = 'EMAIL'); update user set two_factor_enabled = 0 where email = 'EMAIL'"
```

Setelah itu akunnya cukup dibuka dengan password. Minta orangnya langsung menyalakan 2FA lagi.

## Memutus koneksi Claude

Orang bisa memutusnya sendiri di Settings → Connected apps, dan mengganti atau me-reset password memutus semuanya. Lewat database:

Perintah di bawah memakai ID **staging**. Untuk produksi, ganti dulu ID-nya dengan `e65a99c6-2157-4ba8-911a-58986a839746`.

Ganti `EMAIL` dengan alamatnya dalam huruf kecil. Cek dulu alamatnya, karena alamat yang salah tidak menghapus apa pun dan tidak memberi pesan kesalahan:

```bash
npx cf d1 query 208e2316-01be-49c7-8d25-a476571ca6cb --sql "select email, (select count(*) from oauth_consent where user_id = user.id) as connections from user where email = 'EMAIL'"
```

Harus keluar satu baris. Kalau kosong, alamatnya salah. Lalu putuskan, dan jalankan cek itu sekali lagi: `connections` harus `0`.

```bash
npx cf d1 query 208e2316-01be-49c7-8d25-a476571ca6cb --sql "delete from oauth_access_token where user_id = (select id from user where email = 'EMAIL'); delete from oauth_refresh_token where user_id = (select id from user where email = 'EMAIL'); delete from verification where case when json_valid(value) then json_extract(value, '$.type') end = 'authorization_code' and case when json_valid(value) then json_extract(value, '$.userId') end = (select id from user where email = 'EMAIL'); delete from oauth_consent where user_id = (select id from user where email = 'EMAIL')"
```

Dalam keadaan darurat, putus **semua orang** sekaligus:

```bash
npx cf d1 query 208e2316-01be-49c7-8d25-a476571ca6cb --sql "delete from oauth_access_token; delete from oauth_refresh_token; delete from verification where case when json_valid(value) then json_extract(value, '$.type') end = 'authorization_code'; delete from oauth_consent"
```

Permintaan Claude berikutnya langsung ditolak. Ini tidak mencegah orang menyambungkan lagi: kalau akunnya diambil alih, orang itu juga harus me-reset password, yang sekaligus mengakhiri semua sesinya.

## Mengizinkan client lain

Yang boleh menyambung hanya Claude dan Grok Bot di web, dan aplikasi di komputer pengguna sendiri yang alamat kembalinya `http` ke `localhost`, `127.0.0.1`, atau `[::1]`. Yang lain ditolak saat mendaftar: client di situs web, dan aplikasi desktop dengan skema sendiri seperti `cursor://…`. Untuk mengizinkannya, tambahkan alamat kembalinya (redirect URI, dari dokumentasi client itu) ke `ON_THE_WEB` di `worker/oauth.js`, tambahkan tesnya di `test/worker/oauth.test.js`, lalu deploy.

**Hati-hati.** Siapa pun bisa mendaftar dengan alamat itu dan nama apa pun. Kalau alamatnya salah atau dikuasai orang lain, satu klik "Allow" memberi orang itu akses ke semua yang boleh dibuka dan diubah korbannya. Tulis alamat lengkap yang dicocokkan persis, seperti milik Claude. Jangan pakai pola, awalan, atau seluruh domain.

Menurut Anthropic, alamat Claude sendiri suatu saat bisa pindah ke `https://claude.com/api/mcp/auth_callback`. Tandanya: koneksi baru dari Claude di web ditolak saat mendaftar. Kalau itu terjadi, cukup tambahkan satu baris di `ON_THE_WEB`. Alamat itu sengaja belum diizinkan sekarang.

Grok Bot bisa mendaftarkan beberapa alamat sekaligus, dan satu alamat yang tidak dikenal membuat seluruh pendaftaran ditolak. Kalau Grok Bot tiba-tiba tidak bisa menyambung, bandingkan `ON_THE_WEB` dengan `redirect_uris` di <https://cursor.com/oauth/mcp-client.json>.

Menghapus alamat dari kode hanya menolak pendaftaran baru. Koneksi yang sudah ada tetap jalan, jadi hapus juga client-nya. Token dan izinnya ikut terhapus.

Perintah di bawah memakai ID **staging**. Untuk produksi, ganti dulu ID-nya dengan `e65a99c6-2157-4ba8-911a-58986a839746`.

Ganti `ALAMAT` dengan alamat lengkap, persis seperti yang tadi ditambahkan. Hanya yang sama persis yang cocok, jadi kalau salah ketik tidak ada yang terhapus. Hitungan client-nya bisa dicek dulu dengan mengganti `delete` menjadi `select count(*)`:

```bash
npx cf d1 query 208e2316-01be-49c7-8d25-a476571ca6cb --sql "delete from oauth_client where exists (select 1 from json_each(json_extract(redirect_uris, '$')) where value = 'ALAMAT')"
```

## Log

Log ada di dashboard Cloudflare → Workers & Pages → nama Worker → Logs. Yang terkait Claude:

- `Unhandled error MCP …`: satu tool gagal. Sesudahnya ada nama tool atau command-nya.
- `MCP request failed …`: permintaan ke `/api/mcp` dijawab dengan kesalahan server.
- `Unhandled error POST /api/mcp …`, atau yang berisi `/api/auth/oauth2/`: gagal saat mengecek koneksi atau saat menyambungkan.
- `Auth: connections not ended: …`: password orang itu sudah berganti, tetapi aplikasinya **masih tersambung**. Orangnya sudah diberi tahu, tetapi log ini tidak menyebut siapa. Tanyakan siapa yang mengganti atau me-reset password pada jam itu lalu putus koneksinya, atau putus semua orang.

Token yang salah, koneksi yang sudah diputus, dan batas 120 permintaan per menit tidak tercatat di log.

## Memulihkan database

D1 bisa dikembalikan ke menit mana pun dalam 30 hari terakhir. Ini **menimpa seluruh database**: semua yang dibuat siapa pun sesudah waktu itu hilang, di semua workspace. Jadi ini untuk kerusakan besar, bukan untuk mengembalikan satu task.

Perintah di bawah memakai ID staging. Untuk produksi, ganti dengan `e65a99c6-2157-4ba8-911a-58986a839746`. Minta semua orang berhenti memakai aplikasi dulu.

1. Catat keadaan sekarang, supaya pemulihannya bisa dibatalkan: `npx cf d1 time-travel get-bookmark 208e2316-01be-49c7-8d25-a476571ca6cb`
2. Pulihkan ke bookmark yang pernah dicatat, atau ke waktu tertentu dalam UTC:

   ```bash
   npx cf d1 time-travel restore 208e2316-01be-49c7-8d25-a476571ca6cb --bookmark BOOKMARK
   npx cf d1 time-travel restore 208e2316-01be-49c7-8d25-a476571ca6cb --timestamp 2027-01-31T10:00:00Z
   ```

   Hasilnya memuat `previous_bookmark`, yaitu keadaan tepat sebelum dipulihkan. Pakai itu untuk membatalkannya.

3. Jika sesudah waktu itu ada migrasi baru, jalankan `npm run db:migrate:staging` atau `npm run db:migrate:production`.
4. Jalankan smoke test, lalu minta semua orang memuat ulang halamannya.

Koneksi Claude yang diputus sesudah waktu itu **hidup lagi**. Kalau ada yang diputus karena alasan keamanan, putus lagi sesudah pemulihan.

Cara dengan `--bookmark` sudah dilatih di staging pada 28 Desember 2026: satu judul task diubah, lalu database kembali seperti semula dalam sekitar 4 detik. Cara dengan `--timestamp` belum dilatih.

Bucket R2 **tidak ikut kembali**. File yang sudah terhapus selamanya muncul lagi di daftar, tetapi tidak bisa dibuka. File yang diunggah sesudah waktu itu tidak punya catatan lagi, dan tetap memakai ruang di bucket.

## Kembali ke versi kode sebelumnya

Ini hanya mengganti kodenya. Isi database tetap, dan karena migrasi hanya menambah, kode lama masih bisa memakainya. Untuk produksi, ganti nama Worker-nya dengan `assistlabs-projects`.

1. Cari ID versi yang terakhir baik: `npx cf workers versions list --worker assistlabs-projects-staging`
2. Pasang versi itu:

   ```bash
   npx cf workers deployments create --worker assistlabs-projects-staging --strategy percentage --versions '[{"version_id":"ID_VERSI","percentage":100}]'
   ```

3. Jalankan smoke test.

Perintah ini baru dicek dengan `--dry-run`, belum pernah dijalankan sungguhan. Deploy berikutnya memasang kode terbaru lagi, jadi perbaiki dulu kodenya sebelum push.

## Email undangan

Email undangan dikirim lewat pengaturan yang sama dengan email verifikasi. Batasnya 50 email undangan sehari untuk tiap workspace dan untuk tiap pengirim, termasuk kirim ulang, 20 alamat sekali kirim, dan satu email per menit ke orang yang sama. Batas ini ada di `worker/invites.js`, `worker/commands/members.js` dan `shared/limits.js`.

Jika email gagal terkirim, undangannya tetap tersimpan dan bisa dikirim ulang dari halaman Members.

## Mengubah daftar email yang boleh daftar

Ubah `SIGNUP_ALLOWLIST` di `.dev.vars.staging`, lalu jalankan `npm run deploy:staging -- --secrets-file .dev.vars.staging`.

Orang yang diundang ke workspace tidak perlu ada di daftar ini. Undangan membuka pendaftaran untuk alamat itu saja, selama undangannya masih berlaku (7 hari). Siapa yang boleh mengundang diatur di workspace, jadi orang di daftar ini bisa membawa orang lain masuk.

Mengganti `BETTER_AUTH_SECRET` membuat semua orang harus login ulang. Claude juga berhenti bisa menyambung, karena kunci penanda tokennya tersimpan di database dan terenkripsi dengan secret itu. Sesudah deploy, hapus kunci lama (yang baru dibuat sendiri), lalu jalankan perintah "putus semua orang" di bagian "Memutus koneksi Claude".

Orang yang memakai 2FA **terkunci** setelah secret-nya diganti, karena kunci 2FA dan kode cadangannya juga terenkripsi dengan secret itu. Sesudah password, kode dari ponsel maupun kode cadangan dijawab dengan kesalahan server (500). Mereka baru bisa masuk lagi dengan Google, atau setelah 2FA-nya dihapus dengan perintah di bagian "Membuka akun yang kehilangan 2FA". Hapus hanya untuk orang yang memintanya dan sudah dipastikan identitasnya, seperti dijelaskan di sana.

Perintah di bawah memakai ID **staging**. Untuk produksi, ganti dulu ID-nya dengan `e65a99c6-2157-4ba8-911a-58986a839746`.

```bash
npx cf d1 query 208e2316-01be-49c7-8d25-a476571ca6cb --sql "delete from jwks"
```

## Login dengan Google

Tombol Google baru muncul setelah `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` terpasang di Worker. Keduanya wajib untuk staging dan produksi: tanpa itu deploy ditolak. Di komputer sendiri dan di tes, login Google mati.

1. Di Google Cloud Console, buat OAuth client jenis "Web application" dengan redirect URI `https://projects-staging.assistlabs.co/api/auth/callback/google`. Produksi bisa memakai client yang sama, dengan redirect URI `https://projects.assistlabs.co/api/auth/callback/google`.
2. Isi keduanya di `.dev.vars.staging`, lalu jalankan `npm run deploy:staging -- --secrets-file .dev.vars.staging`. Lakukan ini sebelum push, karena GitHub tidak punya nilainya.

Foto profil diambil dari Google setiap kali orangnya masuk dengan Google, lalu tampil di avatarnya. Namanya tidak ikut diambil untuk akun yang sudah ada. Aplikasi hanya menyimpan alamat fotonya, dan browser memuatnya langsung dari `lh3.googleusercontent.com`.

Status aplikasi di Google diatur di Google Auth Platform → Audience. Sebelum dipakai orang lain, ubah dari "Testing" ke "In production" lewat tombol "Publish app". Menurut [panduan Google](https://support.google.com/cloud/answer/15549945), aplikasi yang hanya meminta nama, email, dan profil tidak dibatasi daftar "Test users" selama "Testing". Aplikasi ini hanya meminta ketiganya. Nama dan logo aplikasi mungkin baru tampil di halaman Google setelah diverifikasi.

## Header keamanan

Aturannya ada di `public/_headers`. Jika aplikasi perlu memuat sesuatu dari domain baru, tambahkan domain itu di sana. Tes browser gagal jika ada yang terblokir.
