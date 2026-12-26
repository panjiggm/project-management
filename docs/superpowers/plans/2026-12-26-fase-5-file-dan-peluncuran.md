# Fase 5: File dan Peluncuran — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Orang bisa menyimpan file di project dan task, melindungi akunnya dengan kode dari aplikasi authenticator, data yang dihapus benar-benar hilang setelah 7 hari, dan aplikasinya berjalan di `https://projects.assistlabs.co`.

**Architecture:** Isi file ada di bucket R2 privat, dan catatannya di tabel `file` di D1. Unggah dan unduh selalu lewat Worker, yang mengecek hak akses setiap kali. Setelah isinya tersimpan, file dicatat lewat `saveChange`, jadi muncul di browser lain seperti perubahan lain. 2FA memakai plugin bawaan Better Auth. Cron harian yang sudah ada ditambah penghapusan permanen. Produksi adalah Worker, D1, dan bucket tersendiri dari kode yang sama.

**Tech Stack:** Yang sudah terpasang, ditambah R2 dan satu paket kecil, `uqr` (MIT, tanpa dependensi), untuk menggambar QR code.

**Spec:** [2026-12-25-cloudflare-backend-design.md](../specs/2026-12-25-cloudflare-backend-design.md), terutama bagian 5 sampai 9 dan 12 sampai 15.

## Keputusan yang perlu dicek pemilik proyek

1. **Batas file: 50 MB per file dan 2 GB per workspace.** Angka 50 MB dari desain. Batas 2 GB adalah usulan, karena kuota gratis R2 10 GB dipakai bersama oleh staging, produksi, dan proyek lain di akun yang sama. File yang dihapus baru membebaskan ruang setelah 7 hari.
2. **Yang bisa dilihat langsung hanya gambar biasa dan PDF.** PDF terbuka di tab baru. File lain, termasuk SVG dan HTML, selalu diunduh, karena bisa berisi kode berbahaya.
3. **Gambar kecil tampil sebagai pratinjau di daftar, yang di atas 5 MB hanya ikon.** Gambarnya tidak diperkecil, karena itu butuh layanan berbayar lain.
4. **Tanda silang pada lampiran hanya melepasnya dari task.** File-nya tetap ada di tab Files. Menghapus file dilakukan dari menu file. Keduanya punya Undo.
5. **Kode 2FA diminta setiap kali login dengan password.** Tidak ada pilihan "percayai perangkat ini". Dengan "Remember me", login bertahan 30 hari, jadi kode jarang diminta. Login Google, jika nanti dinyalakan, tidak meminta kode ini karena keamanannya mengikuti akun Google.
6. **Kehilangan ponsel sekaligus semua kode cadangan berarti hanya pemilik proyek yang bisa membuka akunnya**, lewat perintah database yang ditulis di `docs/deploy.md`.
7. **Setelah 7 hari, yang dihapus tidak bisa dikembalikan dari app.** Ini berlaku untuk task, subtask, komentar, file, project, dan workspace. Yang diarsipkan tidak ikut terhapus. Alamat workspace yang sudah hilang bisa dipakai orang lain.
8. **Produksi mulai kosong.** Data staging tidak disalin. Pendaftaran tetap hanya untuk email di daftar izin dan yang diundang.
9. **Setelah produksi lulus uji, branch ini digabung ke `main`.** Staging lalu mengikuti `main`, dan produksi hanya diperbarui dengan menekan tombol di GitHub. Situs lama di Vercel, jika masih ada, perlu dimatikan pemilik proyek sebelum penggabungan.

## Yang diperlukan dari pemilik proyek

| Hal                                                                              | Kapan   |
| -------------------------------------------------------------------------------- | ------- |
| Izin membuat bucket staging, lalu izin push                                      | Task 10 |
| Menambah izin "Workers R2 Storage → Edit" ke token GitHub, **jika** deploy minta | Task 10 |
| Aplikasi authenticator di ponsel untuk uji terima                                | Task 10 |
| Izin membuat D1, bucket, dan Worker produksi                                     | Task 11 |
| Mengisi `.dev.vars.production` sendiri: secret baru dan daftar email             | Task 11 |
| Mengecek apakah situs Vercel masih hidup, dan mematikannya                       | Task 12 |

## Global Constraints

- JavaScript ES modules, UI tanpa framework, satu CLI `cf`, tanpa konfigurasi Wrangler. Teks UI bahasa Inggris.
- Hak akses hanya diputuskan Worker dengan aturan di `worker/access.js`. Mengunduh butuh `view`. Mengunggah, mengganti nama, menyalin, melepas, dan menghapus butuh `edit`. File yang tidak ada, dihapus, atau tidak boleh dilihat membalas 404 yang sama.
- Bucket tidak pernah publik. Kunci objeknya `<workspace_id>/<file_id>`, tanpa nama asli.
- Tipe file dari browser tidak dipercaya. Yang dikirim balik ditentukan server dari akhiran namanya: `png`, `jpg`, `jpeg`, `gif`, `webp`, dan `pdf` boleh `inline`, selain itu `application/octet-stream` dengan `attachment`. Semua balasan memakai `X-Content-Type-Options: nosniff`.
- `LIMITS.file = 50 * 1024 * 1024`, `LIMITS.fileName = 200`, `LIMITS.workspaceFiles = 2 * 1024 ** 3`, dalam byte dan karakter.
- Objek R2 dihapus **sebelum** barisnya. Baris `file` tidak ikut terhapus otomatis bersama project, task, atau workspace: database menolak penghapusan selama masih ada file, jadi tidak ada objek yang tertinggal tanpa catatan.
- Secret 2FA, kode, kode cadangan, dan nama file tidak pernah masuk log.
- Nama file di-escape saat ditampilkan.
- Migrasi hanya menambah, supaya kode lama tetap berjalan saat deploy.
- Setiap akun e2e baru didaftarkan di `SIGNUP_ALLOWLIST` di `.dev.vars.e2e`, hanya alamat `@e2e.test`, dengan slug yang belum dipakai tes lain.
- Pekerjaan di branch `feat/cloudflare-backend`. **Push ke branch ini langsung memperbarui staging**, jadi setiap push menunggu izin pemilik proyek. Membuat sesuatu di akun Cloudflare dan setiap langkah produksi juga menunggu izin tersendiri. Worker, database, bucket, dan DNS lain di akun itu tidak disentuh.
- Secret dan password diisi pemilik proyek sendiri, dan tidak pernah dicetak ke terminal atau chat.
- Task 1 sampai 9 masing-masing ditutup dengan `npm run lint`, `npm run format:check`, `npm test`, `npm run test:e2e`, dan `npm run build` yang semuanya lulus, lalu satu commit.

## Review Focus

1. **Akses dicabut saat file sedang diunggah.** File tidak muncul di mana pun, isinya dibuang, dan orangnya melihat alasannya. → Task 1 dan 3
2. **Koneksi putus di tengah unggahan, lalu dicoba lagi.** Hasilnya tepat satu file, bukan dua dan bukan yang terpotong. → Task 1 dan 3
3. **File berbahaya yang diberi nama seperti gambar.** Isinya tidak pernah dijalankan sebagai halaman di alamat app. → Task 1
4. **Task dengan lampiran dipindah ke project lain.** Lampirannya ikut, dan orang yang hanya bisa membuka project lama tidak bisa lagi mengunduhnya. → Task 2
5. **Pembersihan gagal di tengah jalan**, misalnya R2 tidak menjawab. Tidak ada baris yang hilang duluan, dan malam berikutnya diselesaikan. → Task 8

## Struktur file

| File                                                          | Tanggung jawab                                                          |
| ------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `shared/files.js` (baru)                                      | Tipe yang boleh dilihat langsung, nama salinan, dan pembersihan nama    |
| `worker/files.js` (baru)                                      | Satu-satunya tempat yang menyentuh R2: simpan, baca, salin, hapus       |
| `worker/routes/files.js` (baru)                               | Endpoint unggah, unduh, dan salin                                       |
| `worker/commands/files.js` (baru)                             | `file.rename`, `file.setTask`, `file.delete`, `file.restore`            |
| `worker/purge.js` (baru)                                      | Penghapusan permanen. `cleanup.js` tetap untuk catatan yang kedaluwarsa |
| `worker/auth.js`, `worker/db/auth-schema.ts`                  | Plugin 2FA dan tabelnya                                                 |
| `worker/db/schema.js`, `migrations/0008_*`, `0009_*`          | Tabel `file`, lalu tabel 2FA                                            |
| `src/sync/uploads.js` (baru)                                  | Antrean unggahan dengan progress asli. Tidak tahu apa-apa soal tampilan |
| `src/actions/files.js` (baru)                                 | Aksi file yang sekarang simulasi di `actions.js`                        |
| `src/actions/two-factor.js`, `src/pages/two-factor.js` (baru) | Pengaturan 2FA dan layar kode saat login                                |
| `scripts/smoke.mjs`                                           | Nama baru `smoke-staging.mjs`, karena dipakai juga untuk produksi       |
| `.github/workflows/production.yml` (baru)                     | Deploy produksi yang dijalankan manual                                  |

---

# Bagian A: File

### Task 1: Menyimpan dan mengambil file

**Files:** Create `shared/files.js`, `worker/files.js`, `worker/routes/files.js`, `migrations/0008_*.sql`. Modify `cloudflare.config.ts`, `worker/db/schema.js`, `worker/{index,http}.js`, `shared/limits.js`. Test `test/worker/files.test.js`, `test/worker/schema.test.js`.

**Tabel `file`:** `id`, `workspace_id`, `project_id`, `task_id` (boleh kosong), `name`, `size_bytes`, `uploaded_by`, `status` (`pending`, `ready`), `created_at`, `deleted_at`. Indeks pada `workspace_id`, `project_id`, dan `task_id`. Tidak ada `on delete cascade` untuk workspace, project, dan task. Kolom `kind`, `mime`, dan `r2_key` dari desain tidak dibuat, karena ketiganya selalu bisa dihitung dari nama dan ID.

**Interfaces:**

- Binding `FILES: bindings.r2({ name })`: `projects-local` untuk lokal, e2e, dan tes, `assistlabs-projects-staging-files`, dan `assistlabs-projects-files`.
- `shared/files.js`: `previewType(name): string | null` (MIME yang boleh `inline`), `cleanName(name): string` (tanpa `/`, `\`, dan karakter kontrol, dipotong ke `LIMITS.fileName` dengan akhirannya tetap utuh), `copyName(name): string` (`plan.pdf` menjadi `plan copy.pdf`).
- `worker/files.js`: `objectKey(workspaceId, id)`, `storeFile(env, membership, { id, project, task, name, size }, body: ReadableStream): Promise<{ seq }>`, `removeObjects(env, rows: { workspaceId, id }[])` (paling banyak 1.000 kunci per panggilan).
- `PUT /api/w/:slug/files/:id/content?project=&task=&name=` dengan isi file sebagai body. Membalas `{ seq }`.
- `GET /api/w/:slug/files/:id/content`, dengan `?download` untuk memaksa unduhan. Header: `Content-Type`, `Content-Disposition` dengan `filename*` UTF-8, `Content-Length`, `ETag`, `Cache-Control: private, no-cache`, `nosniff`, dan `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`. Untuk PDF hanya `frame-ancestors 'none'`, supaya penampil PDF bawaan browser tetap bisa menggambarnya. `If-None-Match` yang cocok membalas 304, setelah hak aksesnya dicek.
- `sameOrigin` tetap mewajibkan `Origin` yang cocok untuk `PUT` ini, tetapi tidak mewajibkan JSON.

Urutan `storeFile`: cek hak `edit`, ukuran, dan sisa ruang; tulis baris `pending`; alirkan isi ke R2; lalu `saveChange` mengecek hak sekali lagi, menjadikannya `ready`, dan mencatat aktivitas `uploaded` dengan nama file. Jika langkah terakhir ditolak, objeknya dihapus. Isi tidak pernah dikumpulkan di memori. Sisa ruang dihitung dari **semua** baris `file` milik workspace, termasuk yang dihapus dan `pending`.

Pesan error: `Files can be up to 50 MB.` (413), `This workspace is out of space for files. Deleted files free up space after 7 days.` (400), dan `Send the size of the file.` (411) jika `Content-Length` tidak ada.

- [ ] **Step 1: Tulis tes gagal:**
  - `keeps a file and gives it back`: byte yang sama, nama berisi spasi dan huruf non-Latin tetap benar.
  - `asks for edit to add a file and view to read it`, untuk setiap peran dan jenis project, termasuk ID dari workspace lain dan task dari project lain.
  - `sends the same file twice without making two`: `PUT` kedua dengan ID yang sama membalas berhasil, dan hanya ada satu baris. ID yang dipakai orang lain membalas 409.
  - `finishes a file that broke off`: baris `pending` yang sudah ada diselesaikan oleh `PUT` berikutnya.
  - `keeps nothing when access ended during the upload`: 404, tidak ada baris `ready`, dan tidak ada objek.
  - `refuses a file that is too big, has no size, or does not fit`.
  - `never shows html or svg as a page`: `x.html` dan `x.svg` menjadi `attachment`; isi HTML bernama `x.png` dikirim sebagai `image/png` dengan `nosniff`.
  - `checks access again for a cached file`: `If-None-Match` membalas 304, dan 404 setelah akses dicabut.
  - `refuses an upload from another site`.
  - `does not let a project with files be deleted from the database` (skema).
- [ ] **Step 2: Jalankan** `npx vitest run --project worker test/worker/files.test.js`. Expected: FAIL.
- [ ] **Step 3: Implementasikan**, buat migrasi dengan `npm run db:generate`, jalankan semua pemeriksaan, commit `Store files in R2`.

### Task 2: File sebagai data workspace

**Files:** Create `worker/commands/files.js`. Modify `worker/read/{bootstrap,entities}.js`, `worker/commands/{index,tasks}.js`, `worker/files.js`, `worker/routes/files.js`, `src/sync/{data,changes}.js`. Test `test/worker/commands/files.test.js`, `test/worker/{bootstrap,changes}.test.js`, `test/worker/commands/{matrix,foreign-ids}.test.js`, `test/unit/changes.test.js`.

**Interfaces:**

- Bootstrap bertambah `files: { id, project, task, name, size: number, by, at }[]`, hanya yang `ready`, tidak dihapus, dan task-nya (jika ada) tidak dihapus. Jenis perubahan baru `file` berisi satu file seperti itu. `attachments` hilang dari task.
- Command: `file.rename { id, name }`, `file.setTask { id, task: id | null }` (task harus di project yang sama), `file.delete { id }`, `file.restore { id }`.
- `POST /api/w/:slug/files/:id/copy` dengan `{ id: newId }`. Bukan command, karena R2 tidak punya perintah salin dan isinya harus dibaca lalu ditulis lagi. Memakai jalur `storeFile`, jadi batas ruang juga berlaku.
- `task.move` memindahkan `project_id` semua file task itu, termasuk yang dihapus. Perubahannya dicatat dengan project **lama**, seperti task-nya, supaya Guest di project lama mendengar bahwa file itu hilang.
- `task.delete` dan `task.restore` mencatat perubahan untuk file-nya. Menduplikasi task atau project tidak menyalin file.

- [ ] **Step 1: Tulis tes gagal:** `renames, attaches, detaches, deletes and brings back a file`, `copies a file with its contents`, `moves files along with their task` (unduhan ditolak untuk orang yang hanya ada di project lama), `hides files of a deleted task until it is back`, `tells a guest nothing about files in other projects`, dan `does not attach to a task in another project`. Semua command masuk ke tabel di `matrix.test.js`. Unit: `drops the files of a deleted project`.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Send files along with the rest of the workspace`.

### Task 3: Mengunggah dari browser

**Files:** Create `src/sync/uploads.js`. Modify `src/main.js`, `src/sync/save.js`, `src/shell/tidy.js`. Test `test/unit/uploads.test.js`.

**Interfaces:** `createUploads({ send, onChange, onDone })` dengan `add(files: File[], { slug, project, task, after?: Promise<{ ok }> })`, `retry(id)`, `cancel(id)`, `clear()`, dan `list(): { id, name, size, project, task, sent: number, state: 'waiting' | 'sending' | 'failed', error?: string }[]`. `send` memakai `XMLHttpRequest`, karena `fetch` tidak melaporkan progress unggahan.

Aturannya:

- Paling banyak 3 unggahan berjalan bersamaan. ID file dibuat sekali, jadi "Retry" melanjutkan file yang sama.
- File di atas 50 MB langsung gagal di browser tanpa dikirim. Folder yang ikut terseret gagal dengan `We couldn't read this file.`
- `after` menunggu task baru tersimpan. Jika task-nya ditolak, file-nya gagal dengan alasan itu.
- Kegagalan jaringan dicoba lagi sendiri saat koneksi kembali. Penolakan server tidak.
- Setelah berhasil, `catchUp()` mengambil barisnya. Unggahan baru hilang dari daftar setelah file-nya tampil, supaya tidak berkedip.
- Menutup tab saat masih ada unggahan memunculkan peringatan yang sudah ada. Keluar akun membatalkan semuanya.
- Progress mengubah batangnya saja, tanpa menggambar ulang halaman.

- [ ] **Step 1: Tulis tes gagal:** `sends three at a time, in order`, `reports what was really sent`, `tries the same file again after a lost connection`, `does not repeat what the server refused`, `waits for a new task`, `stops when asked`, dan `forgets everything after signing out`.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Upload files from the browser`.

### Task 4: Tab Files, lampiran, dan pratinjau

**Files:** Create `src/actions/files.js`. Modify `src/core/{features,store}.js`, `src/actions/{actions,drag-drop,rights}.js`, `src/views/{files,board}.js`, `src/overlays/{drawer,modals,context-menu}.js`, `src/pages/project.js`, `src/shell/{routes,address,tidy}.js`, `src/ui/helpers.js`. Test `test/unit/{files,rights,xss}.test.js`, `test/e2e/files.spec.js`. Delete `test/unit/ready-parts.test.js` setelah tes papannya dipindah ke `store.test.js`.

**Interfaces:** `filesOf(taskId)` di `store.js` menggantikan `t.attachments`. `fileUrl(f, { download })` di `helpers.js`. Alamat `/<slug>/project/<KEY>/files?file=<id>` membuka tab Files dengan pratinjaunya, dan itulah yang disalin "Copy link". `partReady` dihapus karena tidak ada lagi bagian yang belum siap.

- Tab Files, bagian Attachments di task, lampiran di form task baru, dan seret-lepas memakai Task 3. Teks `up to 250 MB each` menjadi `up to 50 MB each`.
- Baris unggahan yang gagal menampilkan alasannya dengan tombol `Retry` dan `Dismiss`, dan yang berjalan dengan `Cancel`.
- Menu file: `Open` atau `Download`, `Rename`, `Copy link`, `Duplicate`, dan `Delete`. Orang dengan hak `view` dan `comment` hanya melihat `Open`, `Download`, dan `Copy link`, tanpa area seret-lepas.
- Pratinjau di grid memakai `<img loading="lazy">` untuk gambar sampai 5 MB. Jendela pratinjau menampilkan gambar penuh, `Open in new tab` untuk PDF, dan `Download` untuk semuanya. File yang hilang saat pratinjaunya terbuka menutup jendelanya.

- [ ] **Step 1: Tulis tes gagal** (unit): `sends a rename, a detach and a delete, each with a way back`, `offers only reading to someone who can't edit`, dan nama file berisi HTML di `xss.test.js` untuk grid, daftar, lampiran, unggahan, dan pratinjau.
- [ ] **Step 2: Tulis tes gagal** (e2e, dua browser):
  - `shares a file`: A mengunggah gambar ke task, B melihatnya tanpa muat ulang dan mengunduh byte yang sama.
  - `adds files to a new task`.
  - `tries again after a failed upload`: permintaan pertama diputus dengan `page.route`, lalu `Retry` menghasilkan tepat satu file.
  - `keeps an html file from running`: membuka alamatnya memicu unduhan, bukan halaman.
  - `opens a link to a file`, juga setelah login lebih dulu.
  - `does not load the same picture again on every redraw`: mengubah judul task tidak menambah permintaan gambar.
- [ ] **Step 3: Jalankan.** Expected: FAIL.
- [ ] **Step 4: Implementasikan**, hapus simulasi unggahan di `actions.js`, jalankan semua pemeriksaan, commit `Open files and attachments`.

---

# Bagian B: Login dua langkah

### Task 5: Server

**Files:** Create `migrations/0009_*.sql`. Modify `worker/auth.js`, `worker/db/auth-schema.ts` (hasil `db:generate`), `worker/routes/me.js`. Test `test/worker/two-factor.test.js`, `test/worker/helpers.js` (pembuat kode TOTP).

**Interfaces:** Plugin `twoFactor({ issuer: APP_NAME })` tanpa kode lewat email. `GET /api/me` bertambah `user.twoFactor: boolean`. Hook `before` yang ada menolak `trustDevice: true` dengan 400. Endpoint bawaan yang dipakai: `enable`, `verify-totp`, `verify-backup-code`, `generate-backup-codes`, dan `disable`, semuanya di `/api/auth/two-factor/`. Pembatasan percobaan dan penguncian 15 menit setelah 10 kode salah memakai bawaan plugin.

- [ ] **Step 1: Tulis tes gagal:**
  - `gives no session until the code is right`: setelah password benar, `/api/me` masih 401; setelah kode benar, 200. "Remember me" tetap berlaku.
  - `accepts each recovery code once`.
  - `locks after ten wrong codes`, juga jika percobaannya dibagi ke beberapa login.
  - `still asks for a code after a password reset`.
  - `needs the password to turn it on, off, or to get new recovery codes`.
  - `keeps secrets and codes encrypted`: secret dan kode cadangan tidak ada sebagai teks biasa di database, dan tidak muncul di log.
  - `is not on until the first code was right`: menutup layar di tengah pengaturan tidak mengunci akun.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Add two-factor sign-in to the server`.

### Task 6: Menyalakan dan mematikan 2FA

**Files:** Create `src/actions/two-factor.js`, `src/pages/two-factor.js`. Modify `package.json` (`uqr`), `src/core/features.js`, `src/pages/settings.js`, `src/actions/actions.js`, `src/sync/account.js`. Test `test/unit/two-factor.test.js`, `test/e2e/two-factor.spec.js`.

Alurnya di Settings → `Two-factor authentication`:

1. Password, lalu QR code dan kunci teks yang bisa disalin untuk orang yang membuka app di ponsel yang sama.
2. Kode 6 angka dari aplikasi. Baru setelah ini 2FA menyala.
3. Kode cadangan, dengan `Copy` dan `Download`, dan tombol `I saved these codes`. Kode ini tidak bisa ditampilkan lagi.

Saat menyala, halamannya menawarkan `Get new recovery codes` dan `Turn off`, keduanya meminta password. Orang tanpa password (login Google) mendapat penjelasan yang sudah dipakai di halaman Password. `uqr` dimuat hanya saat QR ditampilkan. Kunci dan kode hanya ada di memori halaman dan dibuang saat pindah halaman. QR palsu dan kode contoh dari prototipe dihapus.

- [ ] **Step 1: Tulis tes gagal:** unit `forgets the key and codes when leaving`, `keeps what was typed after a wrong code`; e2e `turns two-factor on and off`, dengan kode yang dihitung dari kunci teks, dan tab yang tetap tersambung (`live`) setelah 2FA menyala.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Open two-factor authentication in the settings`.

### Task 7: Kode saat login

**Files:** Modify `src/actions/{auth,two-factor}.js`, `src/pages/{auth,two-factor}.js`, `src/sync/account.js`. Test `test/unit/two-factor.test.js`, `test/e2e/two-factor.spec.js`.

Setelah `sign-in/email` membalas `twoFactorRedirect: true`, tampil layar `Enter your code` dengan pilihan `Use a recovery code` dan `Back to sign in`. Layarnya tidak punya alamat sendiri: memuat ulang kembali ke login. Kolom kode memakai `autocomplete="one-time-code"`, dan 6 angka langsung terkirim. Ini juga berlaku untuk jendela login saat sesi habis, dan alamat tujuan seperti undangan tetap diingat.

Pesan: `That code isn't right. Try the newest one in your app.`, `Too many wrong codes. Try again in 15 minutes.`, dan `This took too long. Sign in again.`

- [ ] **Step 1: Tulis tes gagal** (e2e): `asks for a code when signing in`, `signs in with a recovery code`, `continues to the invitation after the code`, dan `saves what was waiting after signing in again with a code` (sesi habis saat ada perubahan yang belum tersimpan).
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Ask for the code when signing in`.

---

# Bagian C: Pembersihan

### Task 8: Penghapusan permanen

**Files:** Create `worker/purge.js`. Modify `worker/index.js`. Test `test/worker/purge.test.js`.

**Interfaces:** `purge(env, now = Date.now()): Promise<{ files, comments, subtasks, tasks, projects, workspaces }>`, yaitu jumlah yang dihapus. Dijalankan cron yang sudah ada, dan yang masuk log hanya angkanya.

Batasnya 7 hari sejak `deleted_at`, dan 1 hari sejak `created_at` untuk file `pending`. Urutannya: file, komentar, subtask, task, project, lalu workspace. Sebelum task, project, atau workspace dihapus, objek R2 semua file di dalamnya dihapus, lalu baris file-nya. Aktivitas dan favorit yang menunjuk ke task atau project itu ikut dihapus, karena tidak punya relasi di database. Semuanya per 500 baris, supaya tidak ada query yang mendekati batas 30 detik. Workspace yang gagal tidak menghentikan yang lain, tetapi cron-nya tetap tercatat gagal.

- [ ] **Step 1: Tulis tes gagal:**
  - `keeps what was deleted less than a week ago`, tepat di kedua sisi batas, dan `keeps what is archived`.
  - `removes a project with everything in it`: tidak ada satu baris pun di tabel mana pun yang masih menyebut project itu, dan bucket-nya kosong. Project sebelahnya utuh.
  - `removes a workspace and frees its address`.
  - `removes files that never finished`.
  - `keeps the row when the object could not be removed`: `delete` di R2 gagal, barisnya tetap ada, dan pembersihan berikutnya menyelesaikannya.
  - `works through more than one round`: 1.200 task dan 1.200 file.
  - `never gives a number out again`: task baru setelah pembersihan mendapat nomor berikutnya.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Remove deleted things for good after a week`.

### Task 9: Sisa data akun

**Files:** Modify `worker/cleanup.js`, `worker/index.js`. Test `test/worker/cleanup.test.js`.

**Interfaces:** `pruneAccounts(env, now)` menghapus sesi dan `verification` yang kedaluwarsa, serta baris pembatas percobaan yang lebih tua dari 1 hari. Baris itu berisi alamat IP, jadi tidak perlu disimpan lebih lama.

- [ ] **Step 1: Tulis tes gagal:** `forgets expired sessions and old attempts, and keeps the rest`. Sesi yang masih berlaku tetap bisa dipakai setelahnya.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Clean up expired sessions`.

---

# Bagian D: Peluncuran

### Task 10: Dokumentasi, review, dan staging

- [ ] **Step 1: Perbarui `README.md`** (file, 2FA, penghapusan) dan `docs/deploy.md`: bucket, batas file, membuka akun yang kehilangan 2FA setelah identitasnya dipastikan, tugas harian, dan pemulihan. Bagian pemulihan menyebut bahwa D1 bisa dikembalikan sampai 30 hari ke belakang, tetapi R2 tidak, dan bahwa pemulihan menimpa seluruh database.
- [ ] **Step 2: Jalankan seluruh e2e tiga kali berturut-turut.** Expected: semua lulus, tanpa tes yang kadang gagal.
- [ ] **Step 3: Minta review** seluruh perubahan fase ini oleh pembaca baru, dengan Review Focus di atas dan perhatian khusus pada akses file, 2FA, dan `purge.js`. Perbaiki temuan yang penting.
- [ ] **Step 4: Minta izin pemilik proyek**, lalu buat bucket `assistlabs-projects-staging-files` dan push. Push memasang migrasi `0007` sampai `0009`. Expected: workflow hijau dan smoke test lulus. Jika deploy ditolak karena izin R2, pemilik proyek menambahkannya ke token, lalu workflow diulang. Migrasi yang sudah terpasang aman untuk kode lama.
- [ ] **Step 5: Uji terima di staging bersama pemilik proyek:**
  1. Unggah gambar dan PDF ke task. Orang kedua melihatnya tanpa muat ulang, bisa mengunduhnya, dan PDF-nya terbuka di tab baru
  2. Unggah file besar di koneksi HP, matikan koneksinya di tengah jalan, lalu nyalakan lagi
  3. Hapus file, lalu Undo. Pindahkan task berlampiran ke project lain
  4. Nyalakan 2FA dengan authenticator, keluar, lalu login dengan kode
  5. Login dengan satu kode cadangan, lalu matikan 2FA
- [ ] **Step 6: Buktikan pembersihan harian.** Hapus satu project uji dan satu file, lalu dengan izin pemilik proyek mundurkan `deleted_at` keduanya 8 hari di database staging. Cek setelah pukul 02.17 WIB. Expected: baris dan objeknya hilang, dan log hanya berisi angka.

### Task 11: Produksi

Setiap langkah dikerjakan setelah izin tersendiri, dari komputer pemilik proyek. `main` belum disentuh.

- [ ] **Step 1: Cek dulu, tanpa mengubah apa pun:** belum ada Worker `assistlabs-projects`, database, atau bucket dengan nama itu, dan `projects.assistlabs.co` tidak punya catatan DNS selain catatan email dari fase 0. Jika ada yang lain, berhenti dan tanyakan.
- [ ] **Step 2: Siapkan kode:** ganti nama `scripts/smoke-staging.mjs` menjadi `scripts/smoke.mjs`, tambah `db:migrate:production` dan `deploy:production` di `package.json`, dan ID database produksi di `cloudflare.config.ts` setelah dibuat.
- [ ] **Step 3: Buat** D1 `assistlabs-projects` di wilayah yang sama dengan staging dan bucket `assistlabs-projects-files`. Pastikan bucket-nya tidak punya alamat publik.
- [ ] **Step 4: Pemilik proyek mengisi `.dev.vars.production`** dengan `BETTER_AUTH_SECRET` baru (bukan milik staging) dan `SIGNUP_ALLOWLIST`. Pastikan file itu diabaikan git, tanpa membaca isinya.
- [ ] **Step 5: Migrasi, lalu deploy** dengan `--secrets-file .dev.vars.production`. Expected: `node scripts/smoke.mjs https://projects.assistlabs.co` lulus semua, staging tetap lulus, dan catatan DNS email tidak berubah.
- [ ] **Step 6: Uji terima di produksi:** daftar, verifikasi email, buat workspace, undang satu orang, buat task, unggah file, dan nyalakan 2FA.
- [ ] **Step 7: Latih pemulihan sekali di staging**, bukan di produksi: catat bookmark D1, ubah satu task, kembalikan database, dan pastikan app berjalan. Tulis perintah yang terbukti bekerja di `docs/deploy.md`, termasuk cara kembali ke versi kode sebelumnya.

### Task 12: Pindah ke `main`

- [ ] **Step 1: Pemilik proyek mengecek Vercel.** Jika situs lama masih terhubung ke repo ini, putuskan dulu, karena penggabungan akan membuatnya membangun kode yang tidak cocok untuk Vercel.
- [ ] **Step 2: Ubah alur deploy.** `staging.yml` berjalan dari `main`. `production.yml` hanya bisa dijalankan manual (`workflow_dispatch`) dari `main`, memakai environment `production`, dan menjalankan semua pemeriksaan, migrasi, deploy, lalu smoke test. Sebelum migrasi, ia mencatat bookmark D1 di log supaya database bisa dikembalikan ke titik itu. Hapus `vercel.json`.
- [ ] **Step 3: Buka pull request ke `main`** setelah pemilik proyek setuju. Penggabungannya dilakukan atau disetujui pemilik proyek.
- [ ] **Step 4: Setelah digabung**, pastikan staging ter-deploy dari `main`, lalu pemilik proyek menjalankan `production.yml` sekali. Expected: hijau, dan data yang dibuat di Task 11 masih ada.

---

## Tidak termasuk fase ini

- Login Google. Kodenya siap, tetapi butuh kredensial dari pemilik proyek. Langkahnya ada di `docs/deploy.md`, dan bisa dilakukan kapan saja.
- Memperkecil gambar, pemindaian virus, versi file, folder, file di komentar, dan melanjutkan unggahan dari titik terputus.
- Halaman "Trash" untuk mengembalikan yang dihapus setelah tombol Undo hilang.
- "Percayai perangkat ini", kode lewat email atau SMS, passkey, dan mewajibkan 2FA untuk seluruh workspace.
- Menghapus akun sendiri, memindahkan kepemilikan, dan mengganti alamat workspace.
- Batas total email untuk seluruh app. Kuota 3.000 email per bulan dipakai bersama oleh staging dan produksi, dan batas yang ada hanya per workspace dan per pengirim.
- Catatan kecil dari fase sebelumnya: perubahan yang selalu membuat server error menahan antrean sampai halaman dimuat ulang, halaman Tasks menggambar semua baris, batas deskripsi menghitung format, judul yang terlalu panjang dipotong tanpa pesan, duplikat project mempertahankan subtask yang tercentang, dan tab yang terbuka sejak sebelum deploy perlu dimuat ulang.
