# Fase 3: Realtime — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Perubahan di satu tab atau perangkat muncul sendiri di yang lain dalam sekitar 1 detik, tanpa mengganggu orang yang sedang mengetik atau menggeser kartu.

**Architecture:** Setelah sebuah command tersimpan, Worker mengirim nomor urutnya ke Durable Object `WorkspaceRoom`, yang meneruskannya ke semua browser lewat WebSocket. Browser yang tertinggal mengambil isinya dari `GET /changes`, yang membaca `change_log` dan mengecek hak akses. WebSocket hanya mempercepat: tanpa WebSocket, browser tetap menyusul lewat `/changes`.

**Tech Stack:** Yang sudah terpasang: Workers, Durable Objects (WebSocket Hibernation), D1, Hono 5, Drizzle ORM 0.45, Vitest 5, Playwright. Tidak ada paket baru.

**Spec:** [2026-12-25-cloudflare-backend-design.md](../specs/2026-12-25-cloudflare-backend-design.md), terutama bagian 6, 12, 14, dan 15.

## Keputusan yang perlu dicek pemilik proyek

1. **Peringatan deskripsi terlalu panjang menetap di bawah kotaknya** sampai teksnya dipendekkan. Toast yang sekarang tetap ada. Batasnya tetap 100.000 karakter termasuk format.
2. **Titik hijau di avatar sidebar menjadi jujur.** Sekarang selalu hijau. Nanti hijau saat tersambung dan abu-abu saat terputus. Avatar anggota di halaman project juga mendapat titik hijau saat orangnya online.
3. **Status online baru terasa penuh di fase 4**, karena sekarang tiap workspace berisi satu orang. Halaman Members tetap tersembunyi, tetapi datanya sudah disiapkan.
4. **Deskripsi yang diubah dari tempat lain saat sedang diedit tidak ditimpa.** Muncul toast yang menyebut siapa, dan versi yang disimpan terakhir menang. Jika keduanya menyimpan pada detik yang sama, toast bisa tidak muncul.
5. **Saat satu sesi dicabut, hanya koneksi sesi itu yang ditutup.** Desain menutup semua koneksi orang itu lalu menyambungkan ulang yang sah. Hasil akhirnya sama.
6. **Ganti nama, tema, dan preferensi belum muncul sendiri** di tab lain. Itu tetap perlu muat ulang.
7. **Ada tugas terjadwal harian pertama**, pukul 02.17 WIB, yang menghapus catatan perubahan lebih tua dari 7 hari. Yang dihapus hanya catatan "apa yang berubah", bukan task atau project.

## Global Constraints

- JavaScript ES modules, UI tanpa framework, satu CLI `cf`, tanpa konfigurasi Wrangler. Teks UI bahasa Inggris.
- WebSocket hanya membawa `{ "seq": number }` dan `{ "online": [memberId] }`. Tidak pernah judul, nama, email, atau isi lain.
- Hak akses hanya diputuskan Worker, bukan Room. Room tidak punya alamat publik.
- Kegagalan mengabari Room tidak boleh menggagalkan command, logout, atau reset password.
- Room memakai Hibernation API: `ctx.acceptWebSocket()`, tanpa `setTimeout`, `setInterval`, atau alarm.
- Jaring pengaman: `/changes` dipanggil saat tersambung lagi, saat tab kembali aktif, dan setiap 60 detik selama tab terlihat.
- `change_log` disimpan 7 hari. Browser yang tertinggal lebih lama memuat ulang bootstrap.
- Selama antrean belum kosong, perubahan dari luar ditahan. Render ditunda selama orang mengetik, menekan, atau menggeser.
- Migrasi hanya menambah, supaya kode lama tetap berjalan saat deploy.
- Akun e2e baru ditambahkan ke `SIGNUP_ALLOWLIST` di `.dev.vars.e2e`, hanya alamat `@e2e.test`, dengan slug yang belum dipakai tes lain.
- Semua pekerjaan di branch `feat/cloudflare-backend`. **Push ke branch ini langsung memperbarui staging**, jadi push hanya setelah pemilik proyek setuju. Produksi tidak disentuh.
- Sebelum setiap commit: `npm run lint`, `npm run format:check`, `npm test`, `npm run test:e2e`, dan `npm run build` semuanya lulus.

## Review Focus

1. **Orang lain menyimpan di antara dua simpanan kita.** Jawaban nomor 12 tidak berarti nomor 11 sudah terlihat. Perubahan 11 harus tetap muncul. → Task 7
2. **Task atau project yang sedang dibuka, dipilih, atau digeser dihapus dari tempat lain.** Tidak ada error, dan aksi massal pada sisa pilihan tetap berjalan. → Task 9
3. **Laptop bangun dari tidur dengan koneksi yang tampak hidup padahal mati.** Data menyusul begitu tab terlihat, dan koneksinya diganti. → Task 8
4. **Sesi berakhir saat tab dibiarkan terbuka.** Layar login muncul, bukan percobaan tanpa akhir. → Task 7 dan 8
5. **Sesi diperpanjang lewat permintaan WebSocket.** Balasan 101 tidak bisa membawa cookie baru, jadi orang bisa keluar sendiri di kemudian hari. → Task 5

## Struktur file

| File                                           | Tanggung jawab                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| `worker/read/changes.js` (baru)                | Isi `GET /api/w/:slug/changes`                                           |
| `worker/room.js`                               | Koneksi, kabar `seq`, siapa yang online, memutus sesi                    |
| `worker/live.js` (baru)                        | Satu-satunya tempat Worker berbicara dengan Room                         |
| `worker/cleanup.js` (baru)                     | Menghapus `change_log` lama                                              |
| `worker/routes/data.js`, `index.js`            | Route `changes` dan `live`, handler `scheduled`                          |
| `worker/commands/engine.js`                    | Mencatat pelaku, jeda saat berebut nomor                                 |
| `worker/db/schema.js`, `migrations/0003_*.sql` | `change_log.actor_id` dan indeks waktu                                   |
| `src/sync/live.js` (baru)                      | Koneksi WebSocket: sambung, sambung ulang, ping. Tidak mengenal data     |
| `src/sync/queue.js`, `save.js`                 | Nomor yang sudah terlihat, menyusul lewat `/changes`                     |
| `src/sync/text.js`, `src/overlays/drawer.js`   | Peringatan terlalu panjang, toast deskripsi berubah                      |
| `src/shell/tidy.js` (baru)                     | Membersihkan pilihan dan layer yang menunjuk ke hal yang sudah tidak ada |
| `src/core/store.js`, `src/ui/helpers.js`       | `isOnline(id)` dan titik di avatar                                       |
| `test/e2e/live.spec.js` (baru)                 | Dua browser dengan akun yang sama                                        |

---

# Bagian A: Perbaikan dari fase 2

### Task 1: Peringatan deskripsi yang menetap

**Files:** Modify `src/sync/text.js`, `src/overlays/drawer.js` (deskripsi task dan catatan subtask), `src/styles/components.css`. Test `test/unit/text.test.js`, `test/e2e/tasks.spec.js`.

**Interfaces:** Produces `tooLongText(id): boolean` dari `text.js`, dan elemen `<p class="too-long" data-too-long="<id>" role="alert">` yang selalu ada di bawah editor dan memakai atribut `hidden` selama teksnya muat.

Mengetik tidak merender ulang, jadi `typed()` juga mengubah `hidden` pada elemen itu secara langsung.

- [ ] **Step 1: Tulis tes gagal** di `text.test.js`:
  - `knows which text is too long`: setelah `typed('task', 't1', 'x'.repeat(100_001))`, `tooLongText('t1')` bernilai `true`; setelah `typed('task', 't1', 'short')`, `false`.
- [ ] **Step 2: Tulis tes gagal** di `tasks.spec.js`, `keeps saying that a description is too long`: isi deskripsi dengan 100.001 karakter, tunggu toast hilang, peringatannya masih terlihat. Tutup dan buka lagi task-nya: masih terlihat, teksnya masih ada. Pendekkan: peringatannya hilang, dan teks pendeknya ada setelah muat ulang.
- [ ] **Step 3: Jalankan keduanya.** Expected: FAIL, `tooLongText is not a function` dan elemen tidak ditemukan.
- [ ] **Step 4: Implementasikan.** Teks: `Too long to save. Your latest changes are only on this screen until you shorten it.`
- [ ] **Step 5: Jalankan semua pemeriksaan**, lalu commit `Keep saying when a description is too long`.

### Task 2: Command yang berebut nomor

**Files:** Modify `worker/commands/engine.js`. Test `test/worker/commands/engine.test.js`.

- [ ] **Step 1: Tulis tes gagal** `saves twenty commands sent at the same moment`: 20 `task.create` lewat `Promise.all`, semua berstatus 200, `seq`-nya 20 nilai berbeda, dan nomor task-nya tidak ada yang kembar.
- [ ] **Step 2: Jalankan.** Expected: FAIL, sebagian berstatus 503.
- [ ] **Step 3: Implementasikan:** `ATTEMPTS = 10`, dan sebelum percobaan berikutnya tunggu acak antara 0 dan `min(20 * 2 ** attempt, 500)` ms. Setelah percobaan terakhir tetap 503 `BUSY`, yang dicoba lagi oleh antrean browser.
- [ ] **Step 4: Jalankan tes itu 10 kali.** Expected: PASS setiap kali. Commit `Wait a moment when commands collide`.

---

# Bagian B: Server

### Task 3: `GET /api/w/:slug/changes`

**Files:** Create `worker/read/changes.js`, `migrations/0003_*.sql` (dibuat Drizzle). Modify `worker/db/schema.js`, `worker/commands/engine.js`, `worker/routes/data.js`. Test `test/worker/changes.test.js`.

**Interfaces:**

- Consumes: `readEntities(env, membership, refs)`.
- Produces: `loadChanges(env, membership, since: number): Promise<{ seq, changes }>`. Bentuk `changes` sama dengan balasan command, ditambah `by`: `member.id` pelaku terakhir, atau `null`.
- Produces: kolom `change_log.actor_id` (boleh kosong) dan indeks `change_log_created` pada `created_at`.

`workspace.seq` dan baris `change_log` dibaca dalam satu `db.batch()`, lalu isinya dibaca sesudahnya. Setiap nomor punya minimal satu baris, jadi catatan yang sudah dihapus terlihat sebagai celah. Balas `{ seq, changes: [{ op: 'resync' }] }` jika:

- baris pertama bernomor lebih dari `since + 1`, atau tidak ada baris padahal `seq > since`
- `since > seq`
- ada lebih dari 1.000 baris (query memakai limit 1.001)

Pemeriksaan celah dilakukan sebelum membuang baris `only_member_id` milik orang lain.

- [ ] **Step 1: Tulis tes gagal** di `changes.test.js`:
  - `answers with what changed since a number`: buat dua task, `since` = nomor pertama, hasilnya hanya task kedua dan aktivitasnya, dengan `by` = `memberId`.
  - `answers with nothing when nothing is new`: `{ seq, changes: [] }`.
  - `reports a deleted task`: `{ entity: 'task', id, op: 'delete' }`.
  - `sends a thing once when it changed twice`, dengan isi terbaru.
  - `leaves out what belongs to another member`: baris dengan `only_member_id` lain tidak dikirim, tetapi `seq` tetap maju.
  - `hides a private project of someone else`: isinya tidak dikirim, dan nama project tidak muncul di `text`.
  - `asks to load everything again`: untuk celah, `since` lebih besar dari `seq`, dan 1.001 baris.
  - `refuses a bad number`: `since` kosong, `-1`, `1.5`, dan `abc` menghasilkan 400 `INVALID`.
  - `needs a member`: 401 tanpa login, 404 untuk orang luar.
- [ ] **Step 2: Jalankan** `npx vitest run test/worker/changes.test.js`. Expected: FAIL, status 404.
- [ ] **Step 3: Tambahkan kolom dan indeks**, buat migrasinya, dan pastikan isinya hanya `ALTER TABLE … ADD` dan `CREATE INDEX`.
- [ ] **Step 4: Implementasikan** `loadChanges` dan route-nya. `engine.js` mengisi `actorId` dengan `membership.memberId`.
- [ ] **Step 5: Jalankan semua pemeriksaan**, lalu commit `Answer with what changed since a number`.

### Task 4: Room yang tahu siapa yang tersambung

**Files:** Modify `worker/room.js`. Test `test/worker/room.test.js`.

**Interfaces:**

- `fetch(request)` membaca header `x-member-id` dan `x-session-id`. Hanya Worker yang mengisinya (Task 5).
- `notify(seq): Promise<number>` tetap.
- `disconnect(sessionId): Promise<number>` menutup koneksi sesi itu dengan kode `4401` dan mengembalikan jumlahnya.
- Pesan baru ke browser: `{ online: string[] }`, daftar `member.id` tanpa kembar dan terurut. Dikirim ke semua saat daftarnya berubah, dan ke koneksi baru saat tersambung.

Tag koneksi: `m:<memberId>` dan `s:<sessionId>`. Pesan `ping` dijawab `pong` lewat `setWebSocketAutoResponse`, yang tidak membangunkan Room. Dokumentasi tidak memastikan apakah `getWebSockets()` masih memuat koneksi yang sedang ditutup di dalam `webSocketClose`, jadi koneksi itu selalu dikecualikan secara eksplisit. `webSocketError` ditangani sama. Saat koneksi terakhir seorang anggota tertutup, tulis `member.last_seen_at`.

- [ ] **Step 1: Tulis tes gagal** dan sesuaikan `connect(room, { member, session })`:
  - `says who is online`: A tersambung, lalu B. Keduanya menerima `{ online: ['a', 'b'] }`.
  - `counts someone with two tabs once`, dan menutup satu tab tidak mengubah daftarnya.
  - `says when someone leaves, and remembers when`: B menutup, A menerima `{ online: ['a'] }`, dan `last_seen_at` B terisi.
  - `closes only the connections of one session`: kode tutupnya `4401`, sesi lain tetap menerima `notify`.
  - `answers a ping`: kirim `ping`, terima `pong`.
  - Empat tes yang ada tetap lulus. Pembantu tes melewati pesan `online` jika tes hanya menunggu `seq`.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Know who is connected to a workspace`.

### Task 5: Menyambungkan Worker dan Room

**Files:** Create `worker/live.js`. Modify `worker/routes/data.js`, `worker/routes/me.js`, `worker/session.js`, `worker/auth.js`, `scripts/smoke-staging.mjs`. Test `test/worker/live.test.js`.

**Interfaces:**

- `connectLive(env, request, { membership, session }): Promise<Response>`
- `announce(env, workspaceId, seq): void`
- `disconnectSession(env, { id, userId }): void`
- Dua fungsi terakhir berjalan lewat `waitUntil` dari `cloudflare:workers` dan mencatat kegagalan tanpa melemparnya.
- Route `GET /api/w/:slug/live`.

Hal yang mudah salah:

- **Origin.** `sameOrigin` melewatkan GET, sedangkan browser mengirim cookie pada WebSocket dari situs mana pun. Route `live` mengecek `Origin === APP_URL` sendiri dan membalas 403 `BAD_ORIGIN`.
- **Header.** Permintaan ke Room dibuat baru dengan hanya `upgrade`, `x-member-id`, dan `x-session-id`. Header dari browser tidak diteruskan.
- **Cookie.** Pada route ini sesi dibaca dengan `query: { disableRefresh: true }`, dan balasan 101 tidak disentuh sesudahnya. `requireUser` diberi varian `requireUserQuietly` untuk itu.
- **Sesi dicabut.** `databaseHooks.session.delete.after` di `auth.js` mencakup logout, ganti password, reset password, dan "sign out others". `POST /api/me/sessions/:id/revoke` menghapus langsung lewat Drizzle, jadi memanggil `disconnectSession` sendiri, hanya jika barisnya memang terhapus.

- [ ] **Step 1: Tulis tes gagal** di `live.test.js`:
  - `tells the other browser within the same workspace`: koneksi terbuka, command dikirim, `{ seq }` yang diterima sama dengan `seq` balasannya.
  - `stays quiet when a command changed nothing`.
  - `refuses another site` (403), `refuses strangers` (401 tanpa cookie, 404 untuk orang luar), dan 426 untuk GET biasa.
  - `ignores an identity sent by the browser`: header `x-member-id` palsu tidak muncul di `online`.
  - `does not extend a session it cannot send a cookie for`: `session.updated_at` dimundurkan dua hari, sambungkan, `expires_at` di database tidak berubah.
  - `closes the connection when the session ends`: masing-masing untuk logout, cabut satu sesi, "sign out others", dan reset password. Sesi lain milik orang yang sama tetap tersambung, kecuali pada reset password.
  - `saves even when the room fails`: `ROOMS` diganti lewat `bindings` dengan yang selalu melempar, command tetap 200 dan logout tetap berhasil.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan.** `POST /commands` memanggil `announce` jika `changes` tidak kosong.
- [ ] **Step 4: Perbarui smoke test:** hapus pilihan `--live`, yang memakai route sementara fase 0, dan tambahkan `live updates need a sign-in` (401).
- [ ] **Step 5: Jalankan semua pemeriksaan**, commit `Tell browsers when something was saved`.

### Task 6: Catatan perubahan disimpan 7 hari

**Files:** Create `worker/cleanup.js`. Modify `worker/index.js`, `cloudflare.config.ts`, `docs/deploy.md`. Test `test/worker/cleanup.test.js`.

**Interfaces:** `pruneChanges(env, now = Date.now()): Promise<number>` menghapus baris `change_log` dengan `created_at < now - 7 hari`, 5.000 baris per query sampai habis. Default export Worker menjadi `{ fetch: app.fetch, scheduled }`.

- [ ] **Step 1: Tulis tes gagal:**
  - `forgets changes after seven days`: baris berumur 7 hari lebih 1 menit terhapus, 6 hari 23 jam tetap ada.
  - `removes more than one round`: 5.001 baris lama, hasilnya 5.001.
  - `a browser that was away too long loads everything again`: setelah dibersihkan, `/changes` dengan `since` lama membalas `resync`, dan `since` = `seq` terkini membalas kosong.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan.** Jadwal `triggers.scheduled({ schedule: '17 19 * * *' })` (UTC), hanya jika `live`. Log hanya jumlah baris.
- [ ] **Step 4:** `npx cf build --mode staging` berhasil dan hasilnya memuat jadwal itu. Commit `Forget old changes every day`.

---

# Bagian C: Browser

### Task 7: Menyusul perubahan

**Files:** Modify `src/sync/queue.js`, `src/sync/save.js`. Test `test/unit/queue.test.js`, `test/unit/save.test.js`.

**Interfaces:**

- `onIdle` dari antrean menerima `own: number[]`, nomor command yang benar-benar mengubah sesuatu, selain yang sudah ada.
- `save.js` mengekspor `heard(seq: number): void` (ada nomor baru) dan `catchUp(): Promise<void>` (tanya server walau tidak ada kabar). `loadAgain` menjadi bagian dari `catchUp`.
- `onSaving` menerima handler tambahan `changed(changes, before)`, dipanggil setelah perubahan dari luar diterapkan. `before` adalah `Map<taskId, desc>` dari `S.data` sebelum itu. Setelah bootstrap dimuat ulang, `changes` berisi `[]`. Dipakai Task 9.

Aturannya:

- `seen` berarti "semua sampai nomor ini sudah terlihat". Jawaban command hanya memajukannya jika nomornya tepat berikutnya. Command tanpa perubahan mengembalikan nomor terkini, yang bisa milik orang lain, jadi hanya dihitung sebagai kabar.
- Jika ada nomor yang lebih besar dari `seen`, panggil `/changes?since=<seen>`.
- Jawaban `/changes` atau bootstrap dibuang dan diminta lagi jika antrean terisi sementara itu, atau jika `seq`-nya lebih kecil dari nomor terbesar milik sendiri.
- Hanya satu permintaan pada satu waktu. Kabar yang datang selama itu digabung menjadi satu permintaan berikutnya.
- 401, 403, dan 404 memanggil `page.expired()`, yang memuat ulang sesi, lalu berhenti. Kegagalan lain dicoba lagi setelah 5 detik jika memang ada yang tertinggal.

- [ ] **Step 1: Tulis tes gagal** di `save.test.js`, dengan `/changes` di server tiruan:
  - `shows a change from somewhere else`: `heard(1)` mengubah judul di `S.data` dan memanggil `page.show`.
  - `does not skip a change that came between two of ours`: `seen` 0, orang lain menyimpan 1, kita menyimpan 2. `/changes?since=0` dipanggil dan perubahan 1 terlihat.
  - `asks nothing for its own change`: kabar 1 datang sebelum balasan command 1, `/changes` tidak dipanggil.
  - `waits until our own changes are saved`: selama command tertahan, kabar tidak mengubah `S.data`.
  - `throws away an answer from before our own change`: command dikirim saat `/changes` berjalan, nilai lama tidak pernah tampil.
  - `asks once for many messages`: 20 kabar saat satu permintaan berjalan menghasilkan tepat dua permintaan.
  - `keeps text that is being typed`: `desc` yang belum terkirim tetap ada setelah `heard`.
  - `loads everything again after a long absence`: `resync` memanggil bootstrap sekali.
  - `stops when the session has ended`: 401 memanggil `expired` sekali, dan tidak ada permintaan lagi. Sama untuk 404.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Catch up with changes from elsewhere`.

### Task 8: Koneksi WebSocket di browser

**Files:** Create `src/sync/live.js`. Modify `src/shell/boot.js`. Test `test/unit/live.test.js`.

**Interfaces:**

- `createLive({ open, wait, onSeq, onOnline, onCheck, random })` mengembalikan `{ watch(slug | null), check(), tick() }`. `open(slug)` membuat `WebSocket`. Semua waktu dan soket disuntikkan, jadi tesnya tanpa jaringan.
- `watchLive()` menyambungkannya ke halaman: `onSeq` → `heard`, `onCheck` → `catchUp`, `visibilitychange`, `online`, `offline`, dan `tick` tiap 60 detik.
- `start()` di `boot.js` memanggil `watch(slug)` setelah workspace terbuka, dan `watch(null)` saat belum login.

Perilaku:

- Tersambung: panggil `onCheck`, karena sesuatu bisa berubah di antara bootstrap dan sambungan.
- Terputus atau gagal tersambung: panggil `onCheck` (yang menemukan sesi habis, karena browser tidak memberi tahu status 401), kosongkan daftar online, lalu sambung ulang setelah 1, 2, 4, 8, 16, dan 30 detik, dikali acak 0,5 sampai 1. Hitungan kembali ke awal setelah tersambung selama 10 detik.
- `tick`: kirim `ping`. Jika `ping` sebelumnya belum dijawab, tutup dan sambung ulang. Jika tab terlihat, panggil `onCheck` juga.
- Browser melaporkan `offline`: anggap terputus saat itu juga.
- Tab kembali terlihat atau jaringan kembali: `onCheck` seketika, dan sambung ulang tanpa menunggu jeda.

- [ ] **Step 1: Tulis tes gagal** di `live.test.js`:
  - `passes on numbers and who is online`
  - `checks for changes when it connects`
  - `connects again, waiting longer each time`
  - `does not wait when the tab comes back`
  - `replaces a connection that no longer answers`
  - `closes the old connection when another workspace opens`, dan pesan terlambat dari yang lama diabaikan
  - `stays closed after signing out`
  - `ignores a message it does not understand`: teks bukan JSON dan bentuk lain tidak melempar.
- [ ] **Step 2: Jalankan.** Expected: FAIL, modul tidak ada.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Listen for changes from other browsers`.

### Task 9: Layar yang berubah di bawah tangan

**Files:** Create `src/shell/tidy.js`. Modify `src/sync/text.js`, `src/actions/drag-drop.js`, `src/shell/boot.js`. Test `test/unit/tidy.test.js`, `test/unit/text.test.js`, `test/e2e/live.spec.js`.

**Interfaces:**

- `tidy(ui, data): void` membuang dari `ui` ID task yang sudah tidak ada: `sel`, `drawer`, `subOpen`. Dipanggil dari handler `changed`.
- `editedElsewhere(before, changes): { id, by } | null` di `text.js`: task yang deskripsinya berubah, sementara teksnya belum terkirim atau editornya sedang fokus. Dibandingkan dengan nilai server terakhir, bukan dengan teks yang sedang diketik. `typed()` menyimpan nilai itu sebagai `base`.

Toast, dengan nama yang sudah di-escape:

- Orang lain: `<Name> changed this description while you were editing it. Yours replaces it if you keep typing.`
- Diri sendiri: `This description was changed in another tab or device. Yours replaces it if you keep typing.`

- [ ] **Step 1: Tulis tes gagal** (unit):
  - `forgets selected tasks that are gone` dan `closes a task that is gone`
  - `notices a description that changed elsewhere`: satu toast untuk satu perubahan; tidak ada toast jika yang berubah hanya status, atau jika isinya sama dengan yang baru kita simpan.
- [ ] **Step 2: Tulis tes gagal** (e2e), dua `browser.newContext()` dengan akun `langsung@e2e.test`, slug `langsung`:
  - `shows a change in the other browser`: buat task, geser ke kolom lain, dan hapus di A. Masing-masing terlihat di B dalam 5 detik, jauh di bawah jaring pengaman 60 detik.
  - `leaves typing alone`: B mengetik deskripsi, A mengganti judul dan deskripsi task yang sama. Teks dan posisi kursor B tetap, toast muncul, dan versi B yang tersimpan terakhir ada di A.
  - `survives a card that is deleted while it is dragged`: B menahan kartu, A menghapusnya, B melepas. Tidak ada error di konsol, dan kartunya hilang.
  - `keeps the rest of a selection`: B memilih dua task, A menghapus satu, B menandai sisanya selesai.
- [ ] **Step 3: Jalankan.** Expected: FAIL.
- [ ] **Step 4: Implementasikan.** `drag-drop.js` berhenti tanpa mengubah apa pun jika task atau kartu tujuannya sudah tidak ada.
- [ ] **Step 5: Jalankan semua pemeriksaan**, commit `Keep working when things change underneath`.

### Task 10: Status online

**Files:** Modify `src/core/store.js`, `src/ui/helpers.js`, `src/shell/layout.js`, `src/pages/members.js`, `src/sync/data.js`, `worker/read/bootstrap.js`, `src/styles/components.css`. Test `test/unit/presence.test.js`, `test/worker/bootstrap.test.js`, `test/e2e/live.spec.js`.

**Interfaces:**

- `S.ui.online: Set<memberId>`, diisi `onOnline`, kosong saat terputus. `isOnline(id): boolean` di `store.js`.
- Anggota di bootstrap mendapat `lastSeenAt: number | null`. Di browser ini menjadi `m.lastSeen` dan menggantikan `m.last`. Kedua pemakaian di `members.js` memakai `isOnline(m.id)` dan `ago(m.lastSeen)`.
- `avStack` menambahkan titik untuk yang online, dan `aria-label`-nya menjadi `<Name>, online`. `.presence` tetap hijau, `.presence.off` abu-abu.

Perubahan daftar online hanya merender jika isinya memang berbeda, lewat `renderWhenIdle`.

- [ ] **Step 1: Tulis tes gagal:** `marks people who are online`, `draws nothing when the list is the same`, `sends when someone was last seen`, dan e2e `shows whether this browser is connected`: titik sidebar hijau, menjadi abu-abu setelah `context.setOffline(true)`, lalu hijau lagi setelah `setOffline(false)`.
- [ ] **Step 2: Jalankan.** Expected: FAIL.
- [ ] **Step 3: Implementasikan**, jalankan semua pemeriksaan, commit `Show who is online`.

---

# Bagian D: Penutup

### Task 11: Dokumentasi, review, dan staging

- [ ] **Step 1: Perbarui `README.md`:** ganti "Changes from another tab or device appear after a reload" dengan cara kerja yang baru, dan sebut apa yang masih perlu muat ulang.
- [ ] **Step 2: Jalankan seluruh e2e tiga kali berturut-turut.** Expected: semua lulus, tanpa tes yang kadang gagal.
- [ ] **Step 3: Minta review** seluruh perubahan fase ini oleh pembaca baru, dengan Review Focus di atas, lalu perbaiki temuan yang penting.
- [ ] **Step 4: Minta izin pemilik proyek untuk push.** Push menjalankan tes, migrasi `0003`, dan deploy staging. Expected: workflow hijau dan smoke test lulus. Jika deploy menolak jadwal harian karena izin token kurang, berhenti dan tanyakan; jangan memperluas izin sendiri.
- [ ] **Step 5: Uji terima di staging bersama pemilik proyek:**
  1. Buka workspace yang sama di laptop dan HP. Buat dan geser task di satu, lihat di yang lain dalam sekitar 1 detik
  2. Tulis deskripsi di laptop sambil mengganti judulnya di HP: tulisannya tidak terganggu
  3. Matikan internet HP, ubah beberapa hal di laptop, nyalakan lagi: HP menyusul sendiri
  4. Cabut sesi HP dari laptop: HP kembali ke layar login
  5. Tempel deskripsi yang terlalu panjang: peringatannya menetap sampai dipendekkan

  Uji langkah 1 juga di Safari. Aturan keamanan halaman memakai `connect-src 'self'`, dan tes otomatis hanya membuktikannya di Chromium. Jika Safari menolak WebSocket, tambahkan alamat `wss://` milik app ke `public/_headers`.

---

## Tidak termasuk fase ini

- Undangan, peran, berbagi project, komentar, notifikasi, dan halaman Members (fase 4). Di fase itu: koneksi anggota yang dikeluarkan ditutup, daftar online disaring untuk Guest, dan perubahan anggota serta workspace masuk `change_log`.
- Mengetik bersama di deskripsi yang sama seperti Google Docs, dan bekerja offline sepenuhnya. Keduanya bukan tujuan rilis ini.
- Penghapusan permanen task dan project yang sudah dihapus lebih dari 7 hari, upload file, 2FA, dan produksi (fase 5).
- Catatan kecil dari review fase 2 yang tidak berhubungan: halaman Tasks menggambar semua baris, batas deskripsi menghitung format, judul yang terlalu panjang dipotong tanpa pesan, dan project hasil duplikat mempertahankan subtask yang tercentang.
