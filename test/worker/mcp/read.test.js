import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { beforeEach, expect, it } from 'vitest';
import { textHash } from '../../../shared/text-hash.js';
import { LABELS, PRIOS, STATUSES } from '../../../shared/vocab.js';
import { parsePath } from '../../../src/shell/routes.js';
import { getDb, insertMany } from '../../../worker/db/index.js';
import { member, milestone, project, projectMember, subtask, task, taskDep, taskKeyAlias, taskLabel } from '../../../worker/db/schema.js';
import { outbox } from '../../../worker/email/send.js';
import { taskIdsOf } from '../../../worker/mcp/refs.js';
import { countByStatus, searchTasks } from '../../../worker/read/search.js';
import { bootstrap, insertComment, insertProject, insertTask, letIn, memberOf, workspaceFor } from '../data-helpers.js';
import { call, connect, send } from '../oauth-helpers.js';

const db = () => getDb(env);
const uuid = () => crypto.randomUUID();
const GONE = what => `That ${what} was deleted or you no longer have access to it.`;

beforeEach(() => {
  outbox.length = 0;
});

/* Someone with Claude connected. ask() uses a tool in the workspace of "who" and expects an answer, no() a refusal. */
async function withClaude(who) {
  const { accessToken } = await connect(who.cookie);
  const use = (tool, args) => call(accessToken, tool, { workspace: who.slug, ...args });
  const ask = async (tool, args) => {
    const { error, data } = await use(tool, args);
    if (error) throw new Error(`${tool}: ${data}`);
    return data;
  };
  const no = async (tool, args) => {
    const { error, data } = await use(tool, args);
    if (!error) throw new Error(`${tool} answered: ${JSON.stringify(data)}`);
    return data;
  };
  const find = async args => (await ask('search_tasks', args)).tasks.map(t => t.key).sort();
  return { ...who, accessToken, ask, no, find };
}
const labelled = (ws, taskId, ...labels) =>
  db()
    .insert(taskLabel)
    .values(labels.map(label => ({ taskId, label, workspaceId: ws.id })));
const waits = (ws, taskId, ...ids) =>
  db()
    .insert(taskDep)
    .values(ids.map(dependsOnId => ({ taskId, dependsOnId, workspaceId: ws.id })));
const oldKey = (ws, taskId, key) => db().insert(taskKeyAlias).values({ workspaceId: ws.id, taskId, key });

/* Budi owns the workspace, Sari is a member and Ani a guest in WEB. SEC is private, and only Budi is in it. */
async function studio() {
  const ws = await workspaceFor('budi@mail.com');
  const sari = await memberOf(ws, 'sari@mail.com', 'member', 'Sari');
  const ani = await memberOf(ws, 'ani@mail.com', 'guest', 'Ani');
  const web = await insertProject(ws, { key: 'WEB', name: 'Website', description: 'All about it', createdAt: 1 });
  const ops = await insertProject(ws, { key: 'OPS', name: 'Operations', createdAt: 2 });
  const sec = await insertProject(ws, { key: 'SEC', name: 'Secret plan', access: 'private', createdAt: 3 });
  await letIn(ani, web, 'comment');
  return { ws, sari, ani, web, ops, sec };
}

it('finds tasks by every filter', async () => {
  const { ws, sari, web, ops } = await studio();
  const add = (projectId, key, values) => insertTask(ws, projectId, { key, title: `Task ${key.at(-1)}`, ...values });
  const long = 'Write down everything that was said about the new pages and send it around';
  const one = await add(web, 'WEB-1', { title: 'Reach 100% of the goal', status: 'progress', priority: 'high', assigneeId: ws.memberId, due: '2026-12-10' });
  const two = await add(web, 'WEB-2', { title: 'Rename snake_case', status: 'done', priority: 'low', assigneeId: sari.memberId, due: '2026-12-20' });
  await add(web, 'WEB-3', { title: 'Reach 100 people', due: '2026-12-31' });
  await add(ops, 'OPS-1', { title: long, status: 'backlog', priority: 'high' });
  await add(ops, 'OPS-12', { title: 'Old news', archivedAt: 5 });
  await labelled(ws, one, 'bug', 'design');
  await labelled(ws, two, 'qa');
  const { find, no } = await withClaude(ws);

  expect(await find()).toEqual(['OPS-1', 'WEB-1', 'WEB-2', 'WEB-3']);
  expect(await find({ text: 'rEACH' })).toEqual(['WEB-1', 'WEB-3']);
  expect(await find({ text: '100%' })).toEqual(['WEB-1']);
  expect(await find({ text: '_' })).toEqual(['WEB-2']);
  expect(long.length).toBeGreaterThan(50);
  expect(await find({ text: long })).toEqual(['OPS-1']);
  expect(await find({ text: `${long}!` })).toEqual([]);
  expect(await find({ text: 'web-2' })).toEqual(['WEB-2']);
  expect(await find({ project: 'web' })).toEqual(['WEB-1', 'WEB-2', 'WEB-3']);
  expect(await find({ status: ['done', 'progress'] })).toEqual(['WEB-1', 'WEB-2']);
  expect(await find({ priority: ['high'] })).toEqual(['OPS-1', 'WEB-1']);
  expect(await find({ label: ['bug', 'qa'] })).toEqual(['WEB-1', 'WEB-2']);
  expect(await find({ assignee: 'me' })).toEqual(['WEB-1']);
  expect(await find({ assignee: sari.memberId })).toEqual(['WEB-2']);
  expect(await find({ assignee: null })).toEqual(['OPS-1', 'WEB-3']);
  expect(await find({ due_from: '2026-12-20' })).toEqual(['WEB-2', 'WEB-3']);
  expect(await find({ due_to: '2026-12-20' })).toEqual(['WEB-1', 'WEB-2']);
  expect(await find({ archived: true })).toEqual(['OPS-1', 'OPS-12', 'WEB-1', 'WEB-2', 'WEB-3']);
  expect(await find({ archived: false, project: 'OPS' })).toEqual(['OPS-1']);
  expect(await find({ priority: ['high'], project: 'WEB' })).toEqual(['WEB-1']);
  expect(await find({ due_from: '2026-12-11', due_to: '2026-12-30' })).toEqual(['WEB-2']);
  // An empty list is what a model sends when it doesn't want the filter.
  expect(await find({ status: [], priority: [], label: [], text: '' })).toHaveLength(4);

  // A filter that is misspelled would otherwise be left out, and the answer would look complete.
  expect(await no('search_tasks', { labels: ['bug'] })).toContain('labels');
  expect(await no('search_tasks', { status: ['open'] })).toContain('progress');
  expect(await no('search_tasks', { due_from: '2026-02-30' })).toContain('YYYY-MM-DD');
  expect(await no('search_tasks', { limit: 101 })).toContain('100');
  expect(await no('search_tasks', { text: 'x'.repeat(251) })).toContain('250');
});

it('gives a task in the list its labels, person and project', async () => {
  const { ws, web } = await studio();
  const values = { title: 'Launch', status: 'review', priority: 'urgent', assigneeId: ws.memberId, start: '2026-12-01', due: '2026-12-02', description: 'x' };
  const id = await insertTask(ws, web, { key: 'WEB-1', ...values });
  await labelled(ws, id, 'qa', 'bug');
  const { ask } = await withClaude(ws);
  expect(await ask('search_tasks')).toEqual({
    total: 1,
    tasks: [
      {
        key: 'WEB-1',
        title: 'Launch',
        project: 'WEB',
        status: 'review',
        priority: 'urgent',
        assignee: { id: ws.memberId, name: 'Budi' },
        start: '2026-12-01',
        due: '2026-12-02',
        labels: ['qa', 'bug'],
      },
    ],
    next_cursor: null,
  });
});

const rowsOf = (ws, projectId, n, values = () => ({})) =>
  Array.from({ length: n }, (_, i) => ({ id: uuid(), workspaceId: ws.id, projectId, key: `MANY-${i + 1}`, title: `Task ${i + 1}`, position: i, ...values(i) }));

it('goes through all pages without gaps or repeats', async () => {
  const { ws, web } = await studio();
  await db().batch(
    insertMany(
      db(),
      task,
      rowsOf(ws, web, 120, () => ({ createdAt: 1000 })),
    ),
  );
  const { ask } = await withClaude(ws);
  const pages = [];
  let cursor;
  do {
    const page = await ask('search_tasks', { limit: 50, ...(cursor && { cursor }) });
    pages.push(page);
    cursor = page.next_cursor;
  } while (cursor && pages.length < 9);
  expect(pages.map(p => [p.total, p.tasks.length])).toEqual([
    [120, 50],
    [120, 50],
    [120, 20],
  ]);
  expect(new Set(pages.flatMap(p => p.tasks.map(t => t.key))).size).toBe(120);
  // Without a limit it is 50. A last page that is full has nothing after it.
  expect((await ask('search_tasks')).tasks).toHaveLength(50);
  expect(await ask('search_tasks', { limit: 100, text: 'MANY-1' })).toMatchObject({ total: 32, next_cursor: null });
  expect((await ask('search_tasks', { limit: 32, text: 'MANY-1' })).next_cursor).toBe(null);
});

it('shows the newest first', async () => {
  const { ws, web } = await studio();
  for (const [key, createdAt] of [
    ['WEB-1', 10],
    ['WEB-2', 30],
    ['WEB-3', 20],
  ])
    await insertTask(ws, web, { key, createdAt });
  const { ask } = await withClaude(ws);
  const first = await ask('search_tasks', { limit: 2 });
  expect(first.tasks.map(t => t.key)).toEqual(['WEB-2', 'WEB-3']);
  expect((await ask('search_tasks', { limit: 2, cursor: first.next_cursor })).tasks.map(t => t.key)).toEqual(['WEB-1']);
});

it('answers a full page with every filter at once', async () => {
  const { ws, web } = await studio();
  const rows = rowsOf(ws, web, 101, () => ({ assigneeId: ws.memberId, due: '2026-12-10' }));
  await db().batch([
    ...insertMany(db(), task, rows),
    ...insertMany(
      db(),
      taskLabel,
      rows.flatMap(t => LABELS.map(l => ({ taskId: t.id, label: l.id, workspaceId: ws.id }))),
    ),
  ]);
  const { ask } = await withClaude(ws);
  const everything = {
    text: 'task',
    project: 'WEB',
    status: STATUSES.map(s => s.id),
    priority: PRIOS.map(p => p.id),
    label: LABELS.map(l => l.id),
    assignee: 'me',
    due_from: '2026-12-01',
    due_to: '2026-12-31',
    archived: true,
    limit: 100,
  };
  const page = await ask('search_tasks', everything);
  expect([page.total, page.tasks.length]).toEqual([101, 100]);
  expect(page.tasks.every(t => t.labels.length === LABELS.length)).toBe(true);
  expect((await ask('search_tasks', { ...everything, cursor: page.next_cursor })).tasks).toHaveLength(1);
});

it('reads only the rows of one workspace', async () => {
  const { ws, web } = await studio();
  const used = [];
  const prepare = sql => ({ bind: (...values) => (used.push([sql, values]), env.DB.prepare(sql).bind(...values)) });
  const DB = new Proxy(env.DB, { get: (d, name) => (name === 'prepare' ? prepare : d[name].bind(d)) });
  const filters = { text: 'a', status: ['todo'], priority: ['none'], label: ['bug'], dueFrom: '2026-12-01', dueTo: '2026-12-31', limit: 50 };
  const cursor = btoa('[1,"x"]');
  await searchTasks({ DB }, { ...ws, role: 'owner' }, { ...filters, cursor });
  await searchTasks({ DB }, { ...ws, role: 'owner' }, { ...filters, cursor, projectId: web, assigneeId: ws.memberId });
  await countByStatus({ DB }, { ...ws, role: 'owner' }, web);
  expect(used).toHaveLength(7);
  for (const [sql, values] of used) {
    const { results } = await env.DB.prepare(`explain query plan ${sql}`)
      .bind(...values)
      .all();
    // A list of values may be read from start to end, a table may not: that would be the rows of everyone.
    const scans = results.map(r => r.detail).filter(detail => detail.startsWith('SCAN') && !detail.startsWith('SCAN json_each'));
    expect(scans, sql).toEqual([]);
  }
});

it('refuses a broken cursor, and shows nothing more with the one of someone else', async () => {
  const { ws, ani, web, sec } = await studio();
  await insertTask(ws, web, { key: 'WEB-1', createdAt: 1 });
  await insertTask(ws, sec, { key: 'SEC-1', createdAt: 2 });
  await insertTask(ws, sec, { key: 'SEC-2', createdAt: 3 });
  const [budi, guest] = [await withClaude(ws), await withClaude(ani)];
  for (const cursor of ['nonsense', '', '!', btoa('[]'), btoa('{"at":1}'), btoa('["1","x"]'), btoa('[1,2]'), btoa('null'), btoa('[1e999,"x"]')])
    expect(await budi.no('search_tasks', { cursor })).toBe('That cursor is not valid. Search again without it.');
  // The filters of the search it is used with decide, not those of the search it came from.
  const { next_cursor: secret } = await budi.ask('search_tasks', { project: 'SEC', limit: 1 });
  expect(await budi.ask('search_tasks', { project: 'WEB', cursor: secret })).toMatchObject({ total: 1, tasks: [{ key: 'WEB-1' }], next_cursor: null });
  const { next_cursor: cursor } = await budi.ask('search_tasks', { limit: 1 });
  expect(await guest.ask('search_tasks', { cursor })).toMatchObject({ total: 1, tasks: [{ key: 'WEB-1' }], next_cursor: null });
});

it('counts only what someone may see', async () => {
  const { ws, sari, ani, web, ops, sec } = await studio();
  const gone = await insertProject(ws, { key: 'DEL', deletedAt: 1 });
  const shelved = await insertProject(ws, { key: 'ARC', archivedAt: 1 });
  await insertTask(ws, web, { key: 'WEB-1' });
  await insertTask(ws, web, { key: 'WEB-2', archivedAt: 1 });
  await insertTask(ws, web, { key: 'WEB-3', deletedAt: 1 });
  await insertTask(ws, ops, { key: 'OPS-1' });
  await insertTask(ws, sec, { key: 'SEC-1' });
  await insertTask(ws, gone, { key: 'DEL-1' });
  await insertTask(ws, shelved, { key: 'ARC-1' });
  // The same words somewhere else.
  const dedi = await workspaceFor('dedi@mail.com');
  await insertTask(dedi, await insertProject(dedi, { key: 'WEB' }), { key: 'WEB-1' });

  const totals = async (who, slug = who.slug) => {
    const { ask } = await withClaude({ ...who, slug });
    return [(await ask('search_tasks')).total, (await ask('search_tasks', { archived: true })).total];
  };
  expect(await totals(ws)).toEqual([3, 5]);
  expect(await totals(sari)).toEqual([2, 4]);
  expect(await totals(ani)).toEqual([1, 2]);
  expect(await totals(dedi)).toEqual([1, 1]);
  const outsider = await withClaude({ ...dedi, slug: ws.slug });
  for (const [tool, args] of [['search_tasks'], ['list_members'], ['list_projects'], ['get_project', { project: 'WEB' }], ['get_task', { task: 'WEB-1' }]]) {
    expect(await outsider.no(tool, args)).toBe(GONE('workspace'));
    expect(await outsider.no(tool, { ...args, workspace: 'tidak-ada' })).toBe(GONE('workspace'));
  }

  // The numbers of a project. Archived tasks don't count, like on its page.
  const { ask } = await withClaude(sari);
  expect((await ask('get_project', { project: 'WEB' })).tasks_by_status).toEqual({ backlog: 0, todo: 1, progress: 0, review: 0, done: 0 });
  expect(await countByStatus(env, { id: ws.id, memberId: sari.memberId, role: 'member' }, sec)).toEqual({
    backlog: 0,
    todo: 0,
    progress: 0,
    review: 0,
    done: 0,
  });
});

it('gives the same answer for a closed project and one that does not exist', async () => {
  const { ws, sari, ani, sec } = await studio();
  await insertTask(ws, sec, { key: 'SEC-1', assigneeId: ws.memberId });
  const deleted = await insertProject(ws, { key: 'DEL', deletedAt: 1 });
  await insertTask(ws, deleted, { key: 'DEL-1' });
  for (const who of [sari, ani]) {
    const { ask, no } = await withClaude(who);
    for (const key of ['SEC', 'DEL', 'NOPE', '', "'"]) {
      expect(await no('get_project', { project: key })).toBe(GONE('project'));
      expect(await no('search_tasks', { project: key })).toBe(GONE('project'));
      expect(await no('get_task', { task: `${key}-1` })).toBe(GONE('task'));
    }
    const { projects } = await ask('list_projects', { include_archived: true });
    expect(projects.map(p => p.key)).not.toContain('SEC');
  }
  // OPS is closed to the guest, but not to the member.
  const guest = await withClaude(ani);
  expect(await guest.no('get_project', { project: 'OPS' })).toBe(GONE('project'));
  // The same for people: one that the guest doesn't know, and one that doesn't exist.
  for (const assignee of [sari.memberId, uuid(), 'Sari']) expect(await guest.no('search_tasks', { assignee })).toBe(GONE('person'));
  expect((await guest.ask('search_tasks', { assignee: ws.memberId })).total).toBe(0);
});

it('finds a task by its old number', async () => {
  const { ws, web } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-7', title: 'Moved here' });
  await oldKey(ws, id, 'OPS-3');
  const { ask } = await withClaude(ws);
  for (const key of ['WEB-7', 'web-7', 'OPS-3', 'ops-3', ' OPS-3 ']) expect(await ask('get_task', { task: key })).toMatchObject({ key: 'WEB-7' });
});

it('looks up many numbers at once, in the order they were given', async () => {
  const { ws, sari, web, sec } = await studio();
  const [one, two] = [await insertTask(ws, web, { key: 'WEB-1' }), await insertTask(ws, web, { key: 'WEB-2' })];
  const closed = await insertTask(ws, sec, { key: 'SEC-1' });
  await oldKey(ws, two, 'OPS-3');
  await oldKey(ws, closed, 'WEB-3');
  const idsFor = (who, keys) => taskIdsOf(env, { id: ws.id, memberId: who.memberId, role: who.role }, keys);
  expect(await idsFor(ws, ['web-3', 'OPS-3', 'WEB-1', 'WEB-2'])).toEqual([closed, two, one, two]);
  // One that is closed stops all of them, also under a number from a project that they can open.
  for (const key of ['SEC-1', 'WEB-3', 'WEB-99']) await expect(idsFor(sari, ['WEB-1', key])).rejects.toThrow(GONE('task'));
});

it('does not tell a guest about a number from a project they are not in', async () => {
  const { ws, sari, ani, web, ops } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-7' });
  await oldKey(ws, id, 'OPS-3');
  await oldKey(ws, id, 'SEC-4');
  const guest = await withClaude(ani);
  expect(await guest.ask('get_task', { task: 'WEB-7' })).toMatchObject({ key: 'WEB-7' });
  for (const key of ['OPS-3', 'SEC-4', 'OPS-99']) expect(await guest.no('get_task', { task: key })).toBe(GONE('task'));
  await letIn(ani, ops, 'view');
  expect(await guest.ask('get_task', { task: 'OPS-3' })).toMatchObject({ key: 'WEB-7' });
  // A member may know the number, as on the page.
  expect(await (await withClaude(sari)).ask('get_task', { task: 'SEC-4' })).toMatchObject({ key: 'WEB-7' });
});

it('shows a guest no email addresses, roles or other people', async () => {
  const { ws, sari, ani, web, ops } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-1', assigneeId: ws.memberId });
  await insertTask(ws, ops, { key: 'OPS-1', assigneeId: sari.memberId });
  const guest = await withClaude(ani);
  expect(await guest.ask('list_members')).toEqual({
    members: [
      { id: ws.memberId, name: 'Budi' },
      { id: ani.memberId, name: 'Ani', role: 'guest', me: true },
    ],
  });
  const answers = JSON.stringify([
    await guest.ask('list_members'),
    await guest.ask('list_projects'),
    await guest.ask('get_project', { project: 'WEB' }),
    await guest.ask('search_tasks'),
    await guest.ask('get_task', { task: 'WEB-1' }),
  ]);
  for (const secret of ['@mail.com', 'owner', 'Sari', 'Operations', 'Secret plan', 'OPS', 'SEC']) expect(answers).not.toContain(secret);
  // Someone who shows up in their project is one of the people they know.
  await insertComment(sari, id);
  expect((await guest.ask('list_members')).members.map(m => m.name).sort()).toEqual(['Ani', 'Budi', 'Sari']);
});

it('lists who is there or invited, and keeps the name of who left', async () => {
  const { ws, sari, ani, web } = await studio();
  const invited = uuid();
  await db().insert(member).values({ id: invited, workspaceId: ws.id, email: 'new@mail.com', name: 'New', role: 'admin', status: 'invited' });
  await insertTask(ws, web, { key: 'WEB-1', assigneeId: sari.memberId });
  await db().update(member).set({ status: 'removed' }).where(eq(member.id, sari.memberId));
  const { ask } = await withClaude(ws);
  const { members } = await ask('list_members');
  expect(members).toHaveLength(3);
  expect(members).toEqual(
    expect.arrayContaining([
      { id: ws.memberId, name: 'Budi', role: 'owner', me: true },
      { id: ani.memberId, name: 'Ani', role: 'guest' },
      { id: invited, name: 'New', role: 'admin' },
    ]),
  );
  expect((await ask('get_task', { task: 'WEB-1' })).assignee).toEqual({ id: sari.memberId, name: 'Sari' });
});

it("leaves out blockers that someone can't open", async () => {
  const { ws, sari, ani, web, ops, sec } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-1' });
  const blockers = [
    await insertTask(ws, sec, { key: 'SEC-1' }),
    await insertTask(ws, web, { key: 'WEB-2', archivedAt: 1 }),
    await insertTask(ws, ops, { key: 'OPS-1' }),
    await insertTask(ws, web, { key: 'WEB-3', deletedAt: 1 }),
  ];
  await waits(ws, id, ...blockers);
  const blockersFor = async who => (await (await withClaude(who)).ask('get_task', { task: 'WEB-1' })).waits_for;
  expect(await blockersFor(ws)).toEqual(['SEC-1', 'WEB-2', 'OPS-1']);
  expect(await blockersFor(sari)).toEqual(['WEB-2', 'OPS-1']);
  expect(await blockersFor(ani)).toEqual(['WEB-2']);
});

it('leaves archived projects out of the list until someone asks', async () => {
  const { ws, web } = await studio();
  await db().update(project).set({ archivedAt: 1 }).where(eq(project.id, web));
  const { ask } = await withClaude(ws);
  const keys = async args => (await ask('list_projects', args)).projects.map(p => p.key);
  expect(await keys()).toEqual(['OPS', 'SEC']);
  expect(await keys({ include_archived: true })).toEqual(['WEB', 'OPS', 'SEC']);
  expect(await ask('get_project', { project: 'WEB' })).toMatchObject({ key: 'WEB', archived: true });
});

/* What the tools should answer, made from what the page gets. */
const fromPage = ({ workspace, members, projects, tasks }) => {
  const person = id => (id ? { id, name: members.find(m => m.id === id).name } : null);
  const open = projects.filter(p => !p.locked);
  const address = (page, key) => `${env.APP_URL}/${workspace.slug}/${page}/${key}`;
  const mine = p => tasks.filter(t => t.project === p.id && !t.archived);
  return {
    projects: open.map(p => ({
      key: p.key,
      name: p.name,
      status: p.status,
      start: p.start,
      due: p.due,
      lead: person(p.lead),
      my_access: p.perm,
      archived: p.archived,
      description: p.desc,
      description_version: textHash(p.desc),
      icon: p.icon,
      color: p.color,
      milestones: p.milestones.map(({ name, date }) => ({ name, date })),
      tasks_by_status: Object.fromEntries(STATUSES.map(s => [s.id, mine(p).filter(t => t.status === s.id).length])),
      url: address('project', p.key),
    })),
    tasks: tasks.map(t => ({
      key: t.key,
      title: t.title,
      project: open.find(p => p.id === t.project).key,
      status: t.status,
      priority: t.priority,
      assignee: person(t.assignee),
      start: t.start,
      due: t.due,
      labels: t.labels,
      description: t.desc,
      description_version: textHash(t.desc),
      estimate: t.estimate,
      repeat: t.recur,
      subtasks: t.subtasks.map(({ id, title, done, assignee, due, note }) => ({ id, title, done, assignee: person(assignee), due, note })),
      waits_for: t.deps.flatMap(id => tasks.find(x => x.id === id)?.key ?? []),
      archived: t.archived,
      url: address('task', t.key),
    })),
  };
};

it('agrees with the page', async () => {
  const { ws, sari, ani, web, ops, sec } = await studio();
  await db().update(project).set({ leadId: null, start: null }).where(eq(project.id, ops));
  await db()
    .insert(milestone)
    .values([
      { id: uuid(), workspaceId: ws.id, projectId: web, name: 'Launch', date: '2026-12-20' },
      { id: uuid(), workspaceId: ws.id, projectId: web, name: 'Beta', date: '2026-12-10' },
    ]);
  const full = { status: 'progress', priority: 'high', assigneeId: ani.memberId, start: '2026-12-01', due: '2026-12-09', estimate: '2h', recur: 'Weekly' };
  const one = await insertTask(ws, web, { key: 'WEB-1', description: '<p>Read <b>this</b></p>', ...full });
  const two = await insertTask(ws, web, { key: 'WEB-2', status: 'done', archivedAt: 1 });
  const three = await insertTask(ws, ops, { key: 'OPS-1', assigneeId: sari.memberId });
  const four = await insertTask(ws, sec, { key: 'SEC-1' });
  await labelled(ws, one, 'qa', 'bug');
  await waits(ws, one, two, three, four);
  const sub = { workspaceId: ws.id, taskId: one };
  await db()
    .insert(subtask)
    .values([
      { id: uuid(), ...sub, title: 'Second', position: 2, assigneeId: sari.memberId, due: '2026-12-05', note: 'Ask first' },
      { id: uuid(), ...sub, title: 'First', position: 1, done: true },
      { id: uuid(), ...sub, title: 'Gone', position: 3, deletedAt: 1 },
    ]);

  const seen = [];
  for (const who of [ws, sari, ani]) {
    const page = fromPage((await bootstrap(who)).json);
    const { ask, find } = await withClaude(who);
    for (const p of page.projects) expect(await ask('get_project', { project: p.key })).toEqual(p);
    for (const t of page.tasks) expect(await ask('get_task', { task: t.key })).toEqual(t);
    const { projects } = await ask('list_projects', { include_archived: true });
    expect(page.projects).toMatchObject(projects);
    expect(Object.keys(projects[0])).toEqual(['key', 'name', 'status', 'start', 'due', 'lead', 'my_access', 'archived']);
    expect(await find({ archived: true })).toEqual(page.tasks.map(t => t.key).sort());
    seen.push([page.projects.length, page.tasks.length]);
  }
  expect(seen).toEqual([
    [3, 4],
    [2, 3],
    [1, 2],
  ]);
  const { ask } = await withClaude(ws);
  const answer = await ask('get_task', { task: 'WEB-1' });
  // The long parts come last, so an app that cuts a long answer loses those.
  expect(Object.keys(answer).slice(-5)).toEqual(['waits_for', 'archived', 'url', 'subtasks', 'description']);
  expect(Object.keys(await ask('get_project', { project: 'WEB' })).at(-1)).toBe('description');
  const { url } = answer;
  expect(parsePath(new URL(url).pathname)).toEqual({ slug: ws.slug, route: 'task', params: { key: 'WEB-1' } });
});

it('stops as soon as someone loses access', async () => {
  const { ws, ani, web } = await studio();
  await insertTask(ws, web, { key: 'WEB-1' });
  const guest = await withClaude(ani);
  expect((await guest.ask('search_tasks')).total).toBe(1);
  await db().delete(projectMember).where(eq(projectMember.memberId, ani.memberId));
  expect(await guest.ask('search_tasks')).toEqual({ total: 0, tasks: [], next_cursor: null });
  expect(await guest.no('get_task', { task: 'WEB-1' })).toBe(GONE('task'));
  await db().update(member).set({ status: 'removed' }).where(eq(member.id, ani.memberId));
  expect(await guest.no('list_projects')).toBe(GONE('workspace'));
});

it('marks every reading tool as read-only', async () => {
  const { accessToken } = await connect((await workspaceFor('budi@mail.com')).cookie);
  const { tools } = (await send(accessToken, 'tools/list')).message.result;
  const reading = ['list_workspaces', 'list_members', 'list_projects', 'get_project', 'search_tasks', 'get_task'];
  for (const name of reading)
    expect(tools.find(t => t.name === name)?.annotations).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
  // Every input says what to pass, and the choices are those of the app.
  for (const t of tools)
    for (const [name, input] of Object.entries(t.inputSchema.properties ?? {})) expect(input.description, `${t.name}.${name}`).toBeTruthy();
  const { status, priority, label, limit, due_from: date } = tools.find(t => t.name === 'search_tasks').inputSchema.properties;
  expect([status, priority, label].map(x => x.items.enum)).toEqual([STATUSES, PRIOS, LABELS].map(list => list.map(x => x.id)));
  expect(date.maxLength).toBe(10);
  expect(limit).toMatchObject({ minimum: 1, maximum: 100, default: 50 });
});
