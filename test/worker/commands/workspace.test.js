import { env, exports } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { api } from '../helpers.js';
import { listen } from '../live-helpers.js';
import { aProject, bootstrap, cmd, heard, refused, threePeople, workspaceFor } from '../data-helpers.js';

const NO = [403, "You don't have permission to do that."];
const ask = who =>
  exports.default.fetch(new Request(`${env.APP_URL}/api/w/${who.slug}/live`, { headers: { upgrade: 'websocket', origin: env.APP_URL, cookie: who.cookie } }));

it('changes the name, color and permissions', async () => {
  const { ws, sari } = await threePeople();
  const r = await cmd(ws, 'workspace.update', { patch: { name: ' Kopi ', color: '#C54B78', permCreate: false } });
  const [change] = (await heard(sari, r.json.seq - 1)).changes;
  expect(change).toMatchObject({ entity: 'workspace', data: { name: 'Kopi', color: '#C54B78', permCreate: false, permGuests: true, role: 'member' } });
  expect(await refused(sari, 'project.create', aProject(sari))).toEqual(NO);
  expect((await refused(ws, 'workspace.update', { patch: { name: 'x'.repeat(61) } }))[0]).toBe(400);
  expect((await refused(ws, 'workspace.update', { patch: { slug: 'other' } }))[0]).toBe(400);
});

it('is only changed by admins, and deleted by the owner', async () => {
  const { ws, sari, ani } = await threePeople();
  const change = { patch: { name: 'Mine' } };
  for (const who of [sari, ani]) expect(await refused(who, 'workspace.update', change)).toEqual(NO);
  await cmd(ws, 'member.setRole', { id: sari.memberId, role: 'admin' });
  expect((await cmd(sari, 'workspace.update', change)).status).toBe(200);
  expect(await refused(sari, 'workspace.delete', { name: 'Mine' })).toEqual(NO);
  expect(await refused(ws, 'workspace.delete', { name: 'mine' })).toEqual([400, 'Type the name of the workspace to delete it.']);
});

it('nobody can open a deleted workspace', async () => {
  const { ws, sari } = await threePeople();
  const other = await workspaceFor('dedi@mail.com');
  const [a, b, c] = [listen(await ask(ws)), listen(await ask(sari)), listen(await ask(other))];
  expect((await cmd(ws, 'workspace.delete', { name: 'Studio' })).status).toBe(200);
  expect([(await a.closed).code, (await b.closed).code]).toEqual([4401, 4401]);
  expect(c.ws.readyState).toBe(1);
  for (const who of [ws, sari]) {
    expect((await bootstrap(who)).status).toBe(404);
    expect((await api(`/api/w/${who.slug}/changes?since=0`, { cookie: who.cookie })).status).toBe(404);
    expect((await ask(who)).status).toBe(404);
    expect((await cmd(who, 'project.create', aProject(who))).status).toBe(404);
    expect((await api('/api/me', { cookie: who.cookie })).json.workspaces).toEqual([]);
  }
});
