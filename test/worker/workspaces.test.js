import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { getDb } from '../../worker/db/index.js';
import { member } from '../../worker/db/schema.js';
import { api, count, signedIn } from './helpers.js';

const EMAIL = 'budi@mail.com';
const KOPI = { name: 'Kopi Studio', slug: 'kopi-studio', color: '#5A67D8' };
const create = (cookie, extra) => api('/api/workspaces', { method: 'POST', body: { ...KOPI, ...extra }, cookie });
const open = (cookie, slug = KOPI.slug) => api(`/api/w/${slug}/bootstrap`, { cookie });
const run = (sql, ...values) =>
  env.DB.prepare(sql)
    .bind(...values)
    .run();

it('asks for a session', async () => {
  expect((await create()).status).toBe(401);
  expect((await open()).status).toBe(401);
});

it('makes the creator the owner', async () => {
  const cookie = await signedIn(EMAIL);
  const r = await create(cookie, { name: '  Kopi Studio ' });
  expect(r.status).toBe(201);
  const id = expect.stringMatching(/^[0-9a-f-]{36}$/);
  expect(r.json).toEqual({ workspace: { ...KOPI, id, memberId: id, role: 'owner' } });

  const { workspace } = r.json;
  expect((await api('/api/me', { cookie })).json.workspaces).toEqual([workspace]);
  expect((await open(cookie)).json).toMatchObject({
    workspace,
    members: [{ id: workspace.memberId, name: 'Budi', email: EMAIL, role: 'owner', title: null, color: null, tz: null, status: 'active' }],
  });
});

it('refuses an address that is taken', async () => {
  await create(await signedIn(EMAIL));
  const r = await create(await signedIn('sari@mail.com'));
  expect([r.status, r.json.error]).toEqual([409, { code: 'SLUG_TAKEN', message: 'That URL is taken. Try another.' }]);
  expect(await count('member')).toBe(1);
});

it('creates one workspace when two requests arrive together', async () => {
  const cookie = await signedIn(EMAIL);
  const statuses = (await Promise.all([create(cookie), create(cookie)])).map(r => r.status);
  expect(statuses.sort()).toEqual([201, 409]);
  expect(await count('workspace')).toBe(1);
  expect(await count('member')).toBe(1);
});

it.each([
  [{ name: ' ' }],
  [{ name: 'x'.repeat(61) }],
  [{ slug: 'api' }],
  [{ slug: 'Kopi' }],
  [{ slug: null }],
  [{ color: 'red;x:url(//evil.test)' }],
  [{ role: 'x' }],
])('refuses the workspace %j', async extra => {
  const r = await create(await signedIn(EMAIL), extra);
  expect([r.status, r.json.error.code]).toEqual([400, 'INVALID']);
  expect(await count('workspace')).toBe(0);
});

it('hides a workspace from outsiders as if it did not exist', async () => {
  const owner = await signedIn(EMAIL);
  await create(owner);
  expect((await open(owner)).status).toBe(200);
  const outsider = await signedIn('sari@mail.com');
  const [real, missing] = [await open(outsider), await open(outsider, 'tidak-ada')];
  expect([real.status, real.json.error.code]).toEqual([404, 'NOT_FOUND']);
  expect([missing.status, missing.text]).toEqual([real.status, real.text]);
});

it('opens for active members only', async () => {
  const { workspace } = (await create(await signedIn(EMAIL))).json;
  const cookie = await signedIn('sari@mail.com');
  const { id: userId } = await env.DB.prepare("select id from user where email = 'sari@mail.com'").first();
  const sari = { id: 'm2', workspaceId: workspace.id, email: 'sari@mail.com', name: 'Sari', role: 'guest', status: 'invited', inviteTokenHash: 'secret-hash' };
  await getDb(env).insert(member).values(sari);
  expect((await open(cookie)).status).toBe(404);

  await run("update member set user_id = ?, status = 'active' where id = 'm2'", userId);
  const r = await open(cookie);
  expect(r.json.workspace).toMatchObject({ memberId: 'm2', role: 'guest' });
  expect(r.json.members.map(m => m.name)).toEqual(['Budi', 'Sari']);
  expect(r.text).not.toMatch(/secret-hash|invite|userId/);

  await run("update member set status = 'removed' where id = 'm2'");
  expect((await open(cookie)).status).toBe(404);
});

it('closes a deleted workspace for its owner too', async () => {
  const cookie = await signedIn(EMAIL);
  await create(cookie);
  expect((await open(cookie)).status).toBe(200);
  await run('update workspace set deleted_at = 1');
  expect((await open(cookie)).status).toBe(404);
});
