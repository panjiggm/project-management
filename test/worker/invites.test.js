import { env } from 'cloudflare:workers';
import { beforeEach, expect, it } from 'vitest';
import { outbox } from '../../worker/email/send.js';
import { api, linkIn, signUp, signedIn } from './helpers.js';
import { bootstrap, cmd, everything, heard, readTask, refused, withTask, workspaceFor } from './data-helpers.js';

const uuid = () => crypto.randomUUID();
const INVALID = { error: { code: 'INVITE_INVALID', message: 'This invitation has expired or was already used. Ask for a new one.' } };
const post = (path, body, cookie) => api(path, { method: 'POST', body, cookie });
const preview = (token, cookie) => post('/api/invites/preview', { token }, cookie);
const accept = (token, cookie) => post('/api/invites/accept', { token }, cookie);
const newestToken = () => outbox.findLast(m => m.text.includes('/invite/')).text.match(/\/invite\/(\S+)/)[1];
const run = sql => env.DB.prepare(sql).run();
beforeEach(() => void (outbox.length = 0));

/* Budi invites Sari, who has an account but isn't here yet. */
async function invited(email = 'sari@mail.com') {
  const all = await withTask();
  const id = uuid();
  await cmd(all.ws, 'member.invite', { people: [{ id, email }], role: 'member', project: all.project, perm: 'edit' });
  return { ...all, id, token: newestToken() };
}

it('joins with the invited email', async () => {
  const { ws, task, id, token } = await invited();
  await cmd(ws, 'task.update', { id: task, patch: { assignee: id } });
  const cookie = await signedIn('sari@mail.com', { name: 'Sari Dewi' });
  expect(await preview(token)).toMatchObject({
    status: 200,
    json: { workspace: { name: 'Studio', color: '#5A67D8' }, email: 'sari@mail.com', state: 'open' },
  });
  const { seq } = (await bootstrap(ws)).json;
  expect(await accept(token, cookie)).toMatchObject({ status: 200, json: { slug: ws.slug } });
  const sari = { ...ws, cookie };
  expect((await bootstrap(sari)).json.workspace).toMatchObject({ memberId: id, role: 'member' });
  expect((await readTask(sari, task)).assignee).toBe(id);
  const { changes } = await heard(ws, seq);
  expect(changes).toMatchObject([{ entity: 'people', by: id }]);
  expect(changes[0].data.find(m => m.id === id)).toMatchObject({ name: 'Sari Dewi', status: 'active', inviteExpiresAt: null });
});

it('refuses another account', async () => {
  const { token } = await invited('sari@mail.com');
  const cookie = await signedIn('ani@mail.com');
  const before = await everything();
  const r = await accept(token, cookie);
  expect([r.status, r.json.error]).toEqual([
    403,
    { code: 'WRONG_ACCOUNT', message: "This invitation is for sari@mail.com. You're signed in as ani@mail.com." },
  ]);
  expect(await everything()).toEqual(before);
  expect((await accept(token)).status).toBe(401);
});

it('works twice for the same person, and for nobody else', async () => {
  const { ws, token } = await invited();
  const cookie = await signedIn('sari@mail.com');
  await accept(token, cookie);
  const { seq } = (await bootstrap(ws)).json;
  expect((await preview(token, cookie)).json.state).toBe('joined');
  expect((await accept(token, cookie)).json).toEqual({ slug: ws.slug });
  expect((await bootstrap(ws)).json.seq).toBe(seq);
  expect((await preview(token)).json).toEqual(INVALID);
  expect((await accept(token, await signedIn('ani@mail.com'))).json).toEqual(INVALID);
});

it('two clicks at once join once', async () => {
  const { ws, token } = await invited();
  const cookie = await signedIn('sari@mail.com');
  const { seq } = (await bootstrap(ws)).json;
  const all = await Promise.all([accept(token, cookie), accept(token, cookie), accept(token, cookie)]);
  expect(all.map(r => [r.status, r.json.slug])).toEqual(Array(3).fill([200, ws.slug]));
  expect((await bootstrap(ws)).json.seq).toBe(seq + 1);
});

it.each([
  ['expired', async () => run('update member set invite_expires_at = 1')],
  ['replaced', async ({ ws, id }) => post(`/api/w/${ws.slug}/invites/${id}/link`, {}, ws.cookie)],
  ['cancelled', async ({ ws, id }) => cmd(ws, 'member.remove', { id })],
  ['of a deleted workspace', async () => run('update workspace set deleted_at = 1')],
  ['unknown', async () => 'x'.repeat(43)],
])('refuses a token that is %s', async (_, spoil) => {
  const all = await invited();
  const cookie = await signedIn('sari@mail.com');
  const other = await spoil(all);
  const token = typeof other === 'string' ? other : all.token;
  for (const r of [await preview(token, cookie), await accept(token, cookie)]) expect([r.status, r.json]).toEqual([404, INVALID]);
});

it('refuses what is not a token', async () => {
  for (const token of ['', 5, null, 'x'.repeat(500)]) expect((await preview(token)).json).toEqual(INVALID);
});

it('a new link replaces the old one', async () => {
  const { ws, id, token } = await invited();
  const r = await post(`/api/w/${ws.slug}/invites/${id}/link`, {}, ws.cookie);
  expect(r.json.url).toMatch(new RegExp(`^${env.APP_URL}/invite/[\\w-]{43}$`));
  const next = r.json.url.split('/').at(-1);
  expect(next).not.toBe(token);
  expect((await preview(next)).json.state).toBe('open');
  expect(JSON.stringify(await everything())).not.toContain(next);
  expect(outbox.filter(m => m.text.includes('/invite/'))).toHaveLength(1);
});

it("another workspace can't make a link, and neither can a member who couldn't invite them", async () => {
  const { ws, id } = await invited();
  const other = await workspaceFor('ani@mail.com');
  expect((await post(`/api/w/${other.slug}/invites/${id}/link`, {}, other.cookie)).status).toBe(404);
  expect((await post(`/api/w/${ws.slug}/invites/${id}/link`, {}, other.cookie)).status).toBe(404);
  await cmd(ws, 'member.invite', { people: [{ id: uuid(), email: 'dedi@mail.com' }], role: 'member' });
  const cookie = await signedIn('dedi@mail.com');
  await accept(newestToken(), cookie);
  expect((await post(`/api/w/${ws.slug}/invites/${id}/link`, {}, cookie)).status).toBe(403);
  expect(await refused({ ...ws, cookie }, 'member.resendInvite', { id })).toEqual([403, "You don't have permission to do that."]);
});

it('an invited person may sign up', async () => {
  expect((await signUp('tamu@asing.com')).status).toBe(403);
  const { ws, id, token } = await invited('tamu@asing.com');
  expect((await signUp('tamu@asing.com')).status).toBe(200);
  await api(linkIn(outbox.findLast(m => m.to === 'tamu@asing.com' && m.subject.startsWith('Verify'))));
  const { cookie } = await post('/api/auth/sign-in/email', { email: 'tamu@asing.com', password: 'rahasia-123' });
  expect((await accept(token, cookie)).status).toBe(200);

  const other = uuid();
  await cmd(ws, 'member.invite', { people: [{ id: other, email: 'lain@asing.com' }], role: 'member' });
  await cmd(ws, 'member.remove', { id: other });
  expect((await signUp('lain@asing.com')).status).toBe(403);
  expect(id).not.toBe(other);
});
