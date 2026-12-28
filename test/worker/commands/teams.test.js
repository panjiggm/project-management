import { expect, it } from 'vitest';
import { bootstrap, cmd, everything, heard, projectOf, refused, threePeople } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();
const aTeam = (values = {}) => ({ id: uuid(), name: 'Growth', desc: 'Email and ads', icon: 'users', color: 'teal', members: [], ...values });
const teamOf = async (who, id) => (await bootstrap(who)).json.members.find(m => m.id === id).team;

it('makes a team, and moves people from their old one', async () => {
  const { ws, sari } = await threePeople();
  const first = aTeam({ name: ' Growth ', members: [ws.memberId, sari.memberId] });
  const r = await cmd(ws, 'team.create', first);
  expect(r.status).toBe(200);
  expect(r.json.changes.map(c => c.entity).sort()).toEqual(['people', 'teams']);
  expect((await bootstrap(sari)).json.teams).toEqual([{ id: first.id, name: 'Growth', desc: 'Email and ads', icon: 'users', color: 'teal' }]);
  const second = aTeam({ name: 'Design', members: [sari.memberId] });
  await cmd(ws, 'team.create', second);
  expect([await teamOf(ws, ws.memberId), await teamOf(ws, sari.memberId)]).toEqual([first.id, second.id]);
});

it('changes a team, and who is in it', async () => {
  const { ws, sari } = await threePeople();
  const t = aTeam({ members: [ws.memberId] });
  await cmd(ws, 'team.create', t);
  await cmd(ws, 'team.update', { id: t.id, patch: { name: 'GROWTH', color: 'rose', members: [sari.memberId] } });
  expect((await bootstrap(ws)).json.teams).toMatchObject([{ name: 'GROWTH', color: 'rose', desc: 'Email and ads' }]);
  expect([await teamOf(ws, ws.memberId), await teamOf(ws, sari.memberId)]).toEqual(['', t.id]);
  await cmd(ws, 'team.update', { id: t.id, patch: { desc: '' } });
  expect(await teamOf(ws, sari.memberId)).toBe(t.id);
});

it('deletes a team, and leaves its people and projects without one', async () => {
  const { ws, sari, project } = await threePeople();
  const t = aTeam({ members: [sari.memberId] });
  await cmd(ws, 'team.create', t);
  await cmd(ws, 'project.update', { id: project, patch: { team: t.id } });
  const r = await cmd(ws, 'team.delete', { id: t.id });
  expect((await bootstrap(ws)).json.teams).toEqual([]);
  expect(await teamOf(ws, sari.memberId)).toBe('');
  expect((await projectOf(ws, project)).team).toBe('');
  expect((await heard(sari, r.json.seq - 1)).changes.map(c => c.entity).sort()).toEqual(['people', 'project', 'teams']);
});

it('refuses a name that is taken, a guest and a wrong icon or color', async () => {
  const { ws, ani } = await threePeople();
  const [t, other] = [aTeam(), aTeam({ name: 'Design' })];
  await cmd(ws, 'team.create', t);
  await cmd(ws, 'team.create', other);
  const TAKEN = [400, 'There is already a team with that name.'];
  expect(await refused(ws, 'team.create', aTeam({ name: 'growth' }))).toEqual(TAKEN);
  expect(await refused(ws, 'team.update', { id: other.id, patch: { name: 'GROWTH' } })).toEqual(TAKEN);
  const GUEST = [400, "Guests can't be in a team."];
  expect(await refused(ws, 'team.create', aTeam({ name: 'X', members: [ani.memberId] }))).toEqual(GUEST);
  expect(await refused(ws, 'team.update', { id: t.id, patch: { members: [ani.memberId] } })).toEqual(GUEST);
  for (const wrong of [{ name: ' ' }, { name: 'x'.repeat(81) }, { desc: 'x'.repeat(201) }, { icon: 'skull' }, { color: 'red' }])
    expect([wrong, (await refused(ws, 'team.create', aTeam({ name: 'Y', ...wrong })))[0]]).toEqual([wrong, 400]);
});

it('only the owner and admins manage teams', async () => {
  const { ws, sari, ani } = await threePeople();
  const t = aTeam();
  await cmd(ws, 'team.create', t);
  const before = await everything();
  for (const who of [sari, ani])
    for (const [type, payload] of [
      ['team.create', aTeam({ name: 'Mine' })],
      ['team.update', { id: t.id, patch: { name: 'Mine' } }],
      ['team.delete', { id: t.id }],
    ])
      expect((await refused(who, type, payload))[0]).toBe(403);
  expect(await everything()).toEqual(before);
  await cmd(ws, 'member.setRole', { id: sari.memberId, role: 'admin' });
  expect((await cmd(sari, 'team.delete', { id: t.id })).status).toBe(200);
});
