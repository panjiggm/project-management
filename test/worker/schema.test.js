import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { getDb } from '../../worker/db/index.js';
import { changeLog, comment, file, member, notification, project, reaction, task, taskKeyAlias, team, workspace } from '../../worker/db/schema.js';

const ws = { id: 'w1', name: 'Kopi', slug: 'kopi', color: '#5A67D8' };

it('fills the workspace defaults', async () => {
  const db = getDb(env);
  await db.insert(workspace).values(ws);
  const [row] = await db.select().from(workspace);
  expect(row).toMatchObject({ seq: 0, permCreate: true, permGuests: true, deletedAt: null });
  expect(row.createdAt).toBeGreaterThan(Date.now() - 60_000);
});

it('refuses a second workspace with the same slug', async () => {
  const db = getDb(env);
  await db.insert(workspace).values(ws);
  await expect(db.insert(workspace).values({ ...ws, id: 'w2' })).rejects.toThrow();
});

it('allows an email only once per workspace, and before it has an account', async () => {
  const db = getDb(env);
  await db.insert(workspace).values(ws);
  const m = { workspaceId: 'w1', email: 'sari@mail.com', name: 'Sari', role: 'member', status: 'invited' };
  await db.insert(member).values({ id: 'm1', ...m });
  await expect(db.insert(member).values({ id: 'm2', ...m })).rejects.toThrow();
});

const p1 = { id: 'p1', workspaceId: 'w1', key: 'WEB', name: 'Web', icon: 'globe', color: 'blue' };
const t1 = { id: 't1', workspaceId: 'w1', projectId: 'p1', key: 'WEB-1', title: 'One', position: 1.5 };
async function twoWorkspaces() {
  const db = getDb(env);
  await db.insert(workspace).values([ws, { ...ws, id: 'w2', slug: 'teh' }]);
  return db;
}

it('allows a project key once per workspace', async () => {
  const db = await twoWorkspaces();
  await db.insert(project).values(p1);
  await db.insert(project).values({ ...p1, id: 'p2', workspaceId: 'w2' });
  await expect(db.insert(project).values({ ...p1, id: 'p3' })).rejects.toThrow();
});

it('allows a task key and an old task key once per workspace', async () => {
  const db = await twoWorkspaces();
  await db.insert(project).values([p1, { ...p1, id: 'p2', workspaceId: 'w2' }]);
  await db.insert(task).values(t1);
  await db.insert(task).values({ ...t1, id: 't2', workspaceId: 'w2', projectId: 'p2' });
  await expect(db.insert(task).values({ ...t1, id: 't3' })).rejects.toThrow();
  await db.insert(taskKeyAlias).values({ workspaceId: 'w1', key: 'OLD-1', taskId: 't1' });
  await db.insert(taskKeyAlias).values({ workspaceId: 'w2', key: 'OLD-1', taskId: 't2' });
  await expect(db.insert(taskKeyAlias).values({ workspaceId: 'w1', key: 'OLD-1', taskId: 't1' })).rejects.toThrow();
});

it('fills the project and task defaults and keeps a position between two others', async () => {
  const db = await twoWorkspaces();
  await db.insert(project).values(p1);
  await db.insert(task).values(t1);
  expect(await db.select().from(project)).toMatchObject([{ status: 'planning', access: 'workspace', taskSeq: 0, description: '', deletedAt: null }]);
  expect(await db.select().from(task)).toMatchObject([{ position: 1.5, description: '', status: 'todo', priority: 'none', nextTaskId: null }]);
});

it('refuses a second change with the same number', async () => {
  const db = await twoWorkspaces();
  const row = { workspaceId: 'w1', seq: 1, ordinal: 0, commandId: 'c1', entity: 'task', entityId: 't1', op: 'put' };
  await db.insert(changeLog).values(row);
  await db.insert(changeLog).values({ ...row, ordinal: 1 });
  await expect(db.insert(changeLog).values({ ...row, commandId: 'c2' })).rejects.toThrow();
});

it('keeps what teams need, and lets a person react once with the same emoji', async () => {
  const db = await twoWorkspaces();
  await db.insert(member).values({ id: 'm1', workspaceId: 'w1', email: 'a@mail.com', name: 'A', role: 'member', status: 'active' });
  await db.insert(project).values(p1);
  await db.insert(task).values(t1);
  await db.insert(team).values({ id: 'tm1', workspaceId: 'w1', name: 'Growth', icon: 'users', color: 'teal' });
  await db.insert(comment).values({ id: 'c1', workspaceId: 'w1', taskId: 't1', authorId: 'm1', body: 'Hi' });
  expect(await db.select().from(comment)).toMatchObject([{ mentions: [], deletedAt: null }]);
  const like = { workspaceId: 'w1', commentId: 'c1', memberId: 'm1', emoji: '👍' };
  await db.insert(reaction).values(like);
  await expect(db.insert(reaction).values(like)).rejects.toThrow();
  await db.insert(notification).values({ id: 'n1', workspaceId: 'w1', memberId: 'm1', type: 'mention', text: 'mentioned you in' });
  expect(await db.select().from(notification)).toMatchObject([{ readAt: null, snippet: '', taskId: null }]);
});

it('does not let anything with files be deleted from the database', async () => {
  const db = await twoWorkspaces();
  await db.insert(member).values({ id: 'm1', workspaceId: 'w1', email: 'a@mail.com', name: 'A', role: 'member', status: 'active' });
  await db.insert(project).values(p1);
  await db.insert(task).values(t1);
  await db.insert(file).values({ id: 'f1', workspaceId: 'w1', projectId: 'p1', taskId: 't1', name: 'a.pdf', sizeBytes: 1, uploadedBy: 'm1' });
  expect(await db.select().from(file)).toMatchObject([{ status: 'pending', deletedAt: null }]);
  for (const [table, id] of [
    [task, 't1'],
    [project, 'p1'],
    [workspace, 'w1'],
  ])
    await expect(db.delete(table).where(eq(table.id, id))).rejects.toThrow();
  await db.delete(file);
  await db.delete(project).where(eq(project.id, 'p1'));
  expect(await db.select().from(task)).toEqual([]);
});
