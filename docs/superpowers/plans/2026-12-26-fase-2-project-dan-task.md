# Fase 2: Project dan Task di D1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pemilik workspace bisa membuat dan mengelola project, task, subtask, milestone, view, dan favorit yang tersimpan di D1, dengan tampilan yang tetap berubah seketika.

**Architecture:** Browser memuat semua data lewat satu `bootstrap`, lalu mengirim setiap perubahan sebagai command lewat antrean berurutan. Server menjalankan command dalam satu `db.batch()` yang menulis data, aktivitas, dan `change_log`, lalu membalas versi finalnya. Halaman tetap tertutup sampai semua aksinya tersambung, jadi staging tidak pernah menampilkan fitur setengah jadi.

**Tech Stack:** Yang sudah terpasang: Workers, D1, Hono 5, Drizzle ORM 0.45, Zod 4, `sanitize-html`, Vitest 5, Playwright. Tidak ada paket baru.

**Spec:** [2026-12-25-cloudflare-backend-design.md](../specs/2026-12-25-cloudflare-backend-design.md), terutama bagian 5, 6, 8, 11, 12, dan 14.

## Keputusan yang perlu dicek pemilik proyek

Desain menyerahkan hal-hal ini ke pelaksana, atau belum menyebutnya.

1. **Nomor task mulai dari 1** (`WEB-1`). Prototipe mulai dari 201 supaya tampak ramai.
2. **Membuka task dari daftar tidak mengubah alamat browser**, sama seperti sekarang. Alamat `/<slug>/task/WEB-1` dipakai link salinan, dan membukanya menampilkan project-nya dengan task terbuka.
3. **Pesan setelah membuat task memakai judul**, bukan nomor, karena nomor baru ada setelah server membalas.
4. **Task berulang tidak lagi menghasilkan salinan ganda.** Di prototipe, menandai selesai, membatalkan, lalu menandai selesai lagi membuat dua task lanjutan.
5. **Onboarding menjadi 5 langkah.** Langkah baru: project pertama, dan bisa dilewati.
6. **Dua tab belum saling memperbarui sendiri.** Tab lain baru melihat perubahan setelah dimuat ulang. Itu bagian fase 3.

## Global Constraints

- JavaScript ES modules, UI tanpa framework, satu CLI `cf`, tanpa konfigurasi Wrangler. Teks UI bahasa Inggris.
- Error API berbentuk `{ "error": { "code", "message" } }`, dan `message` boleh tampil apa adanya.
- ID dibuat dengan `crypto.randomUUID()`. Waktu epoch milidetik. Tanggal tanpa jam `YYYY-MM-DD`.
- Semua tulisan command masuk satu `db.batch()`. Tidak ada `transaction`.
- Batas D1: 100 parameter per query dan 2 MB per baris. Daftar ID dikirim sebagai satu parameter JSON lewat `json_each(?)`.
- Setiap query data tim menyaring workspace, dan setiap ID di payload dicek berasal dari workspace yang sama.
- Hanya server yang menentukan nomor task, aktivitas, waktu, task lanjutan, dan task awal template.
- Batas isi, di `shared/limits.js`: judul task dan subtask 250 karakter, nama project, milestone, dan view 80, deskripsi project 2.000, deskripsi task 100.000, catatan subtask 20.000, item per command 500.
- Komentar, file, undangan, berbagi, anggota, tim, dan notifikasi tetap tersembunyi (fase 4 dan 5).
- `S.views`, pencarian terakhir, dan sidebar yang dilipat tetap di `localStorage`. Tidak ada data tim di sana.
- Log tidak memuat judul, deskripsi, atau isi lain dari pengguna.
- Migrasi hanya menambah tabel, supaya kode lama tetap berjalan saat deploy.
- Semua pekerjaan di branch `feat/cloudflare-backend`. **Push ke branch ini langsung memperbarui staging**, jadi push hanya setelah pemilik proyek setuju. Produksi tidak disentuh.
- Sebelum setiap commit: `npm run lint`, `npm run format:check`, `npm test`, `npm run test:e2e`, dan `npm run build` semuanya lulus.

## Review Focus

1. **Balasan server datang saat orang sedang mengetik atau menggeser kartu.** Teks, posisi kursor, dan kartunya tidak boleh hilang. → Task 8
2. **Membatalkan "selesai" pada task berulang**, termasuk lewat Undo massal. Task lanjutannya tidak boleh tertinggal atau menjadi dua. → Task 5 dan 10
3. **Item baru langsung diubah sebelum server membalas, lalu pembuatannya ditolak.** Pengguna melihat satu penjelasan, bukan rentetan error, dan perubahan lain tetap tersimpan. → Task 7
4. **Menempel teks yang terlalu panjang.** Pengguna diberi tahu, dan teksnya tetap ada di layar. → Task 11
5. **Dua tab membuat task bersamaan, atau satu tab mengubah task yang sudah dihapus tab lain.** Nomor tidak pernah kembar, dan pesannya jelas. → Task 3 dan 5

## Struktur file

| File                                                              | Tanggung jawab                                                               |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `shared/vocab.js`                                                 | Status, prioritas, label, warna, ikon, ulangan, estimasi, status project     |
| `shared/limits.js`, `project-key.js`, `templates.js`              | Batas isi, pembuat key project, isi template                                 |
| `worker/db/schema.js`, `migrations/0002_*.sql`                    | Tabel baru                                                                   |
| `worker/access.js`                                                | Aturan hak akses dan pencarian entitas yang boleh disentuh                   |
| `worker/read/entities.js`                                         | Baris D1 menjadi bentuk `S.data`, dipakai bootstrap dan balasan command      |
| `worker/read/bootstrap.js`                                        | Isi `GET /api/w/:slug/bootstrap`                                             |
| `worker/commands/engine.js`                                       | Validasi, idempotensi, `seq`, batch, balasan                                 |
| `worker/commands/{projects,milestones,views,personal}.js`         | Command project, milestone, saved view, favorit                              |
| `worker/commands/{tasks,subtasks}.js`, `task-rules.js`            | Command task dan subtask, aturan murninya                                    |
| `worker/routes/data.js`                                           | Route `bootstrap` dan `commands`                                             |
| `src/sync/queue.js`                                               | Antrean murni: urutan, coba lagi, penolakan. Tidak mengenal DOM              |
| `src/sync/changes.js`                                             | Menerapkan `changes` ke `S.data`                                             |
| `src/sync/save.js`                                                | Menyambungkan antrean ke layar: `mutate`, indikator, sesi habis, tab ditutup |
| `src/sync/text.js`                                                | Menyimpan deskripsi dan catatan dengan jeda                                  |
| `src/shell/idle.js`                                               | Menunda render saat orang mengetik atau menggeser                            |
| `src/actions/milestones.js`                                       | Aksi milestone                                                               |
| `test/worker/data-helpers.js`, `test/worker/commands/*.test.js`   | Pembantu dan tes command                                                     |
| `test/e2e/{projects,tasks,offline,xss}.spec.js`, `test/unit/*.js` | Alur di browser dan fungsi murni                                             |

---

# Bagian A: Server

### Task 1: Kosakata bersama dan tabel

**Files:**

- Create: `shared/vocab.js`, `shared/limits.js`, `shared/project-key.js`, `shared/templates.js`, `migrations/0002_*.sql`, `test/unit/project-key.test.js`
- Modify: `worker/db/schema.js`, `src/core/constants.js`, `src/overlays/modals.js`, `src/actions/actions.js`, `test/worker/schema.test.js`

**Interfaces:**

- Produces:
  - `shared/vocab.js`: `STATUSES`, `PRIOS`, `LABELS`, `PSTAT`, `PCOLORS`, `PICONS` dengan bentuk sekarang, `RECUR_DAYS`, `ESTIMATES`, `VIEW_TYPES`. `src/core/constants.js` mengekspor ulang supaya import lama tetap jalan.
  - `shared/limits.js`: `LIMITS = { title: 250, name: 80, projectDesc: 2000, desc: 100_000, note: 20_000, batch: 500, order: 1000 }`
  - `makeKey(name: string, taken: string[]): string`
  - `TEMPLATES` (id, name, icon, desc, tasks)
  - Tabel Drizzle: `project`, `projectMember`, `milestone`, `task`, `taskKeyAlias`, `taskLabel`, `taskDep`, `subtask`, `savedView`, `favorite`, `projectOrder`, `activity`, `changeLog`

- [ ] **Step 1: Tulis tes yang gagal** di `test/unit/project-key.test.js`

```js
it.each([
  ['Website Redesign', [], 'WR'],
  ['Marketing', [], 'MAR'],
  ['Website Redesign', ['WR'], 'WRX'],
  ['Website Redesign', ['WR', 'WRX'], 'WRXX'],
  ['株式会社', [], 'PRJ'],
])('makes a key for %s next to %j', (name, taken, key) => expect(makeKey(name, taken)).toBe(key));
```

- [ ] **Step 2: Tulis tes yang gagal** di `test/worker/schema.test.js`: key project yang sama ditolak dalam satu workspace dan diterima di workspace lain; key task dan `task_key_alias` unik per workspace; dua baris `change_log` dengan `workspace_id`, `seq`, `ordinal` yang sama ditolak; `task.position` menyimpan `1.5`.

- [ ] **Step 3: Jalankan** `npm test`. Expected: FAIL, modul dan tabel belum ada.

- [ ] **Step 4: Pindahkan kosakata** ke `shared/vocab.js`, `TEMPLATES` ke `shared/templates.js`, dan `makeKey` ke `shared/project-key.js`. Isinya tidak berubah, kecuali `makeKey` menerima daftar key yang terpakai.

- [ ] **Step 5: Tambahkan tabel** ke `worker/db/schema.js` persis dengan kolom di desain bagian 5, ditambah:

| Tabel             | Tambahan                                                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project`         | `created_at`, `task_seq` bawaan 0, `status` bawaan `planning`, `access` bawaan `workspace`, unik (`workspace_id`, `key`)                                                                                             |
| `task`            | `next_task_id` boleh kosong (task lanjutan dari task berulang), `description` bawaan `''`, unik (`workspace_id`, `key`), indeks (`workspace_id`, `deleted_at`) dan (`project_id`)                                    |
| Tabel anak        | `workspace_id` di `project_member`, `milestone`, `task_label`, `task_dep`, `subtask`, `saved_view`, `favorite`, dan `project_order`, dengan indeks, supaya bootstrap menyaring langsung                              |
| Primary key ganda | `project_member` (`project_id`, `member_id`), `task_label` (`task_id`, `label`), `task_dep` (`task_id`, `depends_on_id`), `favorite` (`member_id`, `kind`, `target_id`), `project_order` (`member_id`, `project_id`) |
| `activity`        | Indeks (`workspace_id`, `created_at`)                                                                                                                                                                                |
| `change_log`      | Primary key (`workspace_id`, `seq`, `ordinal`), indeks (`workspace_id`, `command_id`), `op` berisi `put`, `delete`, atau `resync`                                                                                    |

- [ ] **Step 6: Buat migrasi** dengan `npm run db:generate`. Expected: satu file `migrations/0002_*.sql` yang hanya berisi `CREATE TABLE` dan `CREATE INDEX`. Beri nama `0002_projects_and_tasks.sql`, dan samakan namanya di `migrations/meta/_journal.json`.

- [ ] **Step 7: Jalankan** `npm test`. Expected: PASS.

- [ ] **Step 8: Commit** `Add tables for projects and tasks`.

---

### Task 2: Hak akses dan bootstrap

**Files:**

- Create: `worker/access.js`, `worker/read/entities.js`, `worker/read/bootstrap.js`, `worker/routes/data.js`, `test/worker/access.test.js`, `test/worker/bootstrap.test.js`, `test/worker/data-helpers.js`
- Modify: `worker/index.js`, `worker/routes/workspaces.js`, `test/worker/workspaces.test.js`

**Interfaces:**

- Consumes: `membershipsOf(env, userId, ...where)`, `requireUser`, tabel dari Task 1.
- Produces:
  - `effectivePerm({ role, memberId }, project, perm): 'view'|'comment'|'edit'|'full'|null` dan `atLeast(perm, needed): boolean`
  - `requireMembership`, middleware Hono yang mengisi `c.get('membership')` = `{ id, slug, name, color, memberId, role }`, atau 404 `NOT_FOUND`
  - `loadBootstrap(env, membership)` → `{ workspace, members, projects, tasks, savedViews, activity, projOrder, seq }`
  - `readEntities(env, membership, refs: { entity, id, op }[]): Promise<Change[]>` dengan `Change = { entity: 'project'|'task'|'view'|'activity'|'order', id, op: 'put'|'delete', data? }` atau `{ op: 'resync' }`
  - Pembantu tes: `workspaceFor(email)` → `{ cookie, slug, id, memberId }`, `bootstrap(ws)`, dan `insertProject(ws, values?)`, `insertTask(ws, projectId, values?)` yang mengisi baris langsung

Bentuk data mengikuti `S.data`:

| Entitas    | Isi                                                                                                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `project`  | `id, key, name, icon, color, status, team, lead, due, start, fav, members[], desc, milestones[{id,name,date}], archived, archivedAt, access, perm, updatedAt`                                                                                                    |
| `task`     | `id, key, oldKeys[], project, title, status, prevStatus, assignee, priority, due, start, labels[], subtasks[{id,title,done,note,assignee,due}], attachments: [], deps[], desc, estimate, created, updated, completedAt, order, fav, recur, archived, archivedAt` |
| `view`     | `id, project, name, type, filters`                                                                                                                                                                                                                               |
| `activity` | `id, by, verb, task, project, at, extra`                                                                                                                                                                                                                         |

- [ ] **Step 1: Tulis tes yang gagal** di `test/worker/access.test.js`: tabel `it.each` untuk kelima aturan "Akses project" di desain bagian 8. Baris yang wajib ada: lead dengan `perm` `view` → `full`; owner di project `workspace` dengan `perm` `view` → `full`; owner di project `private` tanpa keanggotaan → `null`; guest dengan `perm` `full` → `comment`; member bukan anggota di project `workspace` → `comment`; guest bukan anggota → `null`.

- [ ] **Step 2: Tulis tes yang gagal** di `test/worker/bootstrap.test.js`

```js
it('returns nothing but the workspace when it is new', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const { status, json } = await bootstrap(ws);
  expect(status).toBe(200);
  expect(json).toMatchObject({ projects: [], tasks: [], savedViews: [], activity: [], projOrder: [], seq: 0 });
  expect(json.members).toHaveLength(1);
});
```

Tes lain di file yang sama:

- `leaves out deleted projects, their tasks, deleted tasks and deleted subtasks`
- `leaves out a private project the person is not in`
- `leaves deleted tasks out of deps`
- `sends the 200 newest activities, newest first`
- `answers 404 for a workspace of someone else, the same as for one that does not exist`
- `returns 5,000 tasks with labels and subtasks in one call`

- [ ] **Step 3: Jalankan** `npm test`. Expected: FAIL, route belum ada.

- [ ] **Step 4: Buat `worker/access.js` dan `requireMembership`.** `effectivePerm` fungsi murni. Project terkunci untuk "Request access" menyusul di fase 4, jadi sekarang project tanpa akses tidak dikirim sama sekali.

- [ ] **Step 5: Buat `entities.js` dan `bootstrap.js`.** Semua `SELECT` masuk satu `db.batch()`, termasuk `workspace.seq`, supaya datanya dari satu titik waktu. Bootstrap dan `readEntities` memakai fungsi pengubah bentuk yang sama. Urutan `projOrder`: project tanpa baris `project_order` di depan (terbaru dulu), lalu menurut `position`.

- [ ] **Step 6: Pasang `GET /api/w/:slug/bootstrap`** di `worker/routes/data.js` dan hapus `GET /api/w/:slug` beserta tesnya. Untuk sementara `src/sync/session.js` memanggil alamat baru dan hanya memakai `workspace` dan `members`.

- [ ] **Step 7: Jalankan** `npm test && npm run test:e2e`. Expected: PASS.

- [ ] **Step 8: Commit** `Load a whole workspace in one call`.

---

### Task 3: Mesin command

**Files:**

- Create: `worker/commands/engine.js`, `worker/commands/index.js`, `worker/commands/projects.js`, `test/worker/commands/engine.test.js`
- Modify: `worker/routes/data.js`, `worker/http.js`, `worker/access.js`, `test/worker/data-helpers.js`

**Interfaces:**

- Consumes: `effectivePerm`, `atLeast`, `readEntities`, `makeKey`, `TEMPLATES`, `LIMITS`.
- Produces:
  - `POST /api/w/:slug/commands` dengan `{ id: uuid, type, payload }` → `{ seq, changes }`
  - `defineCommand({ payload: ZodSchema, run: async (ctx, payload) => void })`; `COMMANDS: Record<type, command>` di `worker/commands/index.js`
  - `ctx`: `{ env, db, now, membership, write(...stmts), changed(entity, id, { projectId, op = 'put', onlyMe = false }), log(verb, { taskId, projectId, extra = '' }) }`
  - `runCommand(env, membership, { id, type, payload }): Promise<{ seq, changes }>`
  - Di `worker/access.js`: `findProject(ctx, id, needed)`, `findTasks(ctx, ids, needed)`, `findMember(ctx, id)`. Semuanya melempar 404 `NOT_FOUND` untuk ID yang tidak ada, sudah dihapus, atau milik workspace lain, dan 403 `FORBIDDEN` bila haknya kurang.
  - `insertMany(db, table, rows)` → statement yang masing-masing paling banyak 100 parameter
  - `ProjectCreate` = `{ id, name, desc, icon, color, lead, start, due, template }`, sebagai command pertama
  - Pembantu tes: `cmd(ws, type, payload, id?)` → `{ status, json, payload }`, dan `aProject(ws, values?)` yang membuat payload sah

Cara `seq` menjaga urutan:

1. Baca `workspace.seq` lebih dulu, lalu jalankan `run`, yang hanya membaca dan mengumpulkan statement.
2. Batch berisi statement data, aktivitas, `change_log` dengan `seq + 1`, dan `update workspace set seq = seq + 1`.
3. Jika command lain mendahului, primary key `change_log` menolak seluruh batch. Ulangi dari langkah 1, paling banyak 5 kali, lalu 503 `BUSY`.

- [ ] **Step 1: Tulis tes yang gagal** di `test/worker/commands/engine.test.js`

```js
it('runs a command once, however often it arrives', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const id = crypto.randomUUID();
  const first = await cmd(ws, 'project.create', aProject(ws), id);
  const again = await cmd(ws, 'project.create', first.payload, id);
  expect(again.status).toBe(200);
  expect(again.json).toEqual(first.json);
  expect(await count('project')).toBe(1);
  expect(await count('activity')).toBe(1);
});

it('gives every command its own number when they arrive together', async () => {
  const ws = await workspaceFor('budi@mail.com');
  const all = await Promise.all(['A one', 'B two', 'C three', 'D four'].map(name => cmd(ws, 'project.create', aProject(ws, { name }))));
  expect(all.map(r => r.status)).toEqual([200, 200, 200, 200]);
  expect(all.map(r => r.json.seq).sort()).toEqual([1, 2, 3, 4]);
});
```

Tes lain di file yang sama:

- `saves nothing when one statement fails`: jumlah baris semua tabel dan `seq` tidak berubah
- `answers 400 for an unknown type and for a wrong payload`: `UNKNOWN_COMMAND` dan `INVALID`
- `answers 409 when the id is already used, also by another workspace`: `ID_TAKEN`, bukan 500, karena browser terus mengulang 500
- `answers 404 in someone else's workspace`
- `refuses a body over 1 MB`: 413 `TOO_LARGE`
- `does not write titles to the log when a query fails`

- [ ] **Step 2: Tulis tes yang gagal** untuk `project.create`: pembuat menjadi anggota `full`; key unik dan memakai aturan `makeKey`; `perm_create` mati menolak role `member` dengan 403 dan membiarkan `owner`; project baru berada paling atas di `projOrder`; aktivitas `created project`; template `web` membuat 6 task `WR-1` sampai `WR-6`, yang pertama `todo`, `high`, dan diberikan ke pembuat project, sisanya `backlog`, `medium`, dan tanpa assignee. Task ke-`i` (dari 0) mulai pada `start` + `i` × 5 hari dan jatuh tempo 5 hari setelahnya.

- [ ] **Step 3: Jalankan** `npm test`. Expected: FAIL dengan 404 dari `/commands`.

- [ ] **Step 4: Buat `engine.js`.** Command yang `id`-nya sudah ada di `change_log` workspace itu tidak dijalankan. Balasannya dibaca lagi lewat `readEntities`. Command yang tidak mengubah apa pun membalas `seq` sekarang dan `changes: []`.

- [ ] **Step 5: Buat `project.create`.** Lead harus anggota aktif workspace dan bukan guest. Tanggal template dihitung dari `start`, yang dikirim browser sebagai tanggal hari ini di zona waktu pengguna.

- [ ] **Step 6: Jalankan** `npm test`. Expected: PASS.

- [ ] **Step 7: Commit** `Run every change as one command`.

---

### Task 4: Command project, milestone, view, dan data pribadi

**Files:**

- Create: `worker/commands/milestones.js`, `worker/commands/views.js`, `worker/commands/personal.js`, `test/worker/commands/{projects,milestones,views,personal,foreign-ids}.test.js`
- Modify: `worker/commands/projects.js`, `worker/commands/index.js`

**Interfaces:**

- Consumes: semua dari Task 3.
- Produces:

| Command                                             | Payload                                                                        | Hak                            |
| --------------------------------------------------- | ------------------------------------------------------------------------------ | ------------------------------ |
| `project.update`                                    | `{ id, patch: { name?, desc?, icon?, color?, status?, lead?, start?, due? } }` | `full`                         |
| `project.duplicate`                                 | `{ id, newId, start }`                                                         | `view` + boleh membuat project |
| `project.archive`, `unarchive`, `delete`, `restore` | `{ id }`                                                                       | `full`                         |
| `project.reorder`                                   | `{ order: uuid[] }`                                                            | anggota                        |
| `milestone.create`                                  | `{ id, project, name, date }`                                                  | `edit`                         |
| `milestone.update`                                  | `{ id, patch: { name?, date? } }`                                              | `edit`                         |
| `milestone.delete`                                  | `{ id }`                                                                       | `edit`                         |
| `view.create`                                       | `{ id, project, name, type, filters }`                                         | `edit`                         |
| `view.rename`, `view.delete`                        | `{ id, name }`, `{ id }`                                                       | `edit`                         |
| `favorite.set`                                      | `{ kind: 'task'\|'project', id, on }`                                          | `view`                         |

- [ ] **Step 1: Tulis tes yang gagal** untuk tiap command di atas. Yang wajib dibuktikan:
  - `project.update`: hanya kolom di `patch` yang berubah; tanggal yang tidak ada (`2026-02-30`), warna, ikon, dan status di luar daftar ditolak 400
  - `project.duplicate`: nama `<nama> copy`, key baru, status `planning`; task yang tidak diarsipkan disalin sebagai `todo` dengan nomor dari 1 dan `completedAt` kosong; subtask punya ID baru; `deps` menunjuk ke salinannya, bukan ke task asal; milestone tidak disalin; balasan `resync`
  - `project.delete` lalu `restore`: task, subtask, milestone, dan nomor sama seperti semula; balasan `restore` adalah `resync`; key project yang dihapus tidak dipakai project baru
  - `milestone.*`: balasannya entitas `project`; `create` dengan ID yang baru dihapus berhasil, karena Undo memakainya
  - `favorite.set`: dua kali `on: true` tetap satu baris, dan `change_log.only_member_id` terisi
  - `project.reorder`: ID yang tidak dikenal menghasilkan 404 tanpa menyimpan apa pun

- [ ] **Step 2: Tulis tes yang gagal** di `foreign-ids.test.js`. Budi dan Sari masing-masing punya workspace, project, task, subtask, milestone, dan view.

```js
it('has a case for every command', () => expect(Object.keys(CASES).sort()).toEqual(Object.keys(COMMANDS).sort()));
it.each(Object.keys(COMMANDS))('%s refuses ids from another workspace and changes nothing', async type => {
  for (const payload of CASES[type](mine, theirs)) {
    expect((await cmd(mine, type, payload)).status).toBe(404);
    expect(await everything()).toEqual(before);
  }
});
```

`CASES[type]` mengembalikan satu payload untuk setiap kolom ID command itu, termasuk `lead`, `assignee`, `deps`, dan `project`. `everything()` membaca semua tabel. Command di task berikutnya wajib menambah kasusnya di sini, kalau tidak tes pertama gagal.

- [ ] **Step 3: Jalankan** `npm test`. Expected: FAIL dengan `UNKNOWN_COMMAND`.

- [ ] **Step 4: Buat command-nya.** `filters` divalidasi sebagai array paling banyak 20 `{ f, op: 'is'|'not', v: string[] }`.

- [ ] **Step 5: Jalankan** `npm test`. Expected: PASS.

- [ ] **Step 6: Commit** `Add project, milestone, view and favorite commands`.

---

### Task 5: Membuat dan mengubah task

**Files:**

- Create: `worker/commands/tasks.js`, `worker/commands/task-rules.js`, `test/worker/commands/tasks.test.js`, `test/unit/task-rules.test.js`
- Modify: `worker/commands/index.js`, `test/worker/commands/foreign-ids.test.js`

**Interfaces:**

- Produces:
  - `TaskFields` = `{ title, desc, status, assignee, priority, due, start, labels, deps, estimate, recur, order }`
  - `task.create` = `{ id, project, title, subtasks?: { id, title }[], ...sebagian TaskFields }`
  - `task.update` = `{ id, patch: sebagian TaskFields }`
  - `task.bulkUpdate` = `{ items: { id, patch }[] }`, 1 sampai 500 item. `patch` tiap item boleh berbeda, supaya Undo bisa mengembalikan nilai lama masing-masing
  - `task-rules.js`: `nextDue(due, recur): string`, `activityFor(task, patch, names): { verb, extra }[]`, `needsSpacing(position, neighbours: number[]): boolean`

- [ ] **Step 1: Tulis tes yang gagal** di `test/unit/task-rules.test.js`: `nextDue('2026-12-31', 'Daily')` → `2027-01-01`; `Weekly` +7, `Every 2 weeks` +14, `Monthly` +30; `needsSpacing(1.0000001, [1, 2])` → `true` dan `needsSpacing(1.5, [1, 2])` → `false` dengan batas `1e-6`. `activityFor` menghasilkan teks yang sama dengan `applyPatch` di `src/actions/actions.js:64-110`, kecuali tanggal, yang disimpan sebagai `to 2026-12-31` dan diformat browser. Perubahan `desc` dan `order` tidak menghasilkan aktivitas.

- [ ] **Step 2: Tulis tes yang gagal** di `test/worker/commands/tasks.test.js`

```js
it('never gives two tasks the same number', async () => {
  const { ws, project } = await withProject();
  await Promise.all(Array.from({ length: 4 }, () => cmd(ws, 'task.create', aTask(project))));
  const { json } = await bootstrap(ws);
  expect(json.tasks.map(t => t.key).sort()).toEqual(['WR-1', 'WR-2', 'WR-3', 'WR-4']);
});

it('schedules the next one only once when a repeating task is reopened and completed again', async () => {
  const { ws, task } = await withTask({ recur: 'Weekly', due: '2026-12-28' });
  await cmd(ws, 'task.update', { id: task, patch: { status: 'done' } });
  await cmd(ws, 'task.update', { id: task, patch: { status: 'todo' } });
  await cmd(ws, 'task.update', { id: task, patch: { status: 'done' } });
  const { json } = await bootstrap(ws);
  expect(json.tasks).toHaveLength(2);
  expect(json.tasks.find(t => t.id !== task)).toMatchObject({ status: 'todo', due: '2027-01-04', start: '2027-01-04', recur: 'Weekly' });
});
```

Tes lain di file yang sama:

- `cleans the description`: `<p onclick="x()">a</p><script>b</script>` → `<p>a</p>`
- `keeps the columns that are not in the patch`: dua command untuk `status` dan `due` sama-sama tersimpan
- `sets completedAt and prevStatus when done, and clears completedAt when reopened`
- `writes one activity for every changed field and none for the same value`
- `the next task has unchecked subtasks with new ids`
- `refuses a title of 251 characters, a description over 100,000 and 501 items`
- `answers 404 for a deleted task`: pesannya `That task was deleted or you no longer have access to it.`
- `updates 500 tasks in one command`
- `spaces a column out again when two cards get too close`: setelah `needsSpacing`, `position` status itu menjadi 1, 2, 3, … dengan urutan tetap, dan semua task yang berubah ada di `changes`

- [ ] **Step 3: Jalankan** `npm test`. Expected: FAIL.

- [ ] **Step 4: Buat command-nya.** `deps` tidak boleh menunjuk ke dirinya sendiri. Tanpa `order`, task baru mendapat `max(position) + 1` di workspace. Task lanjutan dicatat di `next_task_id`, dan yang baru hanya dibuat jika kolom itu kosong atau task-nya sudah dihapus.

- [ ] **Step 5: Tambahkan kasusnya** ke `foreign-ids.test.js`, lalu jalankan `npm test`. Expected: PASS.

- [ ] **Step 6: Commit** `Create and change tasks on the server`.

---

### Task 6: Memindah, menyalin, mengarsipkan, menghapus, dan subtask

**Files:**

- Create: `worker/commands/subtasks.js`, `test/worker/commands/{task-lifecycle,subtasks}.test.js`
- Modify: `worker/commands/tasks.js`, `worker/commands/index.js`, `test/worker/commands/foreign-ids.test.js`

**Interfaces:**

- Produces:

| Command                                          | Payload                                                    |
| ------------------------------------------------ | ---------------------------------------------------------- |
| `task.move`                                      | `{ id, project }`, hak `edit` di kedua project             |
| `task.duplicate`                                 | `{ id, newId, subtaskIds: uuid[] }`                        |
| `task.archive`, `unarchive`, `delete`, `restore` | `{ ids: uuid[] }`, 1 sampai 500                            |
| `subtask.create`                                 | `{ id, task, title }`                                      |
| `subtask.update`                                 | `{ id, patch: { title?, done?, note?, assignee?, due? } }` |
| `subtask.delete`, `subtask.restore`              | `{ id }`                                                   |
| `subtask.promote`                                | `{ id, newId }`                                            |

- [ ] **Step 1: Tulis tes yang gagal** di `task-lifecycle.test.js`

```js
it('gives a moved task its old number back when it returns', async () => {
  const { ws, web, mob, task } = await withTwoProjects(); // the task is WR-1
  await cmd(ws, 'task.move', { id: task, project: mob });
  expect(await only(ws, task)).toMatchObject({ key: 'MA-1', oldKeys: ['WR-1'] });
  await cmd(ws, 'task.create', aTask(web));
  await cmd(ws, 'task.move', { id: task, project: web });
  expect(await only(ws, task)).toMatchObject({ key: 'WR-1', oldKeys: ['MA-1'] });
  expect((await bootstrap(ws)).json.tasks.map(t => t.key).sort()).toEqual(['WR-1', 'WR-2']);
});
```

Tes lain:

- `a copy has its own number, subtasks with the ids that were sent, and " (copy)" in the title`; favorit tidak ikut, dan jumlah `subtaskIds` yang tidak cocok ditolak 400
- `deleting hides the task everywhere and restoring brings back subtasks, labels and deps`; task yang bergantung padanya ikut di `changes`
- `archiving keeps the task and marks it`, dengan aktivitas `archived` dan `restored`
- `deletes 500 tasks in one command`

- [ ] **Step 2: Tulis tes yang gagal** di `subtasks.test.js`: subtask baru berada paling bawah; menyelesaikannya mencatat `completed subtask on`; catatan disimpan sebagai teks biasa; `delete` lalu `restore` mengembalikan ke posisi semula; `promote` membuat task dengan judul, tenggat, catatan sebagai `<p>`, label dan prioritas induk, assignee subtask atau induknya, status `done` bila sudah selesai, lalu menghapus subtask itu dan mencatat `converted a subtask of` / `into WR-2`. Judul sepanjang batas tetap berhasil dipromosikan. Balasan semua command subtask adalah entitas `task` induknya.

- [ ] **Step 3: Jalankan** `npm test`. Expected: FAIL.

- [ ] **Step 4: Buat command-nya**, tambahkan kasusnya ke `foreign-ids.test.js`, lalu jalankan `npm test`. Expected: PASS.

- [ ] **Step 5: Commit** `Move, copy, archive and delete tasks`.

---

# Bagian B: Sinkronisasi di browser

### Task 7: Antrean dan penerapan perubahan

**Files:**

- Create: `src/sync/queue.js`, `src/sync/changes.js`, `test/unit/queue.test.js`, `test/unit/changes.test.js`

**Interfaces:**

- Consumes: bentuk `{ seq, changes }` dari Task 3.
- Produces:
  - `createQueue({ send, wait, onIdle, onState, onRejected, onExpired })` → `{ push(slug, command): Promise<{ ok, changes }>, retryNow(), resume(), clear(), size }`
    - `command` = `{ type, payload }` atau fungsi yang mengembalikannya (atau `null` untuk batal). Fungsi dipanggil sekali, tepat sebelum pengiriman pertama, supaya Undo bisa memakai hasil command sebelumnya
    - `onState('ok'|'offline'|'server')`, `onRejected(message)`, `onExpired()`, `onIdle({ slug, seq, changes, reload })`
  - `applyChanges(data, changes)`: mengubah `S.data`, mengembalikan `true` bila ada `resync`

- [ ] **Step 1: Tulis tes yang gagal** di `test/unit/queue.test.js` dengan `send` dan `wait` tiruan

```js
it('says once why it failed, and still sends the rest', async () => {
  send.mockRejectedValueOnce(new ApiFailure(400, 'INVALID', 'Use at most 250 characters'));
  send.mockRejectedValueOnce(new ApiFailure(404, 'NOT_FOUND', 'That task was deleted.'));
  send.mockResolvedValueOnce({ seq: 5, changes: [] });
  await Promise.all([queue.push('kopi', create), queue.push('kopi', updateOfIt), queue.push('kopi', other)]);
  expect(onRejected.mock.calls).toEqual([['Use at most 250 characters']]);
  expect(send).toHaveBeenCalledTimes(3);
  expect(onIdle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ slug: 'kopi', reload: true }));
});
```

Tes lain:

- `sends one at a time, in order`
- `tries again with the same id after 1, 2, 4, 8, 16 and then every 30 seconds`: untuk status 0, 408, 429, dan 5xx; `retryAfter` dipakai bila ada
- `retryNow skips the wait`
- `holds the changes until nothing is waiting, then hands them over in order`
- `stops at 401, keeps everything and continues with the same id after resume`
- `builds a function command right before sending, and only once`
- `keeps the workspace a command was made in`: perubahan untuk slug lain dilaporkan terpisah

- [ ] **Step 2: Tulis tes yang gagal** di `test/unit/changes.test.js`: `put` menambah atau mengganti item dengan ID sama; `delete` pada ID yang tidak ada tidak error; menghapus project juga membuang task dan view-nya; `order` mengganti `projOrder`; aktivitas masuk terbaru dulu dan dipotong di 200.

- [ ] **Step 3: Jalankan** `npm test`. Expected: FAIL.

- [ ] **Step 4: Buat kedua modul.** Tidak satu pun mengimpor DOM atau `S`. Setelah penolakan, pesan berikutnya ditahan sampai antrean kosong, lalu `reload: true` membuat layar memuat ulang bootstrap. Dengan begitu perubahan lain yang masih menunggu tidak hilang dari layar.

- [ ] **Step 5: Jalankan** `npm test`. Expected: PASS.

- [ ] **Step 6: Commit** `Queue changes in the browser`.

---

### Task 8: Sesi, `mutate`, dan indikator

**Files:**

- Create: `src/sync/save.js`, `src/shell/idle.js`, `test/unit/save.test.js`, `test/unit/idle.test.js`
- Modify: `src/sync/session.js`, `src/ui/toast.js`, `src/core/store.js`, `src/shell/layout.js`, `src/shell/boot.js`, `src/actions/{account,auth,actions}.js`, `src/overlays/popovers.js`, `test/unit/session.test.js`, `test/fixtures/seed.js`

**Interfaces:**

- Consumes: `createQueue`, `applyChanges`, `GET /bootstrap`.
- Produces:
  - `mutate(fn, command)` di `src/ui/toast.js` → `{ done: Promise<{ ok, changes }> }`. `command` boleh satu atau array. `fn` mengubah `S.data`, lalu layar dirender seketika
  - `undoToast(message, fn, command)`: toast dengan tombol Undo yang memanggil `mutate(fn, command)`
  - `sendQuietly(command)`: masuk antrean tanpa render
  - `unsaved(): boolean`, `flushAll(ms = 5000): Promise<boolean>`
  - `renderWhenIdle()` dan `busy(activeElement, dragging)` di `src/shell/idle.js`
  - `S.ui.saving`: `'ok'`, `'offline'`, atau `'server'`, menggantikan `S.ui.offline`

- [ ] **Step 1: Tulis tes yang gagal** di `test/unit/idle.test.js`: `busy` bernilai `true` untuk deskripsi yang sedang fokus, input teks yang isinya berbeda dari `defaultValue`, dan saat kartu digeser; `false` untuk input kosong, input yang belum diubah, checkbox, dan tombol.

- [ ] **Step 2: Tulis tes yang gagal** di `session.test.js` dan `save.test.js`:
  - `fills projects, tasks, views and activity from the server`, dan `localStorage` hanya berisi `views`, `collapsed`, dan `recent`
  - `mutate shows the change before the server answers`
  - `loads the workspace again after a rejection`
  - `goes on with waiting changes when the same person signs in again, and drops them for someone else`
  - `ignores an answer for a workspace that is no longer open`

- [ ] **Step 3: Jalankan** `npm test`. Expected: FAIL.

- [ ] **Step 4: Sambungkan bootstrap** ke `loadSession`. `canSee(p)` menjadi `Boolean(p)`, karena server hanya mengirim yang boleh dilihat, dan `p.private` diganti `p.access === 'private'`. `recentSearches` pindah ke penyimpanan perangkat yang sama dengan `S.views`.

- [ ] **Step 5: Buat `save.js` dan `idle.js`.** `renderWhenIdle` menunggu `focusout`, `dragend`, atau `pointerup`. Balasan server selalu merender lewat fungsi ini. `sendQuietly` dan `mutate` memakai antrean yang sama.

- [ ] **Step 6: Ganti bar offline.** `'offline'`: `You're offline. Your changes will be saved when you're back online.` `'server'`: `We can't save right now. We'll keep trying.` Tombolnya `Try again` dan memanggil `retryNow()`. Event `online` juga memanggilnya. Hapus simulasi offline (`toggleOffline`) dan menunya.

- [ ] **Step 7: Lindungi perubahan yang belum terkirim.** `beforeunload` memperingatkan bila `unsaved()`. Sign out memanggil `flushAll()` dulu, dan bila gagal menampilkan konfirmasi `Some changes aren't saved yet` dengan tombol `Sign out anyway`.

- [ ] **Step 8: Jalankan** `npm test && npm run test:e2e`. Expected: PASS.

- [ ] **Step 9: Commit** `Save changes through the queue`.

---

### Task 9: Aksi project, view, dan favorit

**Files:**

- Create: `test/unit/actions-projects.test.js`
- Modify: `src/actions/actions.js`, `src/actions/drag-drop.js`, `src/overlays/modals.js`, `src/pages/projects.js`

**Interfaces:**

- Consumes: `mutate`, `undoToast`, command dari Task 3 dan 4, `makeKey`.
- Produces: `createProject(form): { project, sent }`. Project sementara langsung tampil dengan key dari `makeKey`.

- [ ] **Step 1: Tulis tes yang gagal** dengan antrean tiruan. Tabel `it.each` berisi aksi, command yang diharapkan, dan command Undo-nya:

| Aksi                                      | Command                             | Undo                |
| ----------------------------------------- | ----------------------------------- | ------------------- |
| `submitProject` baru / edit               | `project.create` / `project.update` | —                   |
| `popPick` untuk status project            | `project.update`                    | —                   |
| `dupProject`                              | `project.duplicate`                 | —                   |
| `archiveProject` / `restoreProject`       | `project.archive` / `unarchive`     | `project.unarchive` |
| `delProject`                              | `project.delete`                    | `project.restore`   |
| `projUp`, `projDown`, geser project       | `project.reorder`                   | —                   |
| `toggleFavProj`, `toggleFavTask`          | `favorite.set`                      | —                   |
| `saveViewSubmit`, `renameView`, `delView` | `view.create`, `rename`, `delete`   | —                   |

Tambahan: `project.update` hanya berisi kolom yang berubah, dan bila server memberi key lain, alamat browser ikut diganti tanpa menambah riwayat.

- [ ] **Step 2: Jalankan** `npm test`. Expected: FAIL.

- [ ] **Step 3: Pindahkan aksinya.** ID baru memakai `crypto.randomUUID()`. Kolom Team di dialog project hanya tampil bila `routeReady('teams')`. Input nama memakai `maxlength` dari `LIMITS`. Urutan "recent" di halaman Projects memakai waktu terbaru dari `updatedAt` project dan `updated` task-nya, menggantikan `p.last`.

- [ ] **Step 4: Jalankan** `npm test`. Expected: PASS.

- [ ] **Step 5: Commit** `Save projects, views and favorites`.

---

### Task 10: Aksi task dan subtask

**Files:**

- Create: `test/unit/actions-tasks.test.js`
- Modify: `src/actions/{actions,archive,subtasks,drag-drop}.js`, `src/components/task-list.js`, `src/overlays/drawer.js`, `src/core/store.js`

**Interfaces:**

- Consumes: `mutate`, `undoToast`, command dari Task 5 dan 6.
- Produces: `updateTask(id, patch)` dan `updateTasks(items)` sebagai satu-satunya jalan mengubah kolom task; `actText(activity): string` di `src/components/task-list.js`; `chunked(ids, make)` yang memecah lebih dari 500 item menjadi beberapa command.

- [ ] **Step 1: Tulis tes yang gagal**

```js
it('Undo of "mark all done" also removes the next repeating task', async () => {
  // Three tasks in the column, one of them repeats weekly.
  A.colDoneAll(column('todo'));
  answer({ changes: [{ entity: 'task', id: 'next-1', op: 'put', data: { id: 'next-1' } }, ...threeDone] });
  await clickUndo();
  expect(sent().slice(1)).toEqual([
    { type: 'task.bulkUpdate', payload: { items: ids.map(id => ({ id, patch: { status: 'todo' } })) } },
    { type: 'task.delete', payload: { ids: ['next-1'] } },
  ]);
});
```

Lalu tabel `it.each` seperti di Task 9:

| Aksi                                                                                 | Command                                       | Undo                                              |
| ------------------------------------------------------------------------------------ | --------------------------------------------- | ------------------------------------------------- |
| `submitTask` baru, `commitComposer`                                                  | `task.create`                                 | —                                                 |
| `submitTask` edit, `popPick`, `commitTitle`, geser kartu, kalender, dan bar timeline | `task.update`; ganti project juga `task.move` | —                                                 |
| `toggleDone`                                                                         | `task.update`                                 | `task.update` ke status lama, hapus task lanjutan |
| `bulkSet`, `colDoneAll`, `colSortPrio`                                               | `task.bulkUpdate`                             | hanya `colDoneAll`, seperti tes di atas           |
| `dupTask`                                                                            | `task.duplicate`                              | —                                                 |
| `archiveTask`, `colArchive`                                                          | `task.archive`                                | `task.unarchive`                                  |
| `restoreTask`                                                                        | `task.unarchive`                              | —                                                 |
| `delTask`, `bulkDelete`                                                              | `task.delete`                                 | `task.restore`                                    |
| `purgeTask`                                                                          | `task.delete`                                 | —                                                 |
| `addSub`, `toggleSub`, `commitSubTitle`, `popPick` subtask                           | `subtask.create`, `update`                    | —                                                 |
| `rmSub`, `promoteSub`                                                                | `subtask.delete`, `subtask.promote`           | `subtask.restore` untuk `rmSub`                   |

Tambahan: task baru menampilkan `WR` tanpa nomor sampai dibalas; `copyLink` pada task itu menampilkan `Still saving. Try again in a moment.`; memilih 501 task mengirim dua command; `actText` memformat tanggal hanya untuk verb `changed due date of` dan `changed start date of`, jadi judul yang berisi tanggal tidak berubah.

- [ ] **Step 2: Jalankan** `npm test`. Expected: FAIL.

- [ ] **Step 3: Pindahkan aksinya.** Geser baris ke grup project lain mengirim `task.move`, lalu `task.update` untuk urutannya. Pesan sukses memakai judul: `Created “Judul” in Nama Project`, `Converted “Judul” to a task`. Info `Next “…” scheduled for …` muncul dari balasan server. Menghapus subtask sekarang juga mendapat toast dengan Undo.

- [ ] **Step 4: Hapus sisa cara lama.** `snapshot`, `restore`, `logAct`, dan `nextKey` hilang. Kode komentar, file, tim, dan anggota yang masih memakainya diubah agar tidak mengimpor apa pun yang dihapus, dan tetap tersembunyi sampai fase 4 dan 5.

Run: `grep -rnE "snapshot\(|restore\(snap|logAct\(|nextKey\(" src`. Expected: tidak ada hasil.

- [ ] **Step 5: Jalankan** `npm test && npm run build`. Expected: PASS.

- [ ] **Step 6: Commit** `Save tasks and subtasks`.

---

### Task 11: Deskripsi dan catatan

**Files:**

- Create: `src/sync/text.js`, `test/unit/text.test.js`
- Modify: `src/actions/{actions,subtasks}.js`, `src/overlays/drawer.js`, `src/sync/{save,changes}.js`

**Interfaces:**

- Consumes: `sendQuietly`, `LIMITS`.
- Produces: `typed(kind: 'task'|'subtask', id, value)`, `flushText()`, `dirtyText(id): boolean`.

- [ ] **Step 1: Tulis tes yang gagal** dengan timer tiruan:
  - `saves once, 1 second after the last key`
  - `saves right away on blur, on closing the drawer, on opening another task and on sign-out`
  - `keeps what is being typed when an answer for the same task arrives`
  - `counts text that is still waiting as unsaved`
  - `does not send a description over 100,000 characters and says so`: `This description is too long to save. Shorten it to keep your changes.` muncul sekali, teks tetap di editor, dan `unsaved()` bernilai `true`

- [ ] **Step 2: Jalankan** `npm test`. Expected: FAIL.

- [ ] **Step 3: Buat `text.js`** dan ganti kedua handler deskripsi (`input` dan tombol format) serta `IN.subNote`. `applyChanges` dilewati untuk `desc` atau `note` yang masih kotor. `textarea` catatan dan semua input judul memakai `maxlength` dari `LIMITS`.

- [ ] **Step 4: Jalankan** `npm test`. Expected: PASS.

- [ ] **Step 5: Commit** `Save descriptions while typing`.

---

# Bagian C: Membuka halaman

### Task 12: Halaman project dan task terbuka, sisanya tersembunyi

**Files:**

- Create: `test/e2e/projects.spec.js`, `test/e2e/tasks.spec.js`
- Modify: `src/core/features.js`, `src/shell/{address,boot,layout}.js`, `src/overlays/{drawer,modals,popovers,palette,context-menu}.js`, `src/pages/{home,overview,project,projects,search,activity,settings}.js`, `src/views/{board,project-overview,table}.js`, `src/actions/{keyboard,actions}.js`, `test/unit/{features,routes,boot}.test.js`, `test/e2e/helpers.js`

**Interfaces:**

- Produces:
  - `routeReady` bernilai `true` juga untuk `mytasks, favorites, search, overview, projects, project, task, tasks, calendar, timeline, activity, archive`; `settingReady('projects')` bernilai `true`
  - `partReady(name)` untuk `comments`, `files`, `share`, `invite`, `teams`, `members`, semuanya `false`
  - `pageAt` untuk `/task/<KEY>` → `{ route: 'project', params: { id, tab }, drawer: taskId }`, mencari di `key` lalu `oldKeys`, tanpa membedakan huruf besar
  - Pembantu e2e: `workspaceWith(page, request, { projects, tasks })`, yang mengisi lewat API

Yang disembunyikan dengan `partReady`:

| Tempat                      | Bagian                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| Drawer dan dialog task      | Attachments dan tab Comments; tab Activity menjadi satu-satunya                                        |
| Halaman project             | Tab Files, avatar anggota, tombol Add member dan Share, baris Team dan Members di Details              |
| Sidebar dan menu klik kanan | Files, Share                                                                                           |
| Home dan Overview workspace | Invite member, kartu Members, beban kerja per anggota                                                  |
| Search, palette, Activity   | Kategori People, Files, Comments, dan filter Comments; placeholder menjadi `Search tasks and projects` |
| Baris dan kartu task        | Jumlah komentar dan lampiran                                                                           |

- [ ] **Step 1: Ubah `features.test.js`** sesuai daftar di atas, dan tambahkan tes `pageAt` untuk key sekarang, key lama, huruf kecil, dan key yang tidak ada (→ halaman "not found").

- [ ] **Step 2: Tulis tes e2e yang gagal** di `projects.spec.js`: membuat project dari template, muat ulang, dan semuanya masih ada; ganti nama, arsipkan, Undo, hapus, Undo; menggeser urutan sidebar bertahan setelah muat ulang; saved view bertahan; tidak ada tombol yang mengarah ke fitur tersembunyi (setiap `[data-r]` yang tampil di semua halaman lolos `routeReady`).

- [ ] **Step 3: Tulis tes e2e yang gagal** di `tasks.spec.js`: membuat task dari papan menampilkan `WR-1`; menggeser kartu ke Done bertahan setelah muat ulang; mengubah tenggat, label, dan assignee; subtask dari tambah sampai jadi task; hapus massal lalu Undo; mengetik di composer saat balasan ditahan 1 detik tidak menghilangkan teks; link salinan membuka task di tab baru, juga setelah task pindah project.

- [ ] **Step 4: Jalankan** `npm test && npm run test:e2e`. Expected: FAIL, halaman masih "not found".

- [ ] **Step 5: Buka halamannya dan pasang `partReady`.** Menutup task yang dibuka lewat `/task/<KEY>` mengganti alamat ke project-nya. `linkTo('task', { key })` dipakai `copyLink`. Home tanpa project menampilkan tombol `Create project`.

- [ ] **Step 6: Jalankan** `npm test && npm run test:e2e`. Expected: PASS.

- [ ] **Step 7: Commit** `Open the project and task pages`.

---

### Task 13: Milestone dan project pertama

**Files:**

- Create: `src/actions/milestones.js`, `test/e2e/milestones.spec.js`
- Modify: `src/views/project-overview.js`, `src/overlays/modals.js`, `src/main.js`, `src/pages/auth.js`, `src/actions/onboarding.js`, `src/core/store.js`, `test/e2e/onboarding.spec.js`

**Interfaces:**

- Consumes: `milestone.create/update/delete`, `project.create`, `createWorkspace(body)` yang mengembalikan `memberId`.
- Produces: `modalHtml({ type: 'milestone', project, id? })`.

- [ ] **Step 1: Tulis tes e2e yang gagal** di `milestones.spec.js`: tambah milestone, muat ulang, dan ia tampil di Overview project serta di Timeline; ganti nama dan tanggal; hapus lalu Undo; nama kosong menampilkan `Name the milestone`; tanggal kosong menampilkan `Pick a date`.

- [ ] **Step 2: Ubah `onboarding.spec.js`.** Setelah workspace dibuat, `Step 4 of 5` bertanya `What's your first project?`. Mengisi nama dan template membuat project itu dan tampil di Home. `Skip for now` melanjutkan tanpa project. Bila pembuatannya gagal, orangnya tetap di langkah ini dengan pesan dan bisa mencoba lagi, dan mencoba lagi tidak membuat dua project.

- [ ] **Step 3: Jalankan** `npm run test:e2e`. Expected: FAIL.

- [ ] **Step 4: Buat UI milestone.** Panel Milestones mendapat tombol `Add` di judulnya. Klik satu baris membuka dialog yang sama dengan nama, tanggal, dan tombol `Delete`. Urutannya menurut tanggal.

- [ ] **Step 5: Tambahkan langkah onboarding.** Pilihan template mengikuti jawaban langkah pertama: `product` → `product`, `design` → `design`, `marketing` → `mkt`, `engineering` → `software`, `personal` → `personal`, `other` → `blank`. ID command dan ID project dibuat sekali per langkah, jadi pengiriman ulang tetap satu project. `N` menjadi 5.

- [ ] **Step 6: Jalankan** `npm test && npm run test:e2e`. Expected: PASS.

- [ ] **Step 7: Commit** `Add milestones and the first project step`.

---

### Task 14: Pemeriksaan XSS

**Files:**

- Create: `test/unit/xss.test.js`, `test/e2e/xss.spec.js`
- Modify: file yang ditemukan tes, paling sedikit `src/ui/helpers.js`, `src/overlays/{modals,popovers,drawer}.js`, `src/pages/{members,projects}.js`, `src/views/project-overview.js`

**Interfaces:**

- Consumes: `test/fixtures/seed.js`, `renderPage()`, `popHtml()`, `modalHtml()`, `drawerHtml()`, `ctxMenu()`.

- [ ] **Step 1: Tulis tes yang gagal** di `test/unit/xss.test.js`. Setiap teks milik pengguna di data contoh diganti `"><img src=x onerror=boom>`: nama workspace, orang, jabatan, email, tim, project, task, subtask, catatan, milestone, view, label file, komentar, nama yang memberi reaksi, pencarian, dan aktivitas. Deskripsi task tidak diganti, karena server yang membersihkannya.

```js
it.each(EVERY_PAGE)('%s escapes what people typed', (route, params) => {
  Object.assign(S.ui, { route, params });
  expect(renderPage()).not.toMatch(/<img src=x/);
});
```

`EVERY_PAGE` berisi semua route dan semua tab project, **termasuk halaman yang masih tersembunyi**, dengan `routeReady` dan `partReady` dipaksa `true`. Tabel yang sama dibuat untuk setiap jenis popover, dialog, menu klik kanan, dan drawer.

- [ ] **Step 2: Jalankan** `npm test`. Expected: FAIL. Yang sudah terlihat saat membaca kode: nama tim (`members.js`, `modals.js`, `project-overview.js`, `projects.js`), nama pemberi reaksi di `drawer.js`, judul dialog `prompt` di `modals.js`, dan inisial di `av()`.

- [ ] **Step 3: Perbaiki setiap temuan** dengan `esc()` di tempat nilainya masuk ke HTML. Jangan meng-escape saat menyimpan.

- [ ] **Step 4: Tulis `test/e2e/xss.spec.js`.** Isi project, task, subtask, milestone, dan view dengan teks jahat itu, serta deskripsi `<img src=x onerror="window.__xss=1"><a href="javascript:window.__xss=1">x</a>` lewat API. Buka setiap halaman yang siap. Expected: `window.__xss` tidak terdefinisi, tidak ada `img[src="x"]`, dan tidak ada link `javascript:`.

- [ ] **Step 5: Jalankan** `npm test && npm run test:e2e`. Expected: PASS.

- [ ] **Step 6: Commit** `Escape everything people can type`.

---

### Task 15: Gangguan jaringan, dokumentasi, dan staging

**Files:**

- Create: `test/e2e/offline.spec.js`
- Modify: `README.md`, `docs/deploy.md`, dokumen ini

- [ ] **Step 1: Tulis tes e2e** di `offline.spec.js`. Tes ini memeriksa gabungan Task 7, 8, dan 11, jadi boleh langsung lulus:
  - Offline, ubah tiga task: ketiganya langsung tampil dan bar offline muncul. Online lagi: bar hilang, dan muat ulang menampilkan ketiganya
  - Server menerima command, tetapi balasannya diputus: setelah dicoba lagi, hanya ada satu task
  - Command ditolak: toast menampilkan alasannya, dan layar kembali ke data server
  - Sesi dicabut saat ada perubahan: login muncul, dan setelah masuk lagi perubahannya tersimpan
  - Menutup tab dengan antrean berisi memunculkan peringatan browser
  - Setelah semua itu, `localStorage` tidak berisi nama project atau judul task

- [ ] **Step 2: Jalankan semua pemeriksaan.** Bila ada yang gagal, perbaiki di modul pemiliknya dengan tes yang gagal lebih dulu.

- [ ] **Step 3: Ukur bootstrap** dengan 5.000 task di database lokal. Catat ukuran dan waktunya di sini. Bila lebih dari 2 detik, laporkan sebelum rilis.

  Hasil 26 Desember 2026, di komputer lokal, dengan 5.000 task, 10.000 subtask, dan deskripsi sekitar 330 huruf: 62–73 ms dan 5,0 MB sebelum kompresi. Di staging waktunya bergantung pada jaringan. Halaman Tasks yang menampilkan kelima ribunya sekaligus terbuka dalam 2,5 detik dan digambar ulang dalam 0,7 detik; board berisi 1.000 task terbuka dalam 1,2 detik.

- [ ] **Step 4: Perbarui `README.md`**: apa yang tersimpan di mana, dan cara menambah command baru. Commit `Test lost connections and document commands`.

- [ ] **Step 5: Minta review** seluruh perubahan fase ini oleh pembaca baru, lalu perbaiki temuan yang penting.

- [ ] **Step 6: Minta izin pemilik proyek untuk push.** Push menjalankan tes, migrasi `0002`, dan deploy staging. Expected: workflow hijau dan smoke test lulus.

- [ ] **Step 7: Uji terima di staging bersama pemilik proyek:**
  1. Buat project dari template, lalu muat ulang
  2. Geser kartu, ubah tenggat, dan tulis deskripsi, lalu buka di perangkat lain: semuanya sama
  3. Hapus task, lalu Undo
  4. Tambah milestone, dan lihat di Timeline
  5. Matikan Wi-Fi, ubah satu task, nyalakan lagi: perubahannya tersimpan

---

## Tidak termasuk fase ini

- Perubahan yang muncul sendiri di tab atau perangkat lain, `/changes`, dan status online (fase 3).
- Undangan, peran, berbagi project, project terkunci, tim, komentar, dan notifikasi (fase 4). `effectivePerm` sudah lengkap, tetapi otomatis menambahkan assignee ke project menunggu fase 4, karena sekarang tiap workspace hanya berisi satu orang.
- Upload file, 2FA, penghapusan permanen setelah 7 hari, dan produksi (fase 5). Sampai saat itu data yang dihapus tetap ada di database dengan tanda terhapus.
- Sisa fase 1: login Google, dan email untuk orang yang mendaftar dengan alamat yang sudah punya akun.
