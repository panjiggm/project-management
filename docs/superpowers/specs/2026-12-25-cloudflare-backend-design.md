# Desain: backend Cloudflare untuk Projects

- **Tanggal:** 25 Desember 2026
- **Status:** disetujui pemilik proyek pada 25 Desember 2026
- **Ukuran:** proyek besar, dikerjakan dalam 6 fase. Fase 0–4 hanya ke staging, produksi dibuka di fase 5

## 1. Tujuan

Projects sekarang adalah prototipe. Semua data ada di `localStorage` satu browser, dan login hanya simulasi. Tujuannya menjadikannya aplikasi sungguhan: data tersimpan di server, orang login dengan akun sendiri, satu tim bekerja di workspace yang sama, dan perubahan langsung terlihat oleh semua orang.

### Yang diminta pemilik proyek

- Data yang benar-benar tersimpan, termasuk autentikasi.
- UI reaktif saat data berubah: status, milestone, atau apa pun.
- Realtime antar pengguna, dirancang sejak awal.
- Berjalan di Cloudflare dengan D1, R2, dan Workers. Langganan yang ada: Workers dan R2.
- Biaya tambahan sekecil mungkin.

### Kriteria sukses

1. Data tetap ada setelah refresh, ganti browser, dan ganti perangkat.
2. Perubahan sendiri tampil seketika, tanpa menunggu server.
3. Perubahan orang lain tampil dalam sekitar 1 detik saat kedua browser terhubung.
4. Tidak ada data project privat yang dikirim ke orang yang tidak berhak.
5. Tampilan dan alur yang ada sekarang tetap sama, kecuali yang disebut di dokumen ini.

### Bukan tujuan rilis ini

- Pembayaran sungguhan. Halaman Plan, Payment, dan Invoices disembunyikan.
- Push notification, email per notifikasi, dan ringkasan harian. Pengaturannya disembunyikan.
- Link publik tanpa login, SSO perusahaan, dan aplikasi mobile.
- Mengetik bersama di satu deskripsi seperti Google Docs.
- Bekerja penuh saat offline.
- Keluar sendiri dari workspace. Hanya Owner atau Admin yang bisa mengeluarkan anggota.
- Memindahkan data `localStorage` lama. Isinya data demo, jadi diabaikan.
- Menulis ulang UI ke React atau TypeScript.

### Yang membuat proyek ini gagal walau "jalan"

- UI terasa lebih lambat daripada prototipe.
- Ketikan seseorang hilang karena perubahan orang lain masuk.
- Undo milik satu orang membatalkan pekerjaan orang lain.
- Hak akses hanya dicek di browser.

## 2. Keadaan sekarang

| Bagian         | Temuan                                                                                                   | Akibat untuk desain                                                                             |
| -------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Penyimpanan    | `src/core/store.js` menulis seluruh `S.data` sebagai satu JSON                                           | Perlu dipecah menjadi tabel                                                                     |
| Perubahan data | Aksi mengubah `S.data` langsung. Sebagian lewat `mutate()`, sebagian langsung memanggil `save()`         | Semua perubahan data bersama harus lewat satu jalur                                             |
| Undo           | `snapshot()`/`restore()` mengembalikan **seluruh** data                                                  | Berbahaya untuk multi-user, harus diganti                                                       |
| Hak akses      | `canSee()` hanya di browser                                                                              | Wajib dicek di server                                                                           |
| Project privat | Dialog Share mengubah `p.access`, tetapi `canSee()` membaca `p.private`                                  | Memilih "Only people invited" sekarang tidak menyembunyikan apa pun. Disatukan menjadi `access` |
| Milestone      | Hanya ditampilkan, belum ada UI untuk menambah atau mengubah                                             | UI-nya perlu dibuat                                                                             |
| Event kalender | Hanya data contoh, tidak ada UI pembuatnya                                                               | Tidak masuk rilis ini                                                                           |
| Deskripsi task | Disimpan sebagai `innerHTML` pada setiap ketikan                                                         | Perlu dibersihkan di server dan disimpan dengan jeda                                            |
| Output HTML    | Beberapa nilai tidak di-escape, misalnya nama tim di `src/pages/members.js` dan `src/overlays/modals.js` | Dengan banyak user ini menjadi celah XSS                                                        |
| Link salinan   | Menunjuk ke `domain contoh` yang tidak ditangani app                                                     | Perlu URL sungguhan                                                                             |
| File           | Hanya nama dan ukuran yang disimpan, dan lampiran dicatat dua kali                                       | Disatukan ke satu tabel, isinya ke R2                                                           |
| Deploy         | `vercel.json` untuk Vercel                                                                               | Diganti Workers                                                                                 |

## 3. Pendekatan yang dipertimbangkan

### Platform

| Opsi                          | Kelebihan                                         | Kekurangan                                       |
| ----------------------------- | ------------------------------------------------- | ------------------------------------------------ |
| **Cloudflare + D1 (dipilih)** | Satu vendor, sesuai langganan yang ada, SQL biasa | Realtime harus dibangun sendiri                  |
| Convex                        | Realtime bawaan                                   | Backend terikat Convex, vendor dan tagihan kedua |
| Workers + Postgres (Neon)     | Fitur SQL lebih lengkap                           | Vendor kedua, kelebihannya belum dibutuhkan      |

Pemilik proyek memilih Cloudflare + D1 setelah melihat perbandingan ini.

### Cara sinkronisasi (keputusan desain ini)

| Opsi                                      | Penilaian                                                                                                                              |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Simpan satu JSON per workspace            | Paling cepat dibuat, tetapi dua orang yang menyimpan bersamaan akan saling menimpa                                                     |
| REST per entitas                          | Umum, tetapi satu aksi seperti "selesaikan task berulang" menyentuh banyak entitas dan rawan tersimpan separuh                         |
| **Command + catatan perubahan (dipilih)** | Satu aksi pengguna menjadi satu command yang tersimpan utuh atau tidak sama sekali, dan hasilnya dipakai pengirim maupun pengguna lain |

## 4. Arsitektur

```
Browser (UI yang ada, S.data tetap di memori)
  │  POST /api/w/:ws/commands      kirim perubahan
  │  GET  /api/w/:ws/changes       ambil perubahan baru
  │  WS   /api/w/:ws/live          terima kabar "ada perubahan"
  ▼
Satu Worker
  ├─ Static Assets   hasil build Vite
  ├─ Hono            routing /api/*
  ├─ Better Auth     /api/auth/*
  ├─► D1             sumber kebenaran semua data
  ├─► R2             isi file
  ├─► Email Service  verifikasi, reset, undangan
  └─► Durable Object WorkspaceRoom, satu per workspace, hanya mengabari
```

**Prinsip utama**

- D1 adalah satu-satunya sumber kebenaran. Durable Object tidak menyimpan data bisnis.
- Semua pengecekan hak akses ada di Worker.
- Kabar realtime hanya berisi nomor urut perubahan, bukan datanya. Browser mengambil isinya lewat API yang mengecek hak akses, jadi aturan akses hanya ada di satu tempat.

**Teknologi**

- JavaScript ES modules, mengikuti repo. Tanpa framework UI baru.
- Hono untuk routing, Drizzle ORM untuk skema dan migrasi D1, Zod untuk validasi input.
- Better Auth dengan adapter Drizzle. Opsi `transaction` dibiarkan mati karena D1 tidak mendukung transaksi interaktif. Penulisan yang harus utuh memakai `db.batch()`, yang berjalan sebagai satu transaksi.
- Cloudflare Vite plugin dan CLI `cf` dengan `cloudflare.config.ts`.
- Vitest dengan runtime Workers untuk tes server.

**Struktur folder baru**

```
worker/
  index.js            entry: routing, aset, cron
  auth.js             konfigurasi Better Auth
  access.js           semua aturan hak akses
  commands/           satu modul per kelompok command
  read/               bootstrap dan changes
  files.js            upload dan download R2
  email/              template email
  room.js             Durable Object WorkspaceRoom
  db/schema.js        skema Drizzle
migrations/           SQL migrasi D1
src/sync/             antrean command, penerapan perubahan, koneksi live
shared/               konstanta dan validasi untuk browser dan server
```

## 5. Model data

Aturan umum:

- Setiap tabel bisnis punya `workspace_id`, dan setiap query menyaringnya.
- ID dibuat di browser dengan `crypto.randomUUID()`, supaya item baru bisa langsung tampil.
- Waktu disimpan sebagai epoch milidetik. Tanggal tanpa jam (`due`, `start`, milestone) disimpan sebagai teks `YYYY-MM-DD`.
- Task, subtask, project, komentar, dan file memakai `deleted_at` (hapus lunak) supaya Undo bisa bekerja.

### Akun

Tabel `user`, `session`, `account`, `verification`, dan `two_factor` dibuat oleh Better Auth.

| Tabel       | Kolom penting                                                                                                                     |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `user_pref` | `user_id`, `prefs` (JSON: tema, aksen, kepadatan, format tanggal, zona waktu, halaman awal, dan sejenisnya), `notif_prefs` (JSON) |

### Workspace

| Tabel       | Kolom penting                                                                                                                                                                                                   |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workspace` | `id`, `name`, `slug` (unik), `color`, `seq`, `perm_create`, `perm_guests`, `deleted_at`                                                                                                                         |
| `member`    | `id`, `workspace_id`, `user_id` (boleh kosong), `email`, `name`, `title`, `role`, `team_id`, `color`, `tz`, `status` (`invited`, `active`, `removed`), `invite_token_hash`, `invite_expires_at`, `last_seen_at` |
| `team`      | `id`, `workspace_id`, `name`, `icon`, `color`, `description`                                                                                                                                                    |

`member` sengaja menjadi tabel sendiri, bukan plugin organization dari Better Auth. Di app ini, orang yang baru diundang sudah tampil di daftar anggota dan bisa diberi task. Dengan satu tabel, ID anggota tetap sama sebelum dan sesudah undangan diterima, dan task-nya tidak perlu dipindah. Semua relasi seperti assignee dan penulis menunjuk ke `member.id`.

Anggota yang dikeluarkan menjadi `removed`, bukan dihapus, supaya nama di komentar dan aktivitas lama tetap tampil. Kombinasi `workspace_id` + `email` unik, jadi mengundang ulang orang yang sama menghidupkan baris lama.

### Project dan task

| Tabel            | Kolom penting                                                                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project`        | `id`, `workspace_id`, `key` (unik per workspace), `name`, `description`, `icon`, `color`, `status`, `team_id`, `lead_id`, `start`, `due`, `access` (`workspace`, `private`), `task_seq`, `archived_at`, `deleted_at`, `updated_at`                                                          |
| `project_member` | `project_id`, `member_id`, `perm` (`view`, `comment`, `edit`, `full`)                                                                                                                                                                                                                       |
| `milestone`      | `id`, `project_id`, `name`, `date`                                                                                                                                                                                                                                                          |
| `task`           | `id`, `workspace_id`, `project_id`, `key`, `title`, `description` (HTML bersih), `status`, `prev_status`, `priority`, `assignee_id`, `start`, `due`, `estimate`, `recur`, `position` (angka desimal), `created_by`, `created_at`, `updated_at`, `completed_at`, `archived_at`, `deleted_at` |
| `task_key_alias` | `workspace_id`, `key` (unik per workspace), `task_id`                                                                                                                                                                                                                                       |
| `task_label`     | `task_id`, `label`                                                                                                                                                                                                                                                                          |
| `task_dep`       | `task_id`, `depends_on_id`                                                                                                                                                                                                                                                                  |
| `subtask`        | `id`, `task_id`, `title`, `done`, `note`, `assignee_id`, `due`, `position`, `deleted_at`                                                                                                                                                                                                    |
| `comment`        | `id`, `task_id`, `author_id`, `body` (teks biasa), `created_at`, `deleted_at`                                                                                                                                                                                                               |
| `reaction`       | `comment_id`, `member_id`, `emoji`                                                                                                                                                                                                                                                          |
| `file`           | `id`, `workspace_id`, `project_id`, `task_id` (boleh kosong), `name`, `kind`, `size_bytes`, `mime`, `r2_key`, `uploaded_by`, `status` (`pending`, `ready`), `created_at`, `deleted_at`                                                                                                      |
| `saved_view`     | `id`, `project_id`, `name`, `type`, `filters` (JSON)                                                                                                                                                                                                                                        |

Saat task pindah project, nomor lamanya dicatat di `task_key_alias`, jadi link lama tetap membuka task itu. Jika task kembali ke project asal, nomor lamanya dipakai lagi. Nomor tidak pernah diberikan ke task lain.

Label tetap daftar tetap di `constants.js`, seperti sekarang.

### Data pribadi dan riwayat

| Tabel           | Kolom penting                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `favorite`      | `member_id`, `kind` (`task`, `project`), `target_id`                                                                      |
| `project_order` | `member_id`, `project_id`, `position`                                                                                     |
| `activity`      | `id`, `workspace_id`, `actor_id`, `verb`, `task_id`, `project_id`, `extra`, `created_at`                                  |
| `notification`  | `id`, `member_id`, `type`, `actor_id`, `task_id`, `text`, `snippet`, `read_at`, `created_at`                              |
| `change_log`    | `workspace_id`, `seq`, `command_id`, `ordinal`, `entity`, `entity_id`, `op`, `project_id`, `only_member_id`, `created_at` |

Favorit dan urutan project di sidebar menjadi milik tiap orang. Saved view dibagikan ke semua yang bisa membuka project.

Pengaturan tampilan per daftar (`S.views`), pencarian terakhir, dan sidebar yang dilipat tetap di `localStorage`, dengan kunci per user dan workspace. Itu preferensi perangkat, bukan data tim.

## 6. Sinkronisasi dan realtime

### Membuka app

1. `GET /api/me` mengembalikan user, preferensi, dan daftar workspace.
2. `GET /api/w/:ws/bootstrap` mengembalikan semua data yang boleh dilihat, dalam bentuk `S.data` yang sekarang, ditambah `seq` terakhir. Karena bentuknya sama, sebagian besar kode render tidak berubah.
3. Browser membuka WebSocket.

Saat memuat, skeleton yang sudah ada ditampilkan. Aktivitas dibatasi 200 baris terbaru dan notifikasi 100. Desain ini ditujukan untuk workspace sampai sekitar 5.000 task. Di atas itu, bootstrap perlu dipecah per project.

### Mengubah data

Setiap perubahan dikirim sebagai command:

```json
{ "id": "uuid-command", "type": "task.update", "payload": { "id": "…", "patch": { "status": "done" } } }
```

1. Browser menerapkan perubahan ke `S.data` dan merender saat itu juga.
2. Command masuk antrean dan dikirim satu per satu, berurutan.
3. Server memvalidasi, mengecek hak akses, lalu menulis data, aktivitas, notifikasi, dan `change_log` dalam satu `batch()`. Batch yang sama menaikkan `workspace.seq`.
4. Server membalas `{ seq, changes }`. Browser menerapkannya sebagai versi final, termasuk nilai yang hanya ditentukan server seperti nomor task.

`mutate(fn, label)` berubah menjadi `mutate(fn, command)`: `fn` tetap mengubah tampilan, `command` yang dikirim ke server.

**Dihitung oleh server saja:** nomor task (`WEB-201`), aktivitas, notifikasi, waktu, task lanjutan dari task berulang, dan task awal dari template. Sebelum dibalas, task baru menampilkan key project tanpa nomor.

**Command yang diperlukan**

| Kelompok         | Command                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| Task             | `create`, `update`, `move`, `bulkUpdate`, `duplicate`, `archive`, `unarchive`, `delete`, `restore` |
| Subtask          | `create`, `update`, `delete`, `restore`, `promote`                                                 |
| Komentar         | `create`, `delete`, `restore`, `react`                                                             |
| Project          | `create`, `update`, `duplicate`, `archive`, `unarchive`, `delete`, `restore`, `reorder`            |
| Milestone        | `create`, `update`, `delete`                                                                       |
| Akses project    | `addMember`, `setPerm`, `removeMember`, `setAccess`, `requestAccess`                               |
| File             | `rename`, `duplicate`, `delete`, `restore`                                                         |
| View dan favorit | `view.create`, `view.rename`, `view.delete`, `favorite.set`                                        |
| Notifikasi       | `setRead`, `markAllRead`                                                                           |
| Anggota          | `invite`, `resendInvite`, `setRole`, `updateProfile`, `remove`                                     |
| Tim              | `create`, `update`, `delete`                                                                       |
| Workspace        | `update`, `delete`                                                                                 |

Membuat workspace, menerima undangan, dan mengunggah file memakai endpoint sendiri karena belum punya workspace atau membawa isi file.

### Menerima perubahan orang lain

1. Setelah batch berhasil, Worker memberi tahu `WorkspaceRoom`.
2. Room mengirim `{ "seq": 1042 }` ke semua browser di workspace itu.
3. Browser yang tertinggal memanggil `GET /changes?since=1038`.
4. Server membaca `change_log`, membuang yang tidak boleh dilihat, dan mengirim keadaan terbaru tiap entitas.

`change_log` hanya mencatat entitas mana yang berubah. Isinya dibaca saat diminta, jadi hak akses selalu memakai aturan terbaru. Perubahan pribadi seperti notifikasi memakai `only_member_id`.

Jika akses seseorang ke project berubah, ia menerima perubahan `resync` dan memuat ulang bootstrap. Dengan begitu project yang baru dibuka muncul, dan yang ditutup hilang dari layarnya.

**Jaring pengaman:** jika kabar WebSocket hilang, browser tetap memanggil `/changes` saat tersambung lagi, saat tab kembali aktif, dan setiap 60 detik selama tab terlihat. `change_log` disimpan 7 hari. Browser yang tertinggal lebih lama memuat ulang bootstrap.

### Bentrokan

- Pemenangnya adalah tulisan terakhir, **per kolom**. Satu orang mengganti status dan orang lain mengganti tenggat task yang sama: keduanya tersimpan.
- Selama masih ada command yang belum dibalas, perubahan dari luar ditahan dan diterapkan setelah antrean kosong. Ini mencegah tampilan melompat ke nilai lama.
- Selama pengguna sedang menggeser kartu atau mengetik di judul, komentar, atau deskripsi, data tetap diperbarui tetapi render ditunda sampai selesai.
- Deskripsi yang sedang diedit tidak ditimpa. Saat disimpan, versi terakhir menang. Jika deskripsi berubah oleh orang lain selama diedit, tampilkan toast yang menyebutkan siapa.
- Deskripsi dan catatan subtask disimpan 1 detik setelah berhenti mengetik dan saat fokus berpindah.

### Kegagalan

| Kejadian                              | Perilaku                                                                                                         |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Jaringan putus atau server error      | Coba lagi dengan jeda bertambah, `id` command sama. Tampilkan indikator offline yang sudah ada                   |
| Command terkirim dua kali             | `command_id` yang sudah tercatat tidak dijalankan lagi, server membalas hasil yang sama                          |
| Ditolak (validasi atau hak akses)     | Command itu dibuang, bootstrap dimuat ulang, command lain di antrean diteruskan, dan toast menjelaskan alasannya |
| Sesi habis                            | Tampilkan login, antrean ditahan di memori, lalu dilanjutkan jika user yang sama masuk lagi                      |
| Menutup tab saat antrean belum kosong | Browser menampilkan peringatan                                                                                   |

### Undo

`snapshot()`/`restore()` dihapus. Undo mengirim command kebalikannya, misalnya `task.restore` setelah `task.delete`, jadi hanya aksi itu yang dibatalkan.

Undo setelah mengeluarkan anggota dan menghapus tim ditiadakan, karena efeknya menyebar ke banyak task dan project. Dialog konfirmasinya menjelaskan akibatnya.

Cron harian menghapus permanen data dan objek R2 yang `deleted_at`-nya lebih dari 7 hari.

### Durable Object `WorkspaceRoom`

- Satu objek per workspace, memakai WebSocket Hibernation API supaya koneksi diam tidak menambah durasi yang ditagih.
- Worker mengecek sesi, keanggotaan, dan header `Origin` sebelum meneruskan koneksi.
- Setiap koneksi diberi tag `member_id`. Saat anggota dikeluarkan, koneksinya ditutup. Saat sesi dicabut, koneksi user itu ditutup dan yang sesinya masih sah tersambung lagi sendiri.
- Room juga menentukan status "Online" di halaman Members. Saat koneksi terakhir seorang anggota tertutup, Worker mencatat `last_seen_at`.

## 7. Login dan akun

| Fitur                   | Perilaku                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Siapa yang boleh daftar | Hanya email yang diundang atau ada di daftar izin (keputusan pemilik). Diatur lewat konfigurasi, jadi bisa dibuka untuk umum nanti      |
| Daftar                  | Dengan nama, email, dan password minimal 10 karakter berisi angka atau simbol, sesuai aturan UI sekarang                                |
| Verifikasi email        | Wajib sebelum masuk. Link berlaku 24 jam                                                                                                |
| Login                   | Email dan password. "Remember me" 30 hari, tanpa itu sesi berakhir saat browser ditutup                                                 |
| Reset password          | Link lewat email, berlaku 1 jam, dan semua sesi lain dicabut                                                                            |
| Login sosial            | Google pada rilis pertama. Tombol Microsoft dan Apple hanya tampil jika kredensialnya diatur. Apple butuh akun Apple Developer berbayar |
| 2FA                     | Aplikasi authenticator (TOTP) dan kode cadangan. Layar input kode saat login perlu dibuat                                               |
| Sesi                    | Daftar perangkat, cabut satu, cabut semua                                                                                               |

- Sesi memakai cookie `HttpOnly`, `Secure`, `SameSite=Lax`, dan disimpan di D1.
- Pembatasan percobaan login memakai rate limit Better Auth yang disimpan di D1, dengan IP dari `CF-Connecting-IP`.
- Pesan login dan reset tidak membocorkan apakah sebuah email terdaftar.
- Setelah daftar dan verifikasi, pengguna login dengan password, lalu masuk onboarding yang sudah ada untuk membuat workspace. Pengguna yang datang dari undangan langsung masuk ke workspace itu.

### Undangan

1. Owner atau Admin mengundang lewat email. Baris `member` berstatus `invited` dibuat.
2. Email berisi link `/invite/<token>`, berlaku 7 hari. Hanya hash token yang disimpan.
3. Penerima login atau daftar. Email akunnya harus terverifikasi dan sama dengan email undangan.
4. `user_id` diisi dan status menjadi `active`.

Link undangan umum yang sekarang bisa disalin dihapus, karena siapa pun yang memegangnya bisa masuk. Pilihan "Copy link" pada satu undangan membuat token baru untuk email tersebut.

## 8. Hak akses

### Peran workspace

| Aksi                                      | Owner | Admin | Member                                           | Guest |
| ----------------------------------------- | ----- | ----- | ------------------------------------------------ | ----- |
| Membuat project                           | ya    | ya    | sesuai `perm_create`                             | tidak |
| Mengundang anggota                        | ya    | ya    | hanya Guest ke project-nya, sesuai `perm_guests` | tidak |
| Mengubah peran, tim, pengaturan workspace | ya    | ya    | tidak                                            | tidak |
| Mengubah atau mengeluarkan Owner          | tidak | tidak | tidak                                            | tidak |
| Menghapus workspace                       | ya    | tidak | tidak                                            | tidak |

Setiap workspace punya tepat satu Owner, yaitu pembuatnya. Pemindahan kepemilikan tidak masuk rilis ini, jadi Owner tidak bisa keluar dari workspace-nya.

### Akses project

Hak efektif ditentukan dari atas ke bawah, dan yang pertama cocok dipakai:

1. Lead project: `full`.
2. Owner dan Admin pada project `workspace`: `full`, walau `perm` miliknya lebih rendah.
3. Anggota project: `perm` miliknya, yang boleh lebih rendah dari bawaan. Guest dibatasi paling tinggi `comment`.
4. Project `workspace`, bukan anggota project: Member `comment`, Guest tidak ada akses.
5. Project `private`, bukan anggota project: tidak ada akses, termasuk Owner dan Admin.

| Hak       | Boleh                                                                    |
| --------- | ------------------------------------------------------------------------ |
| `view`    | Melihat dan mengunduh file                                               |
| `comment` | Ditambah komentar dan reaksi                                             |
| `edit`    | Ditambah membuat dan mengubah task, subtask, milestone, file, saved view |
| `full`    | Ditambah mengubah, mengarsipkan, menghapus, dan membagikan project       |

Aturan tambahan:

- Pembuat project selalu menjadi anggota dengan `full`, walau memilih lead lain. Lead tidak bisa Guest.
- Task hanya bisa diberikan ke orang yang bisa membuka project-nya, dan server menolak selain itu. Member yang diberi task di project `workspace` tetapi belum menjadi anggotanya otomatis ditambahkan dengan `edit`, supaya bisa mengerjakannya.
- Orang yang kehilangan akses ke project dilepas dari task di project itu.
- Mengeluarkan anggota menghapus semua akses project-nya. Jika diundang lagi, akses lama tidak kembali.
- Komentar hanya bisa dihapus penulisnya atau pemegang `full`.
- Guest hanya menerima project yang ia ikuti beserta aktivitasnya, dan nama serta warna avatar orang di project itu tanpa email. Project terkunci, tim, dan anggota lain tidak dikirim.
- Untuk selain Guest, project privat yang tidak bisa diakses muncul sebagai terkunci: hanya ID, nama, ikon, warna, dan nama lead yang dikirim. Ini mempertahankan alur "Request access" yang ada. Permintaan akses menjadi notifikasi untuk lead.
- Relasi ke task yang tidak bisa dilihat ditampilkan sebagai "Private task" tanpa judul.
- Jika lead dikeluarkan dari workspace, orang yang mengeluarkannya menjadi lead. Task milik anggota yang dikeluarkan menjadi tanpa assignee.
- UI menyembunyikan tombol yang tidak diizinkan, tetapi keputusan akhirnya selalu di server.

Semua aturan ini ada di `worker/access.js` dan dites satu per satu.

## 9. File di R2

1. Browser mengirim `PUT /api/w/:ws/files/:id/content` dengan nama, project, dan task sebagai parameter. Batasnya 50 MB per file.
2. Worker mengecek hak `edit`, membuat baris `file` berstatus `pending`, mengalirkan isi ke R2, lalu menandainya `ready` dan mencatatnya di `change_log`.
3. Progress bar memakai progress upload yang sebenarnya.
4. Unduhan lewat `GET /api/w/:ws/files/:id/content`, yang mengecek hak akses setiap kali. Bucket R2 tidak publik.

- Kunci R2 berbentuk `workspace_id/file_id`, tanpa nama asli.
- Gambar biasa dan PDF boleh dipratinjau. Tipe lain, termasuk SVG dan HTML, selalu diunduh, dengan `X-Content-Type-Options: nosniff`.
- Lampiran task dibaca dari tabel `file`, jadi tidak lagi dicatat dua kali.
- File yang dipilih di form task baru diunggah setelah task tersimpan.
- Menduplikasi file menyalin objek R2-nya. Menduplikasi task atau project tidak menyalin lampirannya.
- Cron harian membuang file `pending` yang lebih tua dari 1 hari.

## 10. Notifikasi

Dibuat server dalam batch yang sama dengan perubahannya, dan mengikuti `notif_prefs` penerima. Orang tidak menerima notifikasi atas aksinya sendiri.

| Kejadian            | Penerima                  |
| ------------------- | ------------------------- |
| Disebut di komentar | Anggota yang disebut      |
| Task diberikan      | Assignee baru             |
| Komentar baru       | Pembuat dan assignee task |
| Status task berubah | Assignee                  |
| Permintaan akses    | Lead project              |

Penyebutan dikirim sebagai daftar `member_id` bersama komentar, bukan ditebak dari teks nama. Server mengabaikan orang yang tidak bisa membuka project-nya. Sebutan tim, sebutan di deskripsi, dan pengingat jatuh tempo tidak masuk rilis ini, dan pengaturannya disembunyikan.

Email hanya dikirim untuk verifikasi, reset password, dan undangan.

## 11. Perubahan di frontend

- `store.js`: `S.data` diisi dari bootstrap, bukan `seed()` atau `localStorage`.
- `src/sync/` baru, dan semua aksi yang mengubah data bersama dipindah ke command.
- **URL sungguhan** dengan History API: `/<slug>/project/<KEY>/<tab>`, `/<slug>/task/<KEY-123>`, dan `/<slug>/<halaman>`. Tombol Back browser bekerja dan link salinan bisa dibuka. Kata seperti `api`, `login`, dan `invite` tidak boleh menjadi slug.
- **UI milestone:** tambah, ubah nama dan tanggal, serta hapus, di panel Milestones pada halaman Overview project.
- Layar login, verifikasi, dan reset disambungkan ke Better Auth, ditambah layar kode 2FA dan layar undangan.
- Kontrol prototipe disembunyikan di produksi: reset demo, simulasi offline, serta halaman System states dan Design system.
- `seed.js` dipindah menjadi pengisi database lokal dan data tes, tidak ikut ke bundle produksi.

## 12. Keamanan

- Deskripsi task dibersihkan di server dengan daftar tag yang diizinkan (paragraf, heading, daftar, tebal, miring, kode, kutipan, link `http`/`https`/`mailto`). Pustaka pembersihnya harus terbukti berjalan di Workers.
- Semua nilai dari pengguna yang masuk ke template HTML diperiksa dan di-escape sebelum aplikasi menerima pengguna kedua. Ini syarat rilis, bukan perbaikan susulan.
- Content Security Policy melarang skrip inline dan skrip dari domain lain.
- Permintaan yang mengubah data harus JSON (kecuali upload) dan `Origin`-nya cocok.
- Semua ID di payload dicek berasal dari workspace yang sama.
- Rahasia disimpan sebagai Workers secrets, tidak pernah di repo.

## 13. Lingkungan dan operasi

| Lingkungan | Data                                                          |
| ---------- | ------------------------------------------------------------- |
| Lokal      | D1, R2, dan Durable Object simulasi. Email ditulis ke log     |
| Staging    | D1 dan bucket R2 sendiri, email hanya ke alamat terverifikasi |
| Produksi   | D1 dan bucket R2 sendiri                                      |

- CI yang ada ditambah tes. Sampai fase 5, staging di-deploy otomatis dari branch `feat/cloudflare-backend` dan `main` tetap berisi prototipe, supaya situs Vercel tidak rusak. Deploy ke produksi dijalankan manual.
- Migrasi D1 dijalankan sebelum kode baru dan harus tetap cocok dengan kode versi sebelumnya.
- Pemulihan database memakai D1 Time Travel, sampai 30 hari di Workers Paid. R2 tidak ikut dipulihkan.
- Workers Logs aktif. Log tidak memuat isi task, komentar, token, atau password.
- Vercel tetap hidup sampai produksi di Workers terverifikasi, lalu `vercel.json` dihapus.

### Alamat

| Lingkungan | Alamat app                                           | Pengirim email                   |
| ---------- | ---------------------------------------------------- | -------------------------------- |
| Produksi   | `https://projects.assistlabs.co` (keputusan pemilik) | `noreply@projects.assistlabs.co` |
| Staging    | `https://projects-staging.assistlabs.co`             | `noreply@projects.assistlabs.co` |

Domain `assistlabs.co` sudah dikelola di Cloudflare. Alamat staging dan pengirim adalah usulan. Pengirim memakai subdomain supaya pengaturan email yang mungkin sudah ada di `assistlabs.co` tidak tersentuh.

### Biaya

Dengan asumsi langganan adalah Workers Paid ($5/bulan), dicek 25 Desember 2026:

| Layanan         | Termasuk per bulan                                |
| --------------- | ------------------------------------------------- |
| D1              | 25 miliar baris dibaca, 50 juta ditulis, 5 GB     |
| Durable Objects | 1 juta request, 400.000 GB-detik                  |
| Email Service   | 3.000 email keluar                                |
| R2              | 10 GB, 1 juta operasi tulis, 10 juta operasi baca |

Kuota berlaku per akun, jadi terbagi dengan proyek lain. Tim kecil seharusnya tidak melewatinya.

## 14. Fase pengerjaan

| Fase                   | Isi                                                                                                                    | Selesai jika                                                                            |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 0. Pembuktian          | Kerangka Worker, D1, Better Auth + Drizzle, satu WebSocket, satu email, pustaka pembersih HTML, pembatasan pendaftaran | Semua berjalan di staging. Jika ada yang gagal, desain direvisi sebelum lanjut          |
| 1. Akun                | Daftar, verifikasi, login, reset, Google, sesi, onboarding, pembuatan workspace, URL sungguhan                         | Orang yang diizinkan bisa daftar dan masuk ke workspace kosong                          |
| 2. Project dan task    | Bootstrap, command, antrean, Undo baru, subtask, milestone, view, favorit, aktivitas, pemeriksaan XSS                  | Halaman project dan task memakai data D1, dan tidak ada lagi data tim di `localStorage` |
| 3. Realtime            | `WorkspaceRoom`, `/changes`, aturan bentrokan, status online                                                           | Dua browser dengan akun yang sama saling melihat perubahan dalam sekitar 1 detik        |
| 4. Tim                 | Undangan, peran, akses project, tim, komentar, notifikasi                                                              | Semua baris tabel hak akses lulus tes                                                   |
| 5. File dan peluncuran | R2, 2FA, cron pembersihan, pindah dari Vercel                                                                          | Produksi berjalan di domain final                                                       |

Sampai fase 4 selesai, setiap workspace hanya berisi satu orang. Langkah onboarding mengikuti fasenya: nama workspace di fase 1, project pertama di fase 2, dan undangan di fase 4. Halaman yang datanya belum tersedia disembunyikan di staging. Data staging boleh dihapus kapan saja.

## 15. Pengujian

- **Hak akses:** setiap kombinasi peran, jenis project, dan hak, termasuk mencoba ID dari workspace lain.
- **Command:** hasil benar, tersimpan utuh atau tidak sama sekali, dan aman jika dikirim dua kali.
- **Sinkronisasi:** dua klien, koneksi putus, urutan terbalik, akses dicabut di tengah jalan, dan perubahan masuk saat mengetik.
- **Alur utama di browser:** daftar sampai membuat task, undangan sampai diterima, geser kartu, dan unggah file.
- **XSS:** nama, judul, deskripsi, komentar, dan nama file berisi HTML berbahaya.

## 16. Diserahkan ke pelaksana

Bentuk pasti payload tiap command, indeks database, tata letak detail UI milestone dan 2FA, isi email, pilihan pustaka pembersih HTML, dan cara menata ulang `position` saat jarak antar angka terlalu kecil.

## 17. Perlu dari pemilik proyek

| Hal                                                                          | Diperlukan pada |
| ---------------------------------------------------------------------------- | --------------- |
| Mengaktifkan Email Sending untuk `projects.assistlabs.co` di akun Cloudflare | Fase 0          |
| Konfirmasi langganan adalah Workers Paid                                     | Fase 0          |
| Kredensial Google OAuth                                                      | Fase 1          |
| Daftar email yang diizinkan                                                  | Fase 1          |
