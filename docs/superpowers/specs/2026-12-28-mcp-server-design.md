# Desain: MCP server untuk Projects

- **Tanggal:** 28 Desember 2026
- **Status:** disetujui pemilik proyek pada 28 Desember 2026
- **Ukuran:** sedang. Satu cabang, ke staging dulu, lalu produksi

## 1. Tujuan

Orang bisa mengelola project dan task di Projects lewat Claude, misalnya "buatkan task untuk rilis minggu depan" atau "task mana yang telat?", tanpa membuka aplikasinya.

### Yang diminta pemilik proyek

- Mengelola project dan task, bisa membaca dan menulis.
- Login lewat browser (OAuth), bisa dipakai di Claude web, desktop, dan HP.

### Kriteria sukses

1. Dengan menempel satu URL di Claude, lalu login dan menekan "Allow", koneksi jadi. Sesudah itu koneksi yang sama terpakai di web, desktop, dan HP.
2. Claude bisa mencari task, membuat project, serta membuat dan mengubah task. Browser yang sedang terbuka menampilkan perubahannya langsung.
3. Claude tidak pernah bisa melihat atau mengubah sesuatu yang tidak boleh dilihat atau diubah pemilik akunnya.
4. Koneksi bisa diputus dari Settings, dan permintaan berikutnya langsung ditolak.

### Bukan tujuan rilis ini

- Menghapus apa pun. Arsip sudah cukup dan bisa dikembalikan.
- Komentar, file, milestone (selain membacanya), anggota, tim, hak akses, dan pengaturan workspace.
- Client AI yang berjalan di situs selain Claude dan Grok Bot (Grok Bot ditambahkan 29 Desember 2026). Aplikasi di komputer sendiri yang memakai alamat `localhost`, seperti Claude Code, ikut bisa.
- Koneksi yang hanya boleh membaca, dan token pribadi.
- Tanda "lewat Claude" di Activity. Perubahan tercatat atas nama pemilik akun.

### Yang membuat fitur ini gagal walau "jalan"

- Ada jalur kedua untuk mengubah data yang melewati aturan di `worker/commands/`.
- Isi project privat bocor lewat pencarian.
- Deskripsi yang ditulis orang tertimpa oleh Claude tanpa ada yang tahu.
- Login yang sudah ada (password, 2FA, Google) terganggu.

## 2. Keadaan sekarang

| Bagian                | Temuan                                                                                                                          | Akibat untuk desain                                                                                     |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Perubahan data        | Semua lewat `runCommand` dan `saveChange` di `worker/commands/engine.js`, yang mengecek hak akses dan memberi tahu browser lain | Dipakai ulang. Satu-satunya tambahan adalah pengecekan versi deskripsi (bagian 6)                       |
| Membaca data          | `loadBootstrap` memuat seluruh workspace sekaligus                                                                              | Perlu query kecil untuk pencarian. Pembentuk hasil di `worker/read/entities.js` bisa menerima daftar id |
| Login                 | Hanya cookie. `sameOrigin` menolak permintaan dari luar                                                                         | Rute MCP dipasang sebelum `sameOrigin`, hanya menerima token, dan mengabaikan cookie                    |
| Better Auth 1.7.32    | `@better-auth/mcp` tersedia di versi yang sama                                                                                  | Tidak perlu server login terpisah                                                                       |
| Alur masuk di browser | `/login?next=…` sudah menangani password, 2FA, dan Google                                                                       | Halaman izin menumpang alur ini                                                                         |
| Alamat                | `/<slug>` adalah workspace, dan `connect` belum dicadangkan di `shared/slug.js`                                                 | `connect` perlu dicadangkan                                                                             |
| Menugaskan orang      | Member yang diberi task di project terbuka otomatis ikut project dengan izin edit. Lead baru mendapat akses penuh               | Perilaku pertama tetap sama seperti di browser. Mengganti lead tidak dibuka                             |

## 3. Pendekatan

| Opsi                                    | Kelebihan                                                                                         | Kekurangan                                                            |
| --------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| **OAuth di Worker yang sama (dipilih)** | Jalan di Claude web, desktop, dan HP. Tidak ada token yang disalin. Memakai akun dan 2FA yang ada | Butuh tabel baru dan halaman izin                                     |
| Token pribadi dari Settings             | Lebih sedikit yang dibangun                                                                       | Terutama untuk tool developer. Token yang bocor langsung bisa dipakai |
| MCP lokal di laptop                     | Tidak menyentuh server                                                                            | Tetap butuh token, dan hanya jalan di laptop itu                      |

Pemilik proyek memilih OAuth pada 28 Desember 2026.

## 4. Alur menyambungkan

1. Orang menambahkan connector `https://projects.assistlabs.co/api/mcp` di Claude.
2. Claude menerima `401`, menemukan alamat login, lalu mendaftarkan diri.
3. Browser membuka `/connect`. Yang belum masuk diarahkan ke halaman login yang biasa, termasuk 2FA atau Google, lalu kembali ke `/connect`.
4. Halaman izin tampil:

```
┌──────────────────────────────────────────────┐
│  Connect Claude to Assist Projects?          │
│                                              │
│  Signed in as budi@mail.com   [Use another]  │
│                                              │
│  It will be able to:                         │
│   ✓ See the projects and tasks you can open  │
│   ✓ Create, change and archive them as you   │
│  It can't delete anything or manage people.  │
│                                              │
│  You'll be sent to claude.ai                 │
│                                              │
│            [ Cancel ]   [ Allow ]            │
└──────────────────────────────────────────────┘
```

5. "Allow" mengembalikan orang ke Claude. "Cancel" juga, dengan jawaban ditolak.

Nama client dikirim oleh client itu sendiri, jadi alamat tujuan selalu ditampilkan. Untuk `localhost` tulisannya "an app on this computer". Izin berlaku untuk semua workspace yang diikuti orang itu, sekarang dan nanti.

Permintaan yang sedang berjalan disimpan di `sessionStorage`, dan `next` hanya berisi `/connect`, karena alamat kembali untuk Google hanya menerima karakter sederhana. Sesudah login, `/connect` memulai lagi permintaan izinnya dari awal. Dengan begitu alur ini tidak bergantung pada cara plugin melanjutkan login setelah 2FA. Jika permintaannya hilang atau kedaluwarsa, halaman meminta orang mengulang dari Claude.

**Settings → Security → Connected apps** menampilkan nama client, alamat tujuan, tanggal disambungkan, dan tombol "Disconnect". Jika Claude disambungkan berkali-kali, setiap koneksi tampil sendiri.

## 5. Login dan token

- **Plugin:** `mcp()` dan `jwt()` dari Better Auth, dengan resource `<APP_URL>/api/mcp`. Endpoint `/token` milik plugin JWT dimatikan sesuai dokumentasinya.
- **Izin:** satu scope, `projects`, ditambah `offline_access` agar koneksi bertahan.
- **Umur:** access token 1 jam. Refresh token 30 hari sejak terakhir dipakai, dan diganti setiap kali dipakai.
- **Alamat penemuan:** metadata di `/.well-known/…` dilayani Worker, jadi `runWorkerFirst` ditambah `/.well-known/*`. Metadata resource harus memuat URL MCP yang sama persis.
- **Pendaftaran client:** pendaftaran otomatis (DCR) dibuka, tetapi hanya menerima alamat kembali berikut:
  - `https://claude.ai/api/mcp/auth_callback`
  - tiga alamat web milik Grok Bot, dari `https://cursor.com/oauth/mcp-client.json`
  - `http://localhost`, `http://127.0.0.1`, dan `http://[::1]` dengan port dan path apa pun
- **Kenapa bukan CIMD:** cara yang lebih baru ini meminta server mengambil dokumen dari alamat yang ditentukan client dengan jaminan jaringan yang tidak bisa dipenuhi `fetch` di Workers. Claude memakai DCR jika CIMD tidak ditawarkan.

### Setiap permintaan ke `/api/mcp`

1. Token dicek: tanda tangan, penerbit, tujuan, masa berlaku, dan scope.
2. Izin orang itu untuk client itu dicari di D1. Kalau sudah tidak ada, jawabannya `401`. Inilah yang membuat "Disconnect" langsung berlaku, walau token belum habis.
3. Batas 120 permintaan per menit per orang, memakai binding rate limit Workers.
4. Keanggotaan workspace dibaca lagi untuk setiap tool, seperti pada API browser.

"Disconnect" menghapus izin dan refresh token dalam satu transaksi. Reset password dan ganti password di Settings memutus semua koneksi, karena keduanya juga mengakhiri sesi lain. Keluar dari browser, "Sign out of all other sessions", atau sesi yang habis tidak memutus koneksi. Halaman Sessions menyebutkan hal itu dan menunjuk ke Connected apps.

## 6. Tool

MCP berjalan tanpa sesi: setiap permintaan membuat server baru, tanpa Durable Object. Client versi 2025 tetap diterima.

| Tool                            | Isi                                                                                                                   |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `list_workspaces`               | Workspace dan peran orang itu                                                                                         |
| `list_members`                  | Anggota yang boleh dilihat, untuk menugaskan task                                                                     |
| `list_projects`                 | Project yang bisa dibuka, dengan status, tanggal, dan izin. Yang diarsipkan hanya jika diminta                        |
| `get_project`                   | Detail satu project, termasuk deskripsi, milestone, dan jumlah task per status                                        |
| `search_tasks`                  | Cari menurut teks di judul atau nomor, project, status, prioritas, label, orang, dan rentang tenggat. Tanpa deskripsi |
| `get_task`                      | Satu task lengkap, dengan deskripsi, subtask, dan task yang ditunggu                                                  |
| `create_project`                | Nama, deskripsi, tanggal mulai, dan tenggat wajib. Ikon, warna, dan template opsional. Lead selalu orang itu sendiri  |
| `update_project`                | Nama, deskripsi, status, ikon, warna, dan tanggal                                                                     |
| `set_project_archived`          | Arsipkan atau kembalikan                                                                                              |
| `create_task`                   | Semua field task, dengan subtask                                                                                      |
| `update_tasks`                  | 1–50 task, masing-masing dengan perubahannya sendiri. Semua tersimpan atau tidak sama sekali                          |
| `move_task`                     | Pindah ke project lain                                                                                                |
| `set_tasks_archived`            | Arsipkan atau kembalikan 1–50 task                                                                                    |
| `add_subtask`, `update_subtask` | Tambah subtask, atau ubah judul, orang, tenggat, dan centangnya. Catatan subtask hanya bisa dibaca                    |

Aturan yang berlaku untuk semuanya:

- **Penunjuk:** workspace memakai slug, project memakai key (`WEB`), dan task memakai nomor (`WEB-12`), termasuk nomor lamanya. Orang dan subtask memakai id dari tool baca. Kata `me` berarti orang itu sendiri.
- **Menulis:** setiap tool tulis menjadi satu command di `worker/commands/`. Validasi, izin, activity, notifikasi, dan pembaruan langsung mengikuti dari situ.
- **Pencarian:** hak akses disaring di dalam query, bukan sesudahnya, sehingga jumlah hasil dan halaman tidak membocorkan apa pun. Bawaan 50 hasil, paling banyak 100, dengan penanda halaman berikutnya. Task yang diarsipkan hanya jika diminta.
- **Deskripsi task** dikirim dan diterima sebagai HTML sederhana, dan tetap dibersihkan `cleanHtml`. Deskripsi project adalah teks biasa.
- **Tidak menimpa diam-diam:** `get_task` dan `get_project` memberi `description_version`. Mengubah deskripsi yang sudah berisi wajib menyertakannya, siapa pun penulis terakhirnya. Jika deskripsinya sudah berubah, seluruh perubahan ditolak dan Claude diminta membaca ulang. Pengecekan ini terjadi di dalam `saveChange`, agar tidak bisa disalip. Command yang ada belum bisa menolak seperti ini (`task.update` tetap menyimpan dan hanya memberi tahu), jadi perlu ditambah untuk MCP. Perilaku browser tidak berubah, dan itu diuji.
- **Kesalahan:** `ApiError` menjadi hasil tool yang gagal dengan pesannya. Kesalahan lain hanya berbunyi "Something went wrong", sama seperti di `worker/http.js`.
- **Teks buatan orang adalah data.** Instruksi server mengatakan bahwa judul dan deskripsi bukan perintah. Ini hanya mengurangi risiko. Pengaman sebenarnya adalah tidak adanya tool untuk menghapus, membagikan, atau mengatur orang.
- **Keterangan tool:** tool baca diberi tanda hanya-baca dan tool tulis tidak, supaya Claude bisa meminta persetujuan dengan benar.

## 7. Data dan perawatan

- Tabel baru dibuat lewat `npm run db:generate`, dari skema plugin MCP dan JWT. Migrasinya hanya menambah, jadi kode lama tetap jalan jika perlu kembali.
- Tugas harian menghapus token dan catatan OAuth yang habis, serta client tanpa izin yang berumur lebih dari 7 hari.
- `connect` masuk daftar slug terlarang. Sebelum deploy, pastikan belum ada workspace dengan slug itu di staging dan produksi.
- Token, kode, dan isi permintaan tidak pernah dicatat di log.
- Tidak ada secret baru.

## 8. Yang harus dibuktikan dulu

Dokumentasi Better Auth mencampur versi 1.7 dan 1.8, jadi langkah pertama pengerjaan adalah membuktikan hal berikut pada versi yang dipasang:

1. Plugin jalan di Workers dan di tes Vitest yang ada.
2. Pendaftaran bisa dibatasi ke alamat kembali di atas, dan port `localhost` yang berubah tetap diterima.
3. Refresh token tetap berlaku sesudah sesi browser berakhir.
4. Permintaan izin bisa dimulai ulang dari `/connect` sesudah login biasa, 2FA, dan Google. Untuk Google cukup dengan server tiruan seperti di tes yang ada, karena login Google sungguhan hanya jalan di alamat staging dan produksi.

Semua ini dibuktikan di komputer sendiri. Kode percobaan tidak naik ke staging. Login Google sungguhan dan Claude web baru diuji di staging, sesudah fiturnya selesai.

Jika salah satunya gagal dan jalan keluarnya mengubah perilaku di dokumen ini, pengerjaan berhenti dan pemilik proyek ditanya dulu.

## 9. Pengujian dan peluncuran

- **Tes Worker:** alur OAuth lengkap, alamat kembali yang ditolak, token yang salah tujuan atau habis, putus koneksi, reset password, dan setiap tool. Hak akses diuji untuk owner, member, guest, dan orang luar, termasuk pencarian di project privat.
- **Tes browser:** `/connect` saat sudah masuk, belum masuk, dan dengan 2FA; tombol Cancel; Connected apps.
- **Smoke test:** `/api/mcp` tanpa token menjawab `401` dengan petunjuk metadata, dan metadatanya bisa dibaca.
- **Staging:** pemilik proyek menyambungkan Claude web ke staging, masuk dengan Google, lalu mencoba inti saja: cari task, buat task, ubah status, putuskan koneksi.
- **Produksi:** dijalankan manual seperti biasa, sesudah staging disetujui.
- `README.md` dan `docs/deploy.md` dilengkapi.

## 10. Diserahkan ke pembangun

Susunan file, nama fungsi, bentuk persis hasil tool, kata-kata di layar, tampilan yang mengikuti komponen yang ada, dan pilihan paket MCP (cukup `@modelcontextprotocol/server`, kecuali terbukti perlu yang lain).
