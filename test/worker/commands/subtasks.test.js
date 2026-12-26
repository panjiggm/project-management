import { expect, it } from 'vitest';
import { bootstrap, cmd, readTask, withTask } from '../data-helpers.js';

const uuid = () => crypto.randomUUID();
async function withSubtasks(values) {
  const [one, two] = [uuid(), uuid()];
  const at = await withTask({
    ...values,
    subtasks: [
      { id: one, title: 'One' },
      { id: two, title: 'Two' },
    ],
  });
  const titles = async () => (await readTask(at.ws, at.task)).subtasks.map(s => s.title);
  return { ...at, one, two, titles };
}
const lastActivity = async ws => (await bootstrap(ws)).json.activity[0];

it('adds a subtask at the bottom and answers with its task', async () => {
  const { ws, task, titles } = await withSubtasks();
  const r = await cmd(ws, 'subtask.create', { id: uuid(), task, title: ' Three ' });
  expect(r.json.changes[0]).toMatchObject({ entity: 'task', id: task, op: 'put' });
  expect(await titles()).toEqual(['One', 'Two', 'Three']);
  expect(await lastActivity(ws)).toMatchObject({ verb: 'added subtask to', extra: '“Three”', task });
});

it('checks a subtask, and keeps its note as plain text', async () => {
  const { ws, task, one } = await withSubtasks();
  await cmd(ws, 'subtask.update', { id: one, patch: { done: true } });
  expect(await lastActivity(ws)).toMatchObject({ verb: 'completed subtask on', extra: '“One”' });
  await cmd(ws, 'subtask.update', { id: one, patch: { done: false } });
  expect(await lastActivity(ws)).toMatchObject({ verb: 'reopened subtask on', extra: '“One”' });
  const patch = { note: '<b>a</b> & b\n', assignee: ws.memberId, due: '2026-12-31', title: 'Uno' };
  await cmd(ws, 'subtask.update', { id: one, patch });
  expect((await readTask(ws, task)).subtasks[0]).toEqual({ id: one, done: false, ...patch });
  expect((await cmd(ws, 'subtask.update', { id: one, patch: { note: 'x'.repeat(20_001) } })).status).toBe(400);
});

it('puts a deleted subtask back where it was', async () => {
  const { ws, one, titles } = await withSubtasks();
  await cmd(ws, 'subtask.delete', { id: one });
  expect(await titles()).toEqual(['Two']);
  expect((await cmd(ws, 'subtask.update', { id: one, patch: { done: true } })).status).toBe(404);
  await cmd(ws, 'subtask.restore', { id: one });
  expect(await titles()).toEqual(['One', 'Two']);
});

it('turns a subtask into a task', async () => {
  const { ws, project, task, one, two, titles } = await withSubtasks({ labels: ['qa'], priority: 'high', assignee: null });
  await cmd(ws, 'subtask.update', { id: one, patch: { done: true, due: '2026-12-31', note: 'a <b> & "c"', assignee: ws.memberId } });
  const [first, second] = [uuid(), uuid()];
  const r = await cmd(ws, 'subtask.promote', { id: one, newId: first });
  expect(
    r.json.changes
      .filter(c => c.entity === 'task')
      .map(c => c.id)
      .sort(),
  ).toEqual([task, first].sort());
  expect(await readTask(ws, first)).toMatchObject({
    key: 'WR-2',
    project,
    title: 'One',
    status: 'done',
    completedAt: expect.any(Number),
    due: '2026-12-31',
    assignee: ws.memberId,
    priority: 'high',
    labels: ['qa'],
    desc: '<p>a &lt;b&gt; &amp; "c"</p>',
  });
  expect(await titles()).toEqual(['Two']);
  expect(await lastActivity(ws)).toMatchObject({ verb: 'converted a subtask of', extra: 'into WR-2', task });
  await cmd(ws, 'subtask.update', { id: two, patch: { title: 'x'.repeat(250) } });
  expect((await cmd(ws, 'subtask.promote', { id: two, newId: second })).status).toBe(200);
  expect(await readTask(ws, second)).toMatchObject({ status: 'todo', desc: '', assignee: null });
});
