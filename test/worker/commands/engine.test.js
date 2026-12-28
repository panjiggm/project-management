import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { COMMANDS } from '../../../worker/commands/index.js';
import { api, count } from '../helpers.js';
import { runCommand } from '../../../worker/commands/engine.js';
import { task } from '../../../worker/db/schema.js';
import { ApiError } from '../../../worker/http.js';
import { aProject, aTask, bootstrap, cmd, everything, memberOf, withProject, workspaceFor } from '../data-helpers.js';

const BUDI = 'budi@mail.com';
afterEach(() => {
  vi.restoreAllMocks();
  delete COMMANDS['test.broken'];
  delete COMMANDS['test.any'];
});

it('runs a command once, however often it arrives', async () => {
  const ws = await workspaceFor(BUDI);
  const id = crypto.randomUUID();
  const first = await cmd(ws, 'project.create', aProject(ws), id);
  expect(first.status).toBe(200);
  expect(first.json).toMatchObject({ seq: 1, changes: expect.arrayContaining([expect.objectContaining({ entity: 'project', op: 'put' })]) });
  const again = await cmd(ws, 'project.create', first.payload, id);
  expect(again.status).toBe(200);
  expect(again.json).toEqual(first.json);
  expect(await count('project')).toBe(1);
  expect(await count('activity')).toBe(1);
  expect((await bootstrap(ws)).json.seq).toBe(1);
});

it('runs a command once when both copies arrive together', async () => {
  const ws = await workspaceFor(BUDI);
  const id = crypto.randomUUID();
  const payload = aProject(ws);
  const [a, b] = await Promise.all([cmd(ws, 'project.create', payload, id), cmd(ws, 'project.create', payload, id)]);
  expect([a.status, b.status]).toEqual([200, 200]);
  expect(a.json).toEqual(b.json);
  expect(await count('project')).toBe(1);
});

it('gives every command its own number when they arrive together', async () => {
  const ws = await workspaceFor(BUDI);
  const all = await Promise.all(['A one', 'B two', 'C three', 'D four'].map(name => cmd(ws, 'project.create', aProject(ws, { name }))));
  expect(all.map(r => r.status)).toEqual([200, 200, 200, 200]);
  expect(all.map(r => r.json.seq).sort()).toEqual([1, 2, 3, 4]);
});

it('saves twenty commands sent at the same moment', async () => {
  const { ws, project } = await withProject();
  const all = await Promise.all(Array.from({ length: 20 }, () => cmd(ws, 'task.create', aTask(project))));
  expect(all.map(r => r.status)).toEqual(Array(20).fill(200));
  expect(new Set(all.map(r => r.json.seq)).size).toBe(20);
  expect(new Set((await bootstrap(ws)).json.tasks.map(t => t.key)).size).toBe(20);
});

it('saves nothing when one statement fails, and keeps what people typed out of the log', async () => {
  const ws = await workspaceFor(BUDI);
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  COMMANDS['test.broken'] = {
    payload: COMMANDS['project.create'].payload,
    run: async (ctx, payload) => {
      await COMMANDS['project.create'].run(ctx, payload);
      ctx.write(ctx.db.run(`insert into project (id) values ('${payload.name}')`));
    },
  };
  const before = await everything();
  const r = await cmd(ws, 'test.broken', aProject(ws, { name: 'Rahasia besar' }));
  expect([r.status, r.json.error.code]).toEqual([500, 'INTERNAL']);
  expect(await everything()).toEqual(before);
  expect(error).toHaveBeenCalled();
  expect(JSON.stringify(error.mock.calls)).not.toContain('Rahasia');
});

it('answers 400 for an unknown type and for a wrong payload', async () => {
  const ws = await workspaceFor(BUDI);
  const code = async (type, payload) => {
    const r = await cmd(ws, type, payload);
    return [r.status, r.json.error.code];
  };
  expect(await code('project.explode', {})).toEqual([400, 'UNKNOWN_COMMAND']);
  expect(await code('constructor', {})).toEqual([400, 'UNKNOWN_COMMAND']);
  expect(await code('project.create', aProject(ws, { extra: 1 }))).toEqual([400, 'INVALID']);
  expect((await cmd(ws, 'project.create', aProject(ws), 'not-a-uuid')).status).toBe(400);
});

it('answers 409 when the id is already used, also by another workspace', async () => {
  const ws = await workspaceFor(BUDI);
  const other = await workspaceFor('sari@mail.com');
  const payload = aProject(ws);
  await cmd(ws, 'project.create', payload);
  for (const who of [ws, other]) {
    const r = await cmd(who, 'project.create', { ...payload, lead: who.memberId });
    expect([r.status, r.json.error.code]).toEqual([409, 'ID_TAKEN']);
  }
  expect(await count('project')).toBe(1);
});

it("answers 404 in someone else's workspace and 401 without a session", async () => {
  const ws = await workspaceFor(BUDI);
  const other = await workspaceFor('sari@mail.com');
  expect((await cmd({ ...ws, cookie: other.cookie }, 'project.create', aProject(ws))).status).toBe(404);
  expect((await cmd({ ...ws, cookie: undefined }, 'project.create', aProject(ws))).status).toBe(401);
  expect(await count('project')).toBe(0);
});

it('refuses a body over 1 MB', async () => {
  const ws = await workspaceFor(BUDI);
  const r = await api(`/api/w/${ws.slug}/commands`, {
    method: 'POST',
    cookie: ws.cookie,
    headers: { 'content-type': 'application/json' },
    rawBody: `"${'x'.repeat(1_100_000)}"`,
  });
  expect([r.status, r.json.error.code]).toEqual([413, 'TOO_LARGE']);
});

it('gives up with an answer the browser tries again when others keep going first', async () => {
  const ws = await workspaceFor(BUDI);
  COMMANDS['test.broken'] = {
    payload: COMMANDS['project.create'].payload,
    run: async ctx => {
      await env.DB.prepare('insert into change_log (workspace_id, seq, ordinal, command_id, entity, entity_id, op) values (?, ?, 0, ?, ?, ?, ?)')
        .bind(ws.id, ctx.seq + 1, crypto.randomUUID(), 'x', 'x', 'put')
        .run();
      ctx.changed('project', 'x');
      await env.DB.prepare('update workspace set seq = seq + 1').run();
    },
  };
  const r = await cmd(ws, 'test.broken', aProject(ws));
  expect([r.status, r.json.error.code]).toEqual([503, 'BUSY']);
});

/* A command that does whatever a test needs. */
const doing = run => (COMMANDS['test.any'] = { payload: z.strictObject({}), run });
const changesFor = async (ws, since = 0) => (await api(`/api/w/${ws.slug}/changes?since=${since}`, { cookie: ws.cookie })).json.changes;

it('keeps a change for one person out of the other answers', async () => {
  const { ws, project } = await withProject();
  const sari = await memberOf(ws, 'sari@mail.com');
  doing(async ctx => ctx.changed('project', project, { projectId: project, only: sari.memberId }));
  const id = crypto.randomUUID();
  const r = await cmd(ws, 'test.any', {}, id);
  expect(r.json).toEqual({ seq: 2, changes: [] });
  expect((await cmd(ws, 'test.any', {}, id)).json).toEqual({ seq: 2, changes: [] });
  expect(await changesFor(ws, 1)).toEqual([]);
  expect((await changesFor(sari, 1)).map(c => c.id)).toEqual([project]);
});

it('records the same thing for two people', async () => {
  const { ws, project } = await withProject();
  const sari = await memberOf(ws, 'sari@mail.com');
  doing(async ctx => {
    ctx.changed('project', project, { projectId: project, only: ws.memberId });
    ctx.changed('project', project, { projectId: project, only: sari.memberId, op: 'resync' });
  });
  expect((await cmd(ws, 'test.any', {})).json.changes.map(c => [c.id, c.op])).toEqual([[project, 'put']]);
  expect(await changesFor(sari, 1)).toEqual([{ op: 'resync' }]);
});

it('uses the role someone has now', async () => {
  const ws = await workspaceFor(BUDI);
  const sari = await memberOf(ws, 'sari@mail.com', 'guest');
  const command = { id: crypto.randomUUID(), type: 'project.create', payload: aProject(ws) };
  await expect(runCommand(env, { ...sari, role: 'admin' }, command)).rejects.toMatchObject({ status: 403 });
  expect(await count('project')).toBe(0);
});

it('refuses someone who was removed a moment ago', async () => {
  const ws = await workspaceFor(BUDI);
  const sari = await memberOf(ws, 'sari@mail.com');
  await env.DB.prepare("update member set status = 'removed' where id = ?").bind(sari.memberId).run();
  const command = { id: crypto.randomUUID(), type: 'project.create', payload: aProject(ws) };
  await expect(runCommand(env, sari, command)).rejects.toMatchObject({ status: 404 });
  expect(await count('change_log')).toBe(0);
});

it('runs work after saving once, and only when it was saved', async () => {
  const { ws, project } = await withProject();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const done = [];
  doing(async ctx => {
    ctx.changed('project', project, { projectId: project });
    ctx.after(async () => {
      done.push(ctx.seq);
      ctx.reply({ note: 'hi' });
    });
    ctx.after(async () => {
      throw new Error('mail is down');
    });
  });
  const all = await Promise.all([cmd(ws, 'test.any', {}), cmd(ws, 'test.any', {}), cmd(ws, 'test.any', {})]);
  expect(all.map(r => [r.status, r.json.reply])).toEqual(Array(3).fill([200, { note: 'hi' }]));
  expect(done.sort()).toEqual([1, 2, 3]);
});

it('runs the check again when another change came first', async () => {
  const { ws, project } = await withProject();
  const { payload: t } = await cmd(ws, 'task.create', aTask(project, { title: 'Old' }));
  const seen = [];
  const check = async ctx => {
    const [row] = await ctx.db.select().from(task).where(eq(task.id, t.id));
    seen.push([ctx.seq, row.title]);
    if (seen.length === 1) await cmd(ws, 'task.update', { id: t.id, patch: { title: 'New' } });
  };
  const command = { id: crypto.randomUUID(), type: 'task.update', payload: { id: t.id, patch: { priority: 'high' } } };
  const { seq } = await runCommand(env, ws, command, { check });
  expect(seen).toEqual([
    [2, 'Old'],
    [3, 'New'],
  ]);
  expect(seq).toBe(4);
  // Sent again it is already saved, so there is nothing left to refuse.
  expect((await runCommand(env, ws, command, { check })).seq).toBe(4);
  expect(seen).toHaveLength(2);
});

it('saves nothing when the check refuses', async () => {
  const ws = await workspaceFor(BUDI);
  const before = await everything();
  const run = vi.spyOn(COMMANDS['project.create'], 'run');
  const check = async () => {
    throw new ApiError(409, 'STALE', 'Read it again.');
  };
  const command = { id: crypto.randomUUID(), type: 'project.create', payload: aProject(ws) };
  await expect(runCommand(env, ws, command, { check })).rejects.toMatchObject({ status: 409, code: 'STALE' });
  expect(run).not.toHaveBeenCalled();
  expect(await everything()).toEqual(before);
});
