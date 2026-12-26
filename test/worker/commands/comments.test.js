import { expect, it } from 'vitest';
import { aProject, bootstrap, cmd, heard, letIn, refused, threePeople, workspaceFor } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();
const NO = [403, "You don't have permission to do that."];
const GONE = [404, 'That comment was deleted or you no longer have access to it.'];
const say = (task, values = {}) => ({ id: uuid(), task, text: 'Looks good', mentions: [], ...values });
const comments = async who => (await bootstrap(who)).json.comments;
const inbox = async who => (await bootstrap(who)).json.notifications;

it('saves a comment for everyone who can open the project', async () => {
  const { ws, sari, ani, project, task } = await threePeople();
  await letIn(ani, project, 'comment');
  const c = say(task, { text: '  <b>Hi</b> & hello  ' });
  const r = await cmd(ani, 'comment.create', c);
  expect(r.status).toBe(200);
  const saved = { id: c.id, task, by: ani.memberId, text: '<b>Hi</b> & hello', mentions: [], re: {} };
  for (const who of [ws, sari, ani]) expect(await comments(who)).toMatchObject([saved]);
  expect((await heard(sari, r.json.seq - 1)).changes).toContainEqual(expect.objectContaining({ entity: 'comment', id: c.id, op: 'put' }));
  expect((await bootstrap(ws)).json.activity[0]).toMatchObject({ verb: 'commented on', task, by: ani.memberId });
});

it('refuses an empty or endless comment', async () => {
  const { ws, task } = await threePeople();
  expect(await refused(ws, 'comment.create', say(task, { text: ' \n ' }))).toEqual([400, 'Write something first']);
  expect(await refused(ws, 'comment.create', say(task, { text: 'x'.repeat(10_001) }))).toEqual([400, 'Use at most 10,000 characters']);
});

it('is not for people who may only look', async () => {
  const { ws, ani, project, task } = await threePeople();
  expect((await refused(ani, 'comment.create', say(task)))[0]).toBe(404);
  await letIn(ani, project, 'view');
  expect(await refused(ani, 'comment.create', say(task))).toEqual(NO);
  const c = say(task);
  await cmd(ws, 'comment.create', c);
  expect(await refused(ani, 'comment.react', { id: c.id, emoji: '👍', on: true })).toEqual(NO);
  expect((await comments(ani)).map(x => x.id)).toEqual([c.id]);
});

it('the author or someone with full access deletes and restores it', async () => {
  const { ws, sari, ani, project, task } = await threePeople();
  await letIn(ani, project, 'comment');
  const [his, hers] = [say(task), say(task)];
  await cmd(ws, 'comment.create', his);
  await cmd(sari, 'comment.create', hers);
  for (const who of [sari, ani]) expect(await refused(who, 'comment.delete', { id: his.id })).toEqual(NO);
  expect((await cmd(sari, 'comment.delete', { id: hers.id })).status).toBe(200);
  expect((await comments(ws)).map(c => c.id)).toEqual([his.id]);
  expect(await refused(sari, 'comment.delete', { id: hers.id })).toEqual(GONE);
  expect(await refused(ani, 'comment.restore', { id: hers.id })).toEqual(NO);
  expect((await cmd(ws, 'comment.restore', { id: hers.id })).status).toBe(200);
  expect((await cmd(ws, 'comment.delete', { id: hers.id })).status).toBe(200);
});

it('adds and removes a reaction, once per person', async () => {
  const { ws, sari, task } = await threePeople();
  const c = say(task);
  await cmd(ws, 'comment.create', c);
  const react = (who, on, emoji = '🎉') => cmd(who, 'comment.react', { id: c.id, emoji, on });
  for (const who of [ws, sari, sari]) await react(who, true);
  expect((await comments(ws))[0].re).toEqual({ '🎉': [ws.memberId, sari.memberId] });
  await react(ws, false);
  expect((await comments(ws))[0].re).toEqual({ '🎉': [sari.memberId] });
  expect((await react(ws, true, '💩')).status).toBe(400);
  expect(await inbox(ws)).toEqual([]);
});

it('ignores a mention of someone without access', async () => {
  const { ws, sari, ani, task } = await threePeople();
  const other = await workspaceFor('dedi@mail.com');
  const c = say(task, { mentions: [sari.memberId, ani.memberId, other.memberId, uuid()] });
  expect((await cmd(ws, 'comment.create', c)).status).toBe(200);
  expect((await comments(ws))[0].mentions).toEqual([sari.memberId]);
  for (const who of [ani, other]) expect(await inbox(who)).toEqual([]);
});

it('forgets the notification with its comment', async () => {
  const { ws, sari, task } = await threePeople();
  const c = say(task, { mentions: [sari.memberId] });
  await cmd(ws, 'comment.create', c);
  const before = await inbox(sari);
  expect(before).toHaveLength(1);
  const gone = await cmd(ws, 'comment.delete', { id: c.id });
  expect((await heard(sari, gone.json.seq - 1)).changes).toContainEqual(expect.objectContaining({ entity: 'inbox', data: [] }));
  const back = await cmd(ws, 'comment.restore', { id: c.id });
  expect((await heard(sari, back.json.seq - 1)).changes).toContainEqual(expect.objectContaining({ entity: 'inbox', data: before }));
});

it('comments come back with their task, and follow it to another project', async () => {
  const { ws, sari, project, task } = await threePeople();
  const c = say(task, { mentions: [sari.memberId] });
  await cmd(ws, 'comment.create', c);
  const news = async r => (await heard(sari, r.json.seq - 1)).changes.filter(x => ['comment', 'inbox'].includes(x.entity));
  expect(await news(await cmd(ws, 'task.delete', { ids: [task] }))).toContainEqual(expect.objectContaining({ entity: 'inbox', data: [] }));
  const restored = await news(await cmd(ws, 'task.restore', { ids: [task] }));
  expect(restored.map(x => [x.entity, x.op]).sort()).toEqual([
    ['comment', 'put'],
    ['inbox', 'put'],
  ]);
  const secret = aProject(ws, { name: 'Secret' });
  await cmd(ws, 'project.create', secret);
  await cmd(ws, 'project.setAccess', { id: secret.id, access: 'private' });
  expect(await news(await cmd(ws, 'task.move', { id: task, project: secret.id }))).toMatchObject([
    { entity: 'comment', op: 'delete' },
    { entity: 'inbox', data: [] },
  ]);
  expect((await news(await cmd(ws, 'task.move', { id: task, project }))).map(x => x.op)).toEqual(['put', 'put']);
});
