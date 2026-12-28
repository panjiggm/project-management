# Fase 0–1: Fondasi Cloudflare dan Akun — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Orang yang diizinkan bisa mendaftar, memverifikasi email, login, dan masuk ke workspace kosong miliknya di staging Cloudflare.

**Architecture:** Satu Worker menyajikan hasil build Vite dan API Hono di `/api/*`. Better Auth menyimpan akun dan sesi di D1 lewat Drizzle. Fase 0 membuktikan setiap bagian berisiko di staging, lalu ada gerbang keputusan sebelum fase 1.

**Tech Stack:** Workers, D1, Durable Objects, Email Service, `cf` 1.4, `@cloudflare/vite-plugin` 2.2, Hono 5, Better Auth 1.7, Drizzle ORM 0.45, Zod 4, Vitest 5 dengan `@cloudflare/vitest-plugin`, Playwright.

**Spec:** [2026-12-25-cloudflare-backend-design.md](../specs/2026-12-25-cloudflare-backend-design.md)

## Peta seluruh fase

Rencana ini hanya merinci fase 0 dan 1. Setiap fase berikutnya mendapat rencana sendiri saat gilirannya tiba, karena hasil fase 0 bisa mengubah desain.

| Rencana                    | Isi                                                                    | Bergantung pada |
| -------------------------- | ---------------------------------------------------------------------- | --------------- |
| **Fase 0–1 (dokumen ini)** | Worker, D1, login, onboarding, URL sungguhan                           | —               |
| Fase 2                     | Project, task, subtask, milestone, command, Undo baru, pemeriksaan XSS | Fase 1          |
| Fase 3                     | Realtime dan aturan bentrokan                                          | Fase 2          |
| Fase 4                     | Undangan, peran, akses project, komentar, notifikasi                   | Fase 3          |
| Fase 5                     | File R2, 2FA, cron pembersihan, produksi                               | Fase 4          |

## Global Constraints

- JavaScript ES modules. TypeScript hanya untuk `cloudflare.config.ts` dan skema hasil generator Better Auth. UI tetap tanpa framework.
- Node `^20.19.0 || ^22.13.0 || >=24`. CI memakai Node 22.
- Satu CLI: `cf`. Jangan menambah file konfigurasi Wrangler.
- `compatibilityDate` adalah `2026-12-01`, sehingga kompatibilitas Node.js sudah aktif bawaan.
- Nama binding: `DB`, `EMAIL`, `ROOMS`. Variabel: `APP_ENV` (`development`, `test`, `staging`, `production`), `APP_URL`, `EMAIL_FROM`, `SIGNUP_MODE` (`restricted`, `open`). Secret: `BETTER_AUTH_SECRET`, `SIGNUP_ALLOWLIST`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`.
- Alamat: produksi `https://projects.assistlabs.co`, staging `https://projects-staging.assistlabs.co`, pengirim email `noreply@projects.assistlabs.co`. Domain `assistlabs.co` sudah ada di Cloudflare.
- `SIGNUP_ALLOWLIST` berisi alamat email orang, jadi disimpan sebagai secret dan tidak pernah masuk repo.
- Semua error API berbentuk `{ "error": { "code": "KODE", "message": "Kalimat untuk pengguna" } }`.
- Teks UI tetap bahasa Inggris, mengikuti app.
- Password minimal 10 karakter dan berisi angka atau simbol (`/[0-9\W]/`).
- Link verifikasi berlaku 24 jam, link reset 1 jam, sesi 30 hari.
- Opsi `transaction` pada adapter Drizzle tidak dinyalakan. Penulisan banyak tabel memakai `db.batch()`.
- Log tidak memuat token, password, atau isi email, kecuali di mode `development` lokal.
- Semua pekerjaan ada di branch `feat/cloudflare-backend`. `main` tetap berisi prototipe sampai fase 5.
- Sebelum setiap commit: `npm run lint && npm run format:check && npm test && npm run build`.

## Review Focus

1. **Email beda huruf besar atau spasi** (`Budi@Mail.com`) harus dianggap sama dengan `budi@mail.com` di daftar izin. → Task 5
2. **Link verifikasi atau reset yang kedaluwarsa atau diklik dua kali** harus menampilkan layar dengan tombol kirim ulang, bukan halaman error mentah. → Task 12
3. **Nama workspace tanpa huruf Latin** (`株式会社`) menghasilkan slug kosong. Pengguna harus diminta mengisi URL sendiri, dan slug yang sudah dipakai harus ditolak dengan jelas. → Task 9 dan 13
4. **Login Google dengan email yang tidak diizinkan** harus kembali ke layar login dengan penjelasan, bukan JSON. → Task 5 dan 12
5. **Membuka link dalam saat belum login** harus kembali ke halaman itu setelah login, dan tidak boleh bisa diarahkan ke situs lain. → Task 11 dan 12

## Struktur file

| File                                      | Tanggung jawab                                             |
| ----------------------------------------- | ---------------------------------------------------------- |
| `cloudflare.config.ts`                    | Worker, binding, dan variabel per mode                     |
| `worker/index.js`                         | Entry: merakit route dan mengekspor `WorkspaceRoom`        |
| `worker/http.js`                          | `ApiError`, bentuk error, pengecekan Origin, `requireUser` |
| `worker/auth.js`                          | `createAuth(env)`                                          |
| `worker/signup.js`                        | Aturan siapa yang boleh daftar                             |
| `worker/email/send.js`, `templates.js`    | Pengiriman dan isi email                                   |
| `worker/html.js`                          | Pembersih HTML                                             |
| `worker/room.js`                          | Durable Object `WorkspaceRoom`                             |
| `worker/routes/me.js`, `workspaces.js`    | Endpoint akun dan workspace                                |
| `worker/db/auth-schema.ts`, `schema.js`   | Skema Better Auth (hasil generator) dan skema app          |
| `shared/slug.js`, `shared/password.js`    | Aturan yang dipakai browser dan server                     |
| `src/sync/api.js`                         | Pemanggil API                                              |
| `src/sync/session.js`                     | Memuat sesi dan mengisi `S`                                |
| `src/shell/routes.js`                     | URL ⇄ route, fungsi murni                                  |
| `src/core/features.js`                    | Halaman mana yang sudah aktif                              |
| `test/worker/`, `test/unit/`, `test/e2e/` | Tes di runtime Workers, tes fungsi murni, tes browser      |

---

# Fase 0: Pembuktian

### Task 1: Kerangka Worker dan tes

**Files:**

- Create: `cloudflare.config.ts`, `worker/index.js`, `worker/http.js`, `vitest.config.js`, `test/worker/health.test.js`
- Modify: `vite.config.js`, `package.json`, `eslint.config.js`, `.gitignore`, `.github/workflows/ci.yml`

**Interfaces:**

- Produces: `class ApiError extends Error { constructor(status, code, message) }` dari `worker/http.js`; `app` (Hono) sebagai default export `worker/index.js`; skrip `npm test`, `npm run dev`.

- [x] **Step 1: Pasang paket**

```bash
npm i hono@^5.0.5 better-auth@^1.7.32 drizzle-orm@^0.45.4 zod@^4.6.7 sanitize-html@^2.19.0
npm i -D cf@^1.4.0 @cloudflare/vite-plugin@^2.2.3 @cloudflare/vitest-plugin@latest vitest@^5.1.2 drizzle-kit@^0.31.11 auth@^1.7.32 @playwright/test@latest
```

`@cloudflare/vitest-plugin` harus 1.4.0 atau lebih baru untuk Vitest 5.

- [x] **Step 2: Tulis tes yang gagal** di `test/worker/health.test.js`

```js
import { exports } from 'cloudflare:workers';
import { expect, it } from 'vitest';
const get = path => exports.default.fetch(new Request('https://app.test' + path));

it('answers the health check', async () => {
  const r = await get('/api/health');
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual({ ok: true });
});
it('returns JSON for an unknown API path', async () => {
  const r = await get('/api/nope');
  expect(r.status).toBe(404);
  expect((await r.json()).error.code).toBe('NOT_FOUND');
});
```

- [x] **Step 3: Buat `vitest.config.js`** dengan dua project: `worker` (`test/worker/**`, plugin `cloudflareTest({ config: true })`) dan `unit` (`test/unit/**`, environment `node`). Skrip `"test": "vitest run"`.

- [x] **Step 4: Jalankan** `npm test`. Expected: FAIL, entry Worker belum ada.

- [x] **Step 5: Buat `cloudflare.config.ts`** memakai `defineConfig(({ mode }) => …)` dari `cf/config`. Nama Worker `assistlabs-projects-staging` untuk mode `staging`, selain itu `assistlabs-projects`. `assets` diatur `notFoundHandling: 'single-page-application'` dan Worker didahulukan untuk `/api/*`. Observability aktif. Semua variabel dari Global Constraints diisi per mode.

- [x] **Step 6: Buat `worker/index.js` dan `worker/http.js`.** Error handler Hono mengubah `ApiError` menjadi bentuk error baku. Error lain menjadi `500 INTERNAL` dengan pesan `Something went wrong. Try again.`, dan detailnya hanya masuk log.

- [x] **Step 7: Tambahkan plugin `cloudflare()`** ke `vite.config.js` di samping `lucideSubset()`. Ubah skrip `dev` menjadi `cf dev` dan `build` menjadi `cf build`. Tambahkan `.dev.vars*`, `.wrangler/`, dan folder build ke `.gitignore` dan `ignores` ESLint. Beri `worker/**` dan `test/**` globals yang sesuai.

- [x] **Step 8: Jalankan** `npm test && npm run build`. Expected: 2 tes PASS dan build menghasilkan Worker serta aset. Jalankan `npm run dev` dan pastikan app lama masih tampil di `/`.

- [x] **Step 9: Tambahkan `npm test` ke CI** setelah format check, lalu commit: `Add Cloudflare Worker skeleton and test setup`.

---

### Task 2: Database dan Better Auth di D1

**Files:**

- Create: `worker/auth.js`, `worker/db/auth-schema.ts`, `worker/db/schema.js`, `worker/db/index.js`, `drizzle.config.js`, `migrations/`, `test/worker/setup.js`, `test/worker/helpers.js`, `test/worker/auth-basic.test.js`
- Modify: `cloudflare.config.ts`, `worker/index.js`, `vitest.config.js`, `package.json`

**Interfaces:**

- Consumes: `app`, `ApiError`.
- Produces: `getDb(env)` → Drizzle client; `createAuth(env)` → instance Better Auth, dipasang di `/api/auth/*`; tabel `userPref`, `workspace`, `member`; helper tes `api(path, { method, body, cookie })` → `{ status, json, cookie }`.

- [x] **Step 1: Tulis tes yang gagal** di `test/worker/auth-basic.test.js`

```js
it('stores a new account in D1', async () => {
  const r = await api('/api/auth/sign-up/email', { method: 'POST', body: { name: 'Budi', email: 'budi@mail.com', password: 'rahasia-123' } });
  expect(r.status).toBe(200);
  const row = await env.DB.prepare('select email, email_verified from user').first();
  expect(row).toEqual({ email: 'budi@mail.com', email_verified: 0 });
});
it('never stores the password as plain text', async () => {
  await api('/api/auth/sign-up/email', { method: 'POST', body: { name: 'Budi', email: 'budi@mail.com', password: 'rahasia-123' } });
  const { password } = await env.DB.prepare('select password from account').first();
  expect(password).not.toContain('rahasia-123');
});
```

- [x] **Step 2: Jalankan** `npm test`. Expected: FAIL dengan 404 dari `/api/auth/sign-up/email`.

- [x] **Step 3: Buat `worker/auth.js`** dengan adapter Drizzle `provider: 'sqlite'`, `baseURL` dari `APP_URL`, login email aktif dengan `requireEmailVerification: true` dan `minPasswordLength: 10`, serta `advanced.ipAddress.ipAddressHeaders: ['cf-connecting-ip']`. Instance dibuat per request, tidak di level modul.

- [x] **Step 4: Buat skema.** `auth-schema.ts` dihasilkan oleh `npx auth generate`. `schema.js` mendefinisikan:

| Tabel       | Kolom                                                                                                                                                                                                                                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `user_pref` | `user_id` PK → `user`, `prefs` JSON, `notif_prefs` JSON                                                                                                                                                                                                                                                                     |
| `workspace` | `id` PK, `name`, `slug` unik, `color`, `seq` bawaan 0, `perm_create` bawaan true, `perm_guests` bawaan true, `created_at`, `deleted_at`                                                                                                                                                                                     |
| `member`    | `id` PK, `workspace_id` → `workspace`, `user_id` boleh kosong → `user`, `email`, `name`, `title`, `role` (`owner`, `admin`, `member`, `guest`), `team_id`, `color`, `tz`, `status` (`invited`, `active`, `removed`), `invite_token_hash`, `invite_expires_at`, `last_seen_at`, `created_at`; unik (`workspace_id`, `email`) |

- [x] **Step 5: Buat migrasi** dengan `npx drizzle-kit generate`. Tambahkan skrip `db:generate` dan `db:migrate:local`. `test/worker/setup.js` menerapkan migrasi yang dibaca dengan `readD1Migrations()`, dan setiap tes mulai dari database kosong.

- [x] **Step 6: Jalankan** `npm test`. Expected: PASS.

- [x] **Step 7: Commit** `Store accounts in D1 with Better Auth`.

---

### Task 3: Pengiriman email

**Files:**

- Create: `worker/email/send.js`, `worker/email/templates.js`, `test/worker/email.test.js`
- Modify: `cloudflare.config.ts` (binding `EMAIL`), `worker/auth.js`

**Interfaces:**

- Produces: `sendEmail(env, { to, subject, html, text }): Promise<void>`; `outbox: Array<{ to, subject, html, text }>` yang hanya terisi pada `APP_ENV` `development` dan `test`; `verifyEmail({ name, url })` dan `resetEmail({ name, url })` → `{ subject, html, text }`.

- [x] **Step 1: Tulis tes yang gagal**

```js
it('sends a verification link on sign-up', async () => {
  await signUp('budi@mail.com');
  expect(outbox).toHaveLength(1);
  expect(outbox[0].to).toBe('budi@mail.com');
  expect(outbox[0].text).toContain('https://app.test/api/auth/verify-email?token=');
});
it('escapes the name in the HTML body', () => {
  expect(verifyEmail({ name: '<img src=x>', url: 'https://app.test/v' }).html).not.toContain('<img src=x>');
});
```

- [x] **Step 2: Jalankan** `npm test -- email`. Expected: FAIL.

- [x] **Step 3: Implementasikan.** `staging` dan `production` memanggil `env.EMAIL.send()` dengan `from: env.EMAIL_FROM`. Subjek: `Verify your email for Assist Projects` dan `Reset your Assist Projects password`. Kegagalan kirim dicatat dengan `code`-nya saja lalu dilempar sebagai `ApiError(502, 'EMAIL_FAILED', "We couldn't send the email. Try again in a minute.")`.

- [x] **Step 4: Sambungkan** ke `emailVerification.sendVerificationEmail` dan `emailAndPassword.sendResetPassword`.

- [x] **Step 5: Jalankan** `npm test`. Expected: PASS. **Commit** `Send verification and reset emails`.

---

### Task 4: Bukti WebSocket dan pembersih HTML

**Files:**

- Create: `worker/room.js`, `worker/html.js`, `test/worker/room.test.js`, `test/worker/html.test.js`
- Modify: `worker/index.js`, `cloudflare.config.ts` (`ROOMS`, export `WorkspaceRoom` dengan storage `sqlite`)

**Interfaces:**

- Produces: `class WorkspaceRoom extends DurableObject` dengan `fetch(request)` untuk upgrade WebSocket dan RPC `notify(seq: number): Promise<number>` yang mengembalikan jumlah koneksi; `cleanHtml(html: string): string`.

- [x] **Step 1: Tulis tes yang gagal**

```js
it('tells every connected browser the new sequence number', async () => {
  const room = env.ROOMS.getByName('w1');
  const [a, b] = [await connect(room), await connect(room)];
  expect(await room.notify(42)).toBe(2);
  expect(await a.next()).toEqual({ seq: 42 });
  expect(await b.next()).toEqual({ seq: 42 });
});

it.each([
  ['<p>Hi <b>there</b></p>', '<p>Hi <b>there</b></p>'],
  ['<img src=x onerror=alert(1)>', ''],
  ['<script>alert(1)</script>ok', 'ok'],
  ['<p onclick="x()">a</p>', '<p>a</p>'],
])('cleans %s', (dirty, clean) => expect(cleanHtml(dirty)).toBe(clean));
it('drops javascript: links but keeps https links', () => {
  expect(cleanHtml('<a href="javascript:alert(1)">x</a>')).not.toContain('javascript:');
  expect(cleanHtml('<a href="https://a.test">x</a>')).toContain('href="https://a.test"');
});
```

`connect(room)` adalah helper tes: membuka WebSocket dan `next()` menunggu satu pesan JSON.

- [x] **Step 2: Jalankan** `npm test`. Expected: FAIL.

- [x] **Step 3: Implementasikan `WorkspaceRoom`** dengan Hibernation API: `ctx.acceptWebSocket()` dan `ctx.getWebSockets()`, bukan `ws.accept()`.

- [x] **Step 4: Implementasikan `cleanHtml`** dengan `sanitize-html`. Tag yang diizinkan: `p br div h1 h2 h3 h4 ul ol li b strong i em u s code pre blockquote a`. Atribut hanya `href` pada `a`, dengan skema `http`, `https`, `mailto`, dan `rel="noopener noreferrer"` ditambahkan.

- [x] **Step 5: Jalankan** `npm test`. Expected: PASS. **Commit** `Prove realtime room and HTML sanitizing on Workers`.

---

### Task 5: Pendaftaran terbatas

**Files:**

- Create: `worker/signup.js`, `test/worker/signup.test.js`
- Modify: `worker/auth.js`

**Interfaces:**

- Consumes: `getDb(env)`, tabel `member`.
- Produces: `normalizeEmail(email: string): string`; `isSignupAllowed(env, email: string): Promise<boolean>`.

- [x] **Step 1: Tulis tes yang gagal.** Env tes: `SIGNUP_MODE=restricted`, `SIGNUP_ALLOWLIST="budi@mail.com, Sari@Mail.com"`.

```js
it.each([
  ['budi@mail.com', true],
  [' Budi@MAIL.com ', true],
  ['sari@mail.com', true],
  ['orang@asing.com', false],
])('%s allowed: %s', async (email, ok) => expect(await isSignupAllowed(env, email)).toBe(ok));

it('allows an email with a live invitation', async () => {
  await addInvite('tamu@mail.com', { expiresAt: Date.now() + 1000 * 60 });
  expect(await isSignupAllowed(env, 'tamu@mail.com')).toBe(true);
});
it('refuses an expired invitation', async () => {
  await addInvite('tamu@mail.com', { expiresAt: Date.now() - 1 });
  expect(await isSignupAllowed(env, 'tamu@mail.com')).toBe(false);
});
it('refuses the sign-up request itself and creates nothing', async () => {
  const r = await signUp('orang@asing.com');
  expect(r.status).toBe(403);
  expect(r.json.code).toBe('SIGNUP_NOT_ALLOWED');
  expect(await count('user')).toBe(0);
});
it('lets anyone in when SIGNUP_MODE is open', async () => {
  expect(await isSignupAllowed({ ...env, SIGNUP_MODE: 'open' }, 'orang@asing.com')).toBe(true);
});
```

- [x] **Step 2: Jalankan** `npm test -- signup`. Expected: FAIL.

- [x] **Step 3: Implementasikan.** Pasang pengecekan di `databaseHooks.user.create.before`, supaya berlaku untuk daftar lewat email **dan** Google. Lempar `APIError('FORBIDDEN', { code: 'SIGNUP_NOT_ALLOWED', message: "This email hasn't been invited yet. Ask your workspace admin for an invitation." })`. Nilai `SIGNUP_MODE` selain `open` diperlakukan sebagai `restricted`.

- [x] **Step 4: Jalankan** `npm test`. Expected: PASS. **Commit** `Restrict sign-up to invited or allowed emails`.

---

### Task 6: Staging dan gerbang keputusan

**Perlu dari pemilik proyek:** login `cf`, Workers Paid aktif, dan `projects.assistlabs.co` yang sudah diaktifkan untuk Email Sending. Domain `assistlabs.co` sudah ada di Cloudflare. Sebelum mengubah DNS, periksa record yang sudah ada dan minta persetujuan pemilik.

**Catatan dari review Task 1–5:**

- Pasang `domains` untuk `projects-staging.assistlabs.co` dan matikan `workers.dev`. Tanpa itu, login ditolak oleh pengecekan origin dan link email mengarah ke alamat yang belum tersambung.
- Matikan `invocationLogs`, karena URL reset password memuat token.
- Beri mode `development` dan `test` nama Worker sendiri, supaya salah ketik mode tidak bisa menimpa produksi.
- Route sementara `/api/spike/*` terbuka untuk siapa saja. Hapus segera setelah pembuktian.

**Files:**

- Create: `scripts/smoke-staging.mjs`, `docs/deploy.md`
- Modify: `cloudflare.config.ts`, `worker/index.js`, `package.json`

**Interfaces:**

- Consumes: semua task sebelumnya.
- Produces: `npm run deploy:staging`, `npm run db:migrate:staging`, dan URL staging yang hidup.

- [x] **Step 1: Pemilik proyek menjalankan** `npx cf auth login`. Periksa dengan `npx cf auth whoami`.

- [x] **Step 2: Buat database D1 `assistlabs-projects-staging`** dan isi ID-nya di konfigurasi mode `staging`. Cari perintah pastinya dengan `npx cf cli search "create a D1 database"`, lihat dulu dengan `--dry-run`, dan minta persetujuan pemilik sebelum membuat resource.

- [x] **Step 3: Isi secret.** Pemilik proyek mengisi `BETTER_AUTH_SECRET` (nilai acak 32 byte) dan `SIGNUP_ALLOWLIST` lewat `npx cf workers secrets update <NAMA> --worker assistlabs-projects-staging`, supaya nilainya tidak lewat chat atau repo.

- [x] **Step 4: Tambahkan route sementara** `/api/spike/live` dan `/api/spike/notify`, hanya jika `APP_ENV === 'staging'`.

- [x] **Step 5: Tulis `scripts/smoke-staging.mjs`** yang menerima URL dan mencetak `PASS` atau `FAIL` untuk: health check, halaman utama, error JSON 404, dan pesan WebSocket diterima dalam 1.000 ms setelah `notify`.

- [x] **Step 6: Deploy** dengan migrasi lebih dulu, lalu `cf deploy --mode staging`. Jalankan `node scripts/smoke-staging.mjs <URL>`. Expected: semua `PASS`.

- [x] **Step 7: Bukti email.** Pemilik proyek mendaftar dengan emailnya sendiri. Expected: email verifikasi masuk ke kotak masuk, bukan spam, dan link-nya mengubah `email_verified` menjadi 1.

- [x] **Step 8: Hapus route sementara,** tulis langkah deploy di `docs/deploy.md`, deploy ulang, lalu commit `Deploy to staging`.

- [x] **Step 9: GERBANG.** Laporkan hasil tiap bukti kepada pemilik proyek. Jika ada yang gagal, revisi desain sebelum melanjutkan ke fase 1.

**Hasil gerbang, 25 Desember 2026: lolos, desain tidak perlu direvisi.**

| Bukti di staging                  | Hasil                                                   |
| --------------------------------- | ------------------------------------------------------- |
| Worker, halaman app, dan API      | Lolos                                                   |
| D1 dengan Better Auth dan Drizzle | Lolos                                                   |
| Pendaftaran dibatasi              | Lolos, email di luar daftar ditolak dengan 403          |
| WebSocket lewat Durable Object    | Lolos, pesan diterima dalam 42 ms                       |
| Email verifikasi                  | Lolos, masuk inbox dan link-nya memverifikasi akun      |
| Pembersih HTML                    | Lolos di hasil build lokal, belum dipakai route staging |

---

# Fase 1: Akun dan workspace

### Task 7: Aturan login, sesi, reset, dan Google

**Catatan dari review Task 1–5:**

- Batas percobaan sudah aktif, tetapi hitungannya masih di memori. Task ini memindahkannya ke database.
- Keputusan pemilik proyek, 25 Desember 2026: setelah verifikasi, pengguna login dengan password. Jika orang lain mendaftar ulang dengan email yang sama, link terbaru mengaktifkan password orang itu, dan login manual membuat pemiliknya langsung sadar.
- Akun Google yang emailnya belum terverifikasi di Google ditolak dengan `EMAIL_NOT_VERIFIED`, karena alamat itu bisa milik orang lain.
- Tambahkan tes lewat route callback Google yang memeriksa redirect `error=SIGNUP_NOT_ALLOWED`.

**Files:**

- Create: `shared/password.js`, `test/worker/auth-flows.test.js`, `test/unit/password.test.js`
- Modify: `worker/auth.js`

**Interfaces:**

- Produces: `passwordProblem(pw: string): string | null` dari `shared/password.js`, yang mengembalikan `Use at least 10 characters, including a number or symbol` atau `null`.

- [x] **Step 1: Tulis tes yang gagal,** satu tes per baris, semuanya lewat endpoint HTTP:

| Tes                                                              | Harapan                                                 |
| ---------------------------------------------------------------- | ------------------------------------------------------- |
| Login sebelum verifikasi                                         | 403, email verifikasi baru terkirim                     |
| Login setelah verifikasi                                         | 200, cookie `HttpOnly`, `Secure`, `SameSite=Lax`        |
| Login `rememberMe: true`                                         | Cookie `Max-Age` 2592000                                |
| Login `rememberMe: false`                                        | Cookie tanpa `Max-Age`                                  |
| Password salah dan email tidak terdaftar                         | Status dan isi respons identik                          |
| Daftar dengan password `aaaaaaaaaaaa` (tanpa angka/simbol)       | 400 `WEAK_PASSWORD`                                     |
| Reset password untuk email tidak terdaftar                       | 200, tidak ada email terkirim                           |
| Reset password berhasil                                          | Password lama ditolak dan semua sesi lama tidak berlaku |
| Token verifikasi berumur 24 jam + 1 detik, reset 1 jam + 1 detik | Ditolak                                                 |
| Percobaan login ke-6 dalam 60 detik dari IP yang sama            | 429                                                     |

- [x] **Step 2: Jalankan** `npm test`. Expected: FAIL.

- [x] **Step 3: Implementasikan** lewat opsi Better Auth: `session.expiresIn` 30 hari, `emailVerification.expiresIn` 86400, `autoSignInAfterVerification: false`, `resetPasswordTokenExpiresIn` 3600, `revokeSessionsOnPasswordReset: true`, dan `rateLimit` dengan `enabled: true`, `storage: 'database'`, serta aturan `/sign-in/email` 5 kali per 60 detik. Hook `before` memanggil `passwordProblem` pada daftar, reset, dan ganti password. Buat migrasi untuk tabel rate limit.

- [x] **Step 4: Tambahkan Google** hanya jika `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` terisi.

- [x] **Step 5: Jalankan** `npm test`. Expected: PASS. **Commit** `Enforce login, session and reset rules`.

---

### Task 8: Endpoint akun

**Files:**

- Create: `worker/routes/me.js`, `worker/session.js` (`requireUser`), `worker/memberships.js` (`membershipsOf`), `test/worker/me.test.js`
- Modify: `worker/http.js` (`sameOrigin`, `readBody`), `worker/index.js`

**Interfaces:**

- Produces:
  - Middleware `requireUser` yang mengisi `c.get('user')` dan melempar `401 UNAUTHENTICATED`.
  - Middleware `sameOrigin` untuk metode selain `GET`/`HEAD`: `Origin` harus sama dengan `APP_URL` dan body harus JSON. Jika tidak, `403 BAD_ORIGIN` atau `415 NOT_JSON`.
  - `GET /api/config` → `{ providers: string[] }`, tanpa login.
  - `GET /api/me` → `{ user: { id, name, email }, prefs, notifPrefs, workspaces: [{ id, name, slug, color, memberId, role }] }`.
  - `PATCH /api/me/prefs` dengan sebagian `prefs` → `{ prefs }`.
  - `PATCH /api/me/profile` dengan `{ name }` → `{ user }`, sekaligus memperbarui `member.name` miliknya.

- [x] **Step 1: Tulis tes yang gagal:** 401 tanpa sesi; bentuk persis `GET /api/me` untuk pengguna baru dengan `workspaces: []`; `PATCH` prefs menggabungkan, bukan menimpa (`{theme:'dark'}` lalu `{accent:'teal'}` menghasilkan keduanya); kunci prefs yang tidak dikenal ditolak dengan `400 INVALID`; `Origin: https://evil.test` ditolak dengan 403; workspace milik orang lain tidak pernah muncul.

- [x] **Step 2: Jalankan** `npm test -- me`. Expected: FAIL.

- [x] **Step 3: Implementasikan** dengan validasi Zod. Kunci prefs yang diterima: `theme accent side density weekStart dateFmt timeFmt lang tz motion home openTasks defaultTab confirmDel showDoneBoard spell`. `sameOrigin` tidak dipasang di `/api/auth/*`, karena Better Auth punya pengecekannya sendiri.

- [x] **Step 4: Jalankan** `npm test`. Expected: PASS. **Commit** `Add account endpoints`.

---

### Task 9: Membuat workspace

**Files:**

- Create: `shared/slug.js`, `worker/routes/workspaces.js`, `test/unit/slug.test.js`, `test/worker/workspaces.test.js`
- Modify: `worker/index.js`

**Interfaces:**

- Consumes: `requireUser`, `sameOrigin`.
- Produces:
  - `toSlug(name: string): string`; `slugProblem(slug: string): string | null`.
  - `POST /api/workspaces` dengan `{ name, slug, color }` → `201 { workspace: { id, name, slug, color, memberId, role: 'owner' } }`.
  - `GET /api/w/:slug` → `{ workspace, members: [{ id, name, email, role, title, color, tz, status }] }`.

- [x] **Step 1: Tulis tes yang gagal**

```js
it.each([
  ['Kopi Studio', 'kopi-studio'],
  ['  Kopi & Teh!  ', 'kopi-teh'],
  ['株式会社', ''],
])('toSlug(%s)', (name, slug) => expect(toSlug(name)).toBe(slug));
it.each(['', 'ab', 'api', 'login', 'invite', 'settings', '-abc', 'A B', 'x'.repeat(41)])('rejects %s', s => expect(slugProblem(s)).toBeTruthy());
it.each(['abc', 'kopi-studio', 'tim-2'])('accepts %s', s => expect(slugProblem(s)).toBeNull());
```

Tes server: pembuat menjadi `owner` aktif; slug yang sudah dipakai → `409 SLUG_TAKEN`; dua permintaan bersamaan dengan slug sama menghasilkan tepat satu workspace dan satu member; `GET /api/w/:slug` oleh bukan anggota → `404 NOT_FOUND`, sama dengan slug yang tidak ada.

- [x] **Step 2: Jalankan** `npm test`. Expected: FAIL.

- [x] **Step 3: Implementasikan.** Slug 3–40 karakter, huruf kecil, angka, dan tanda hubung di tengah. Kata terlarang: `api login signup forgot reset verify onboarding invite settings assets static admin www`. Workspace dan member ditulis dalam satu `db.batch()`, dan kepastian slug unik datang dari database.

- [x] **Step 4: Jalankan** `npm test`. Expected: PASS. **Commit** `Create workspaces with unique URLs`.

---

### Task 10: Memuat sesi di browser

**Catatan dari review Task 1–5:**

- Error Better Auth berbentuk `{ code, message }`, sedangkan error app `{ error: { code, message } }`. `api()` harus menerima keduanya.

**Catatan dari Task 8–9:**

- Kirim hanya kunci prefs yang berubah. Server menolak kunci lain, termasuk `name`, `title`, `permCreate`, `permGuests`, dan `permPublic`, yang di prototipe masih tersimpan di `S.prefs`.
- Belum ada endpoint untuk menyimpan `notifPrefs`. Endpoint itu dibuat bersama notifikasi di fase 4.

**Files:**

- Create: `src/sync/api.js`, `src/sync/session.js`, `src/sync/prefs.js`, `src/shell/boot.js` (`start(slug)`), `shared/prefs.js`, `test/unit/api.test.js`, `test/unit/session.test.js`, `test/unit/prefs.test.js`, `test/unit/boot.test.js`
- Move: `src/data/seed.js` → `test/fixtures/seed.js`, hanya untuk tes
- Modify: `src/core/store.js`, `src/main.js`, `src/shell/render.js`

**Interfaces:**

- Produces:
  - `api(path, { method, body }): Promise<any>` yang melempar `ApiFailure { status, code, message }`. Jaringan putus menjadi `code: 'OFFLINE'`. Menerima bentuk error app maupun Better Auth.
  - `emptyData({ user, workspace, members, workspaces }): object` dengan **semua** kunci `S.data` yang sekarang dihasilkan `seed()`.
  - `loadSession(slug?: string): Promise<'guest' | 'onboarding' | 'ready' | 'error'>`.
  - `S.ui.boot`: `'loading' | 'ready' | 'error'`.

- [x] **Step 1: Tulis tes yang gagal:** kunci `emptyData(...)` sama persis dengan kunci `seed()`; `D().me` berisi `memberId`; peran `owner` dipetakan menjadi `Owner`; `loadSession` mengembalikan `guest` pada 401, `onboarding` saat `workspaces` kosong, `ready` jika ada, dan `error` saat jaringan putus.

- [x] **Step 2: Jalankan** `npm test`. Expected: FAIL.

- [x] **Step 3: Implementasikan.** `store.js` berhenti memanggil `seed()` dan membaca `projects.v2`. `save()` hanya menyimpan `views` dan `collapsed`, dengan kunci `projects.v3:<userId>:<workspaceId>`. Perubahan `S.prefs` dikirim ke `PATCH /api/me/prefs` dengan jeda 500 ms. `main.js` merender skeleton, memanggil `loadSession`, lalu merender hasilnya. Status `error` memakai tampilan gagal yang sudah ada dengan tombol coba lagi.

- [x] **Step 4: Jalankan** `npm test && npm run build`. Expected: PASS, dan hasil build tidak lagi memuat teks `Audit existing navigation` dari data contoh.

- [x] **Step 5: Commit** `Load the session from the server`.

---

### Task 11: URL sungguhan

**Files:**

- Create: `src/shell/routes.js`, `src/shell/address.js` (`linkTo`, `pushAddress`, `replaceAddress`, `setAuth`), `test/unit/routes.test.js`
- Modify: `src/shell/render.js` (`go`), `src/main.js`, `src/actions/actions.js` (`A.back`, `A.auth`, `A.copyLink`)

**Interfaces:**

- Produces: `parsePath(pathname: string): { auth?, slug?, route?, params }`; `pathFor(slug, route, params): string`; `safeNext(value: string | null): string | null`.

- [x] **Step 1: Tulis tes yang gagal**

```js
it.each([
  ['/login', { auth: 'login', params: {} }],
  ['/kopi', { slug: 'kopi', route: 'home', params: {} }],
  ['/kopi/mytasks', { slug: 'kopi', route: 'mytasks', params: {} }],
  ['/kopi/settings/password', { slug: 'kopi', route: 'settings', params: { sec: 'password' } }],
  ['/kopi/project/WEB/board', { slug: 'kopi', route: 'project', params: { key: 'WEB', tab: 'board' } }],
  ['/kopi/task/WEB-103', { slug: 'kopi', route: 'task', params: { key: 'WEB-103' } }],
])('parses %s', (path, out) => expect(parsePath(path)).toEqual(out));
it.each(['/login', '/kopi/mytasks', '/kopi/settings/password', '/kopi/project/WEB/board'])('round-trips %s', p => expect(roundTrip(p)).toBe(p));
it.each(['https://evil.test', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '', null])('refuses next=%s', v => expect(safeNext(v)).toBeNull());
it('keeps a local next path', () => expect(safeNext('/kopi/task/WEB-103')).toBe('/kopi/task/WEB-103'));
```

`roundTrip` adalah helper tes yang memanggil `parsePath` lalu `pathFor` (atau `/<auth>` untuk layar login).

- [x] **Step 2: Jalankan** `npm test -- routes`. Expected: FAIL.

- [x] **Step 3: Implementasikan.** `loadSession(slug)` sekarang membuka workspace pertama jika slug tidak dikenal. Untuk slug dari URL, tampilkan halaman 404. `go()` memakai `history.pushState`, `popstate` merender ulang tanpa menambah riwayat, dan `A.back` memakai riwayat browser. `copyLink` memakai `location.origin`. Route project dan task sudah dikenali, tetapi baru berfungsi penuh di fase 2.

- [x] **Step 4: Jalankan** `npm test`, lalu cek di browser bahwa Back, Forward, dan Refresh mempertahankan halaman. **Commit** `Use real URLs`.

---

### Task 12: Menyambungkan layar login

**Catatan dari review Task 1–5:**

- Selalu kirim `errorCallbackURL` untuk Google. Tanpa itu, pengguna yang ditolak melihat halaman error bawaan Better Auth.
- Hapus spasi di awal dan akhir email sebelum dikirim, karena server menolaknya sebagai email tidak valid.

**Catatan dari Task 7:**

- Setelah verifikasi, tampilkan form login dengan pesan bahwa email sudah terverifikasi. "I've verified my email" juga menuju form login.
- Tampilkan pesan yang jelas untuk `WEAK_PASSWORD`, status 429 (tanpa `code`, sisa detik di header `X-Retry-After`), serta kembalian Google `EMAIL_NOT_VERIFIED` dan `account_not_linked`. Yang terakhir berarti email itu sudah terdaftar dengan password tetapi belum diverifikasi.

**Catatan dari Task 10:**

- `enterApp` dan `A.onbFinish` menampilkan pesan sementara "isn't connected yet". Ganti dengan `start()` setelah login (Task 12) dan setelah workspace dibuat (Task 13).
- `A.signOut` belum mengakhiri sesi di server, jadi memuat ulang halaman masih membuka app.

**Catatan dari Task 11:**

- Pindah layar login memakai `setAuth(layar)`, supaya alamatnya ikut berubah. `start()` membaca alamat dan `next`, jadi cukup panggil `start()` setelah login berhasil.
- `start()` membawa orang yang masih punya sesi dari `/reset` ke Home. Link reset password harus tetap membuka form reset.

**Hasil:**

- Aksi login pindah ke `src/actions/auth.js`, dan panggilan server serta pesan errornya ke `src/sync/account.js`.
- Link verifikasi yang dibuka lagi setelah berhasil menampilkan login dengan pesan "sudah terverifikasi", bukan tombol `Resend email`, karena akunnya memang sudah aktif. Link yang rusak atau kedaluwarsa menampilkan tombol itu.
- Tes browser memakai mode `e2e`: port 5183, database sendiri di `.cloudflare/e2e` yang dikosongkan setiap kali, dan nilai buatan di `.dev.vars.e2e`.

**Files:**

- Modify: `src/actions/actions.js` (bagian `/* auth */` dan `A.signOut`), `src/pages/auth.js`, `src/overlays/popovers.js`
- Create: `test/e2e/auth.spec.js`, `playwright.config.js`
- Modify: `worker/index.js` (outbox lokal), `package.json`, `.github/workflows/ci.yml`

**Interfaces:**

- Consumes: `api`, `loadSession`, `safeNext`, `passwordProblem`, `GET /api/config`.
- Produces: `GET /api/dev/outbox`, yang hanya ada saat `APP_ENV === 'development'`; skrip `npm run test:e2e`.

- [x] **Step 1: Tulis tes server** yang memastikan `/api/dev/outbox` menjawab 404 pada `APP_ENV` `staging` dan `production`.

- [x] **Step 2: Tulis tes browser yang gagal** di `test/e2e/auth.spec.js`:
  1. Daftar → layar verifikasi → buka link dari outbox → login → sampai di onboarding.
  2. Email yang tidak diizinkan → pesan `This email hasn't been invited yet. Ask your workspace admin for an invitation.` di bawah field email.
  3. Password salah → `Incorrect email or password.` dan isi field email tidak hilang.
  4. Link verifikasi yang sama dibuka dua kali, dan link yang rusak → layar dengan tombol `Resend email`, bukan JSON.
  5. Lupa password → link dari outbox → password baru → login berhasil.
  6. `/kopi/settings/password` saat belum login → login → kembali ke halaman itu. `/login?next=https://evil.test` → tetap di app.
  7. `/login?error=SIGNUP_NOT_ALLOWED` (kembalian Google) → pesan yang sama dengan nomor 2.

- [x] **Step 3: Jalankan** `npm run test:e2e`. Expected: FAIL.

- [x] **Step 4: Implementasikan.** Ganti semua `loadingBtn(..., ms, ...)` di bagian auth dengan panggilan API sungguhan dan status tombol yang mengikutinya. Tombol sosial hanya tampil untuk provider dari `/api/config`. Hapus tombol "Open reset link" dan catatan prototipenya. "I've verified my email" menampilkan form login. Login sebelum verifikasi menampilkan `Your email isn't verified yet. Check your inbox.`, dan server mengirim link baru. Checkbox "Remember me" dikirim sebagai `rememberMe`. `A.signOut` memanggil server sebelum menampilkan login, dan mengosongkan `S.data`.

- [x] **Step 5: Jalankan** `npm test && npm run test:e2e`. Expected: PASS. Tambahkan tes browser ke CI. **Commit** `Connect the sign-in screens to real accounts`.

---

### Task 13: Onboarding dan halaman yang belum siap

**Hasil:**

- Aksinya pindah ke `src/actions/onboarding.js`. Workspace dibuat di langkah 3 ("Create workspace"), jadi layar terakhir hanya tampil setelah workspace benar-benar ada.
- Pilihan ukuran tim dihapus karena jawabannya tidak disimpan di mana pun. Kegunaan yang dipilih hanya menentukan saran tampilan bawaan.
- Bagian pengaturan `workspace` disembunyikan, karena server belum bisa mengubah workspace.
- Fase berikutnya membuka halaman dengan menambah namanya di `src/core/features.js`.

**Files:**

- Create: `src/core/features.js`, `test/unit/features.test.js`, `test/e2e/onboarding.spec.js`
- Modify: `src/pages/auth.js` (`renderOnboarding`), `src/actions/actions.js` (onboarding, `switchWs`, `newWorkspace`), `src/shell/layout.js`, `src/pages/settings.js`, `src/overlays/popovers.js`, `src/overlays/palette.js`, `src/actions/keyboard.js`

**Interfaces:**

- Consumes: `toSlug`, `slugProblem`, `POST /api/workspaces`, `go`.
- Produces: `routeReady(route: string): boolean`; `settingReady(sec: string): boolean`; `PROTOTYPE: boolean` (bernilai `import.meta.env.DEV`).

- [x] **Step 1: Tulis tes yang gagal.** Unit: `home` dan `settings` siap, sedangkan `projects`, `tasks`, `inbox`, `files`, dan `members` belum; bagian pengaturan `profile`, `appearance`, `language`, `datetime`, `preferences`, `shortcuts`, `password`, dan `sessions` siap, sedangkan `plan`, `payment`, `invoices`, dan `2fa` belum. Browser:
  1. Pengguna baru mengisi nama workspace → masuk ke `/<slug>` → refresh → tetap di workspace itu.
  2. Nama `株式会社` → field URL kosong dan pengguna diminta mengisinya sebelum lanjut.
  3. Slug yang sudah dipakai → `That URL is taken. Try another.` di bawah field URL, dan isian lain tidak hilang.
  4. Klik ganda pada tombol terakhir → hanya satu workspace dibuat.

- [x] **Step 2: Jalankan.** Expected: FAIL.

- [x] **Step 3: Implementasikan.** Langkah onboarding di fase ini: kegunaan, workspace, tampilan bawaan, selesai. Langkah project dan undangan dilewati, dan penghitung langkah menyesuaikan. Awalan URL menampilkan `location.host`. Route yang belum siap tidak tampil di sidebar, command palette, dan pintasan keyboard, dan membuka URL-nya langsung menampilkan halaman 404 yang ada. Kontrol prototipe hanya tampil jika `PROTOTYPE`. Halaman Home untuk workspace tanpa project menampilkan sapaan dan keadaan kosong, tanpa tombol yang belum berfungsi.

- [x] **Step 4: Jalankan** `npm test && npm run test:e2e`. Expected: PASS. **Commit** `Create the first workspace during onboarding`.

---

### Task 14: Pengaturan akun

**Hasil:**

- Aksinya ada di `src/actions/account.js`, dan daftar sesi dimuat oleh `src/sync/devices.js`.
- Daftar sesi memakai endpoint sendiri, `GET /api/me/sessions` dan `POST /api/me/sessions/:id/revoke`. Endpoint `list-sessions` milik Better Auth menolak sesi yang lebih tua dari sehari dan mengirim token sesi ke browser.
- Warna avatar ikut disembunyikan sampai fase 4, sama seperti jabatan, karena server belum menyimpannya.

**Files:**

- Modify: `src/pages/settings.js` (`profile`, `password`, `sessions`), `src/actions/actions.js` (`saveProfile`, `savePassword`, `revokeSession`, `revokeAll`)
- Create: `src/core/device.js`, `test/unit/device.test.js`, `test/e2e/account.spec.js`

**Interfaces:**

- Produces: `deviceName(userAgent: string | null): string`, misalnya `Mac · Chrome`, `iPhone · Safari`, `Windows · Edge`, atau `Unknown device`.

- [x] **Step 1: Tulis tes yang gagal.** Unit: keempat contoh `deviceName` di atas dengan user agent sungguhan. Browser:
  1. Ganti nama → refresh → nama baru tampil di sidebar.
  2. Password sekarang salah → `Your current password is incorrect.`
  3. Ganti password berhasil → login di konteks browser kedua terputus.
  4. Dua browser login → keduanya muncul di Sessions → "Sign out" pada yang satu → browser itu kembali ke login saat memuat ulang.

- [x] **Step 2: Jalankan.** Expected: FAIL.

- [x] **Step 3: Implementasikan** dengan endpoint Better Auth `change-password` (dengan `revokeOtherSessions: true`), `list-sessions`, `revoke-session`, dan `revoke-other-sessions`. Ubah teks sukses menjadi `Password updated. Other sessions were signed out.` Kolom lokasi menampilkan alamat IP, karena lokasi kota tidak disimpan. Field jabatan disembunyikan sampai fase 4.

- [x] **Step 4: Jalankan** `npm test && npm run test:e2e`. Expected: PASS. **Commit** `Manage password and sessions`.

---

### Task 15: Header keamanan dan rilis fase 1 ke staging

**Catatan dari review Task 1–5:**

- Perbarui `engines` menjadi `^22.19.0 || >=24`, karena `cf` tidak mendukung Node 20.

**Hasil:**

- Step 1–4 dan 6 selesai. Push pertama pada 25 Desember 2026 lolos semua pemeriksaan, menerapkan migrasi `0001_rate_limit.sql`, dan merilis fase 1 ke staging.
- Step 7 dijalankan pemilik proyek pada 26 Desember 2026. Berhasil: login, reset password lewat email, membuat workspace, mengubah nama, mengeluarkan sesi perangkat lain, dan ganti password. Pendaftaran dan verifikasi email sudah diuji di fase 0.
- Penolakan email yang tidak diizinkan di staging baru diperiksa lewat `scripts/smoke-staging.mjs`, bukan lewat layar. Bagian Google menunggu step 5, jadi step 5 dan 7 masih terbuka.
- Temuan: mendaftar lagi dengan email yang sudah terverifikasi menampilkan "Verify your email", padahal tidak ada email yang dikirim. Belum diperbaiki.
- Tes browser sekarang memakai hasil build lewat `vite preview`, karena server dev tidak menerapkan `_headers`. Setiap tes gagal jika ada yang diblokir CSP.
- `_headers` tidak berlaku untuk jawaban Worker di `/api`.

**Files:**

- Create: `public/_headers`, `.github/workflows/staging.yml`, `test/e2e/security.spec.js`
- Modify: `docs/deploy.md`, `README.md`

- [x] **Step 1: Tulis tes browser yang gagal:** halaman utama mengirim `Content-Security-Policy` dan `X-Content-Type-Options: nosniff`; membuka login, onboarding, home, dan settings tidak menghasilkan pelanggaran CSP di console; font Geist tetap termuat.

- [x] **Step 2: Buat `public/_headers`** dengan kebijakan berikut. `'unsafe-inline'` hanya untuk style, karena template memakai atribut `style`.

```
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
```

Tambahkan juga `Referrer-Policy: strict-origin-when-cross-origin`.

- [x] **Step 3: Jalankan** `npm run test:e2e`. Expected: PASS.

- [x] **Step 4: Buat `staging.yml`:** pada push ke `feat/cloudflare-backend`, jalankan semua pemeriksaan, terapkan migrasi, lalu deploy staging. Hanya langkah migrasi dan deploy yang menerima `CLOUDFLARE_API_TOKEN` dan `CLOUDFLARE_ACCOUNT_ID`, yang dipasang sendiri oleh pemilik proyek di GitHub.

- [ ] **Step 5: Pemilik proyek memasang** `GOOGLE_CLIENT_ID` dan `GOOGLE_CLIENT_SECRET` untuk staging, dengan redirect `<APP_URL>/api/auth/callback/google`. Tambahkan kedua secret itu di `cloudflare.config.ts` pada saat yang sama.

- [x] **Step 6: Perbarui README** (cara menjalankan lokal, tes, struktur folder) dan commit `Add security headers and staging deploys`. Push hanya setelah disetujui pemilik proyek.

- [ ] **Step 7: Uji penerimaan di staging** bersama pemilik proyek:
  1. Daftar dengan email yang diizinkan, verifikasi, dan buat workspace.
  2. Keluar, lalu masuk lagi dari perangkat lain.
  3. Daftar dengan email yang tidak diizinkan, lewat email dan lewat Google. Keduanya ditolak dengan pesan yang jelas.
  4. Reset password lewat email.

Fase 1 selesai jika keempatnya berhasil. Setelah itu, tulis rencana fase 2.
