import { env } from 'cloudflare:workers';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LIMITS } from '../../../shared/limits.js';
import { TEMPLATES } from '../../../shared/templates.js';
import { textHash } from '../../../shared/text-hash.js';
import { ESTIMATES, LABELS, PCOLORS, PICONS, PRIOS, PSTAT, RECUR_DAYS, STATUSES } from '../../../shared/vocab.js';
import { getDb } from '../../../worker/db/index.js';
import { member, project, projectMember, subtask, task, taskDep, taskKeyAlias, workspace } from '../../../worker/db/schema.js';
import { outbox } from '../../../worker/email/send.js';
import { bootstrap, cmd, everything, heard, insertProject, insertTask, letIn, memberOf, workspaceFor } from '../data-helpers.js';
import { count } from '../helpers.js';
import { call, connect, send, withClaude } from '../oauth-helpers.js';

const db = () => getDb(env);
const uuid = () => crypto.randomUUID();
const GONE = what => `That ${what} was deleted or you no longer have access to it.`;
const GONE_TASK = number => `Task ${number} was deleted or you no longer have access to it.`;
const FORBIDDEN = "You don't have permission to do that.";
const STALE = key => `The description of ${key} has changed, or you haven't read it yet. Read it again, then send description_version with your change.`;
const CLOSED = "One of the people you chose can't open the project. Someone has to share it with them in the app first.";
const UNCLEAR = 'Something went wrong, and it may have been saved. Look it up before you send it again.';
const DATES = { start: '2026-12-01', due: '2026-12-31' };

beforeEach(() => {
  outbox.length = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
});

/* Budi owns the workspace, with WEB and OPS open to it. Sari is a member who isn't in them. */
async function studio() {
  const ws = await workspaceFor('budi@mail.com');
  const sari = await memberOf(ws, 'sari@mail.com', 'member', 'Sari');
  const web = await insertProject(ws, { key: 'WEB', name: 'Website', createdAt: 1 });
  const ops = await insertProject(ws, { key: 'OPS', name: 'Operations', createdAt: 2 });
  return { ws, sari, web, ops, budi: await withClaude(ws) };
}
const addSubtask = async (ws, taskId, values) => {
  const id = uuid();
  await db()
    .insert(subtask)
    .values({ id, workspaceId: ws.id, taskId, title: 'A step', position: 1, ...values });
  return id;
};
/* Expects a refusal, and that it changed nothing. */
async function refuses(who, tool, args) {
  const before = await everything();
  const message = await who.no(tool, args);
  expect(await everything()).toEqual(before);
  return message;
}

it('creates, changes, moves and archives, and the page shows it', async () => {
  const { ws, sari, budi } = await studio();
  await cmd(ws, 'member.setRole', { id: sari.memberId, role: 'admin' }); // so that Sari can open everything
  const { ask } = budi;
  const page = async () => (await bootstrap(ws)).json;
  /* Uses a tool, and expects that the browser of Sari hears about it. */
  const change = async (tool, args) => {
    const { seq } = await page();
    const answer = await ask(tool, args);
    const news = await heard(sari, seq);
    expect([tool, news.seq]).toEqual([tool, seq + 1]); // one call is one change
    expect([tool, news.changes.length > 0]).toEqual([tool, true]);
    return answer;
  };

  const made = await change('create_project', { name: 'Launch party', description: 'Fun', ...DATES });
  expect(made).toMatchObject({ key: 'LP', name: 'Launch party', description: 'Fun', icon: 'folder', color: 'indigo', ...DATES, my_access: 'full' });
  expect(made).toMatchObject({ status: 'planning', lead: { id: ws.memberId, name: 'Budi' }, tasks_by_status: { todo: 0 } });
  expect(made).toEqual(await ask('get_project', { project: 'LP' }));
  expect((await page()).projects.find(p => p.key === 'LP')).toMatchObject({ name: 'Launch party', desc: 'Fun', lead: ws.memberId, team: '' });

  const full = { status: 'active', icon: 'rocket', color: 'rose', name: 'Party', start: '2026-12-02', due: '2026-12-30' };
  expect(await change('update_project', { project: 'lp', ...full })).toEqual({ ...(await ask('get_project', { project: 'LP' })), ...full, description: 'Fun' });
  expect((await page()).projects.find(p => p.key === 'LP')).toMatchObject(full);

  await change('create_task', { project: 'LP', title: 'Find a place' });
  const one = await change('create_task', {
    project: 'LP',
    title: 'Send invitations',
    description: '<p>To <b>everyone</b></p>',
    status: 'progress',
    priority: 'high',
    assignee: 'me',
    start: '2026-12-03',
    due: '2026-12-10',
    labels: ['content', 'design'],
    waits_for: ['LP-1'],
    estimate: '2h',
    repeat: 'Weekly',
    subtasks: ['Write', 'Print'],
  });
  expect(one).toEqual(await ask('get_task', { task: 'LP-2' }));
  const t = (await page()).tasks.find(x => x.key === 'LP-2');
  expect(t).toMatchObject({ title: 'Send invitations', desc: '<p>To <b>everyone</b></p>', status: 'progress', priority: 'high', assignee: ws.memberId });
  expect(t).toMatchObject({ start: '2026-12-03', due: '2026-12-10', labels: ['content', 'design'], estimate: '2h', recur: 'Weekly' });
  expect(t.deps).toEqual([(await page()).tasks.find(x => x.key === 'LP-1').id]);
  expect(t.subtasks.map(s => s.title)).toEqual(['Write', 'Print']);

  const both = await change('update_tasks', {
    changes: [
      { task: 'LP-2', title: 'Send them', assignee: null, due: null, start: null, estimate: null, repeat: null, labels: [], waits_for: [] },
      { task: 'LP-1', priority: 'low', status: 'review' },
    ],
  });
  expect(both).toEqual({ tasks: ['LP-2', 'LP-1'].map(key => expect.objectContaining({ key })), next_tasks: [] });
  expect(both.tasks).toEqual((await ask('search_tasks', { project: 'LP' })).tasks);
  const cleared = { title: 'Send them', assignee: null, due: null, start: null, estimate: null, recur: null, labels: [], deps: [] };
  // What was left out stays.
  expect((await page()).tasks.find(x => x.key === 'LP-2')).toMatchObject({ ...cleared, status: 'progress', priority: 'high', desc: t.desc });
  expect((await page()).tasks.find(x => x.key === 'LP-1')).toMatchObject({ priority: 'low', status: 'review', title: 'Find a place' });

  const withStep = await change('add_subtask', { task: 'LP-2', title: 'Post' });
  expect(withStep.subtasks.map(s => s.title)).toEqual(['Write', 'Print', 'Post']);
  const [, , { id: subtaskId }] = withStep.subtasks;
  const step = await change('update_subtask', { subtask: subtaskId, title: 'Mail', done: true, assignee: 'me', due: '2026-12-09' });
  expect(step.key).toBe('LP-2');
  expect(step.subtasks[2]).toEqual({ id: subtaskId, title: 'Mail', done: true, assignee: { id: ws.memberId, name: 'Budi' }, due: '2026-12-09', note: '' });
  await change('update_subtask', { subtask: subtaskId, done: false, assignee: null, due: null });
  expect((await page()).tasks.find(x => x.key === 'LP-2').subtasks[2]).toMatchObject({ title: 'Mail', done: false, assignee: null, due: null });

  const moved = await change('move_task', { task: 'LP-2', project: 'OPS' });
  expect(moved).toMatchObject({ key: 'OPS-1', project: 'OPS', unassigned: [], title: 'Send them' });
  expect((await page()).tasks.find(x => x.key === 'OPS-1')).toMatchObject({ id: t.id, oldKeys: ['LP-2'] });

  const shelved = await change('set_tasks_archived', { tasks: ['LP-2', 'LP-1'], archived: true });
  expect(shelved.tasks.map(x => x.key)).toEqual(['OPS-1', 'LP-1']);
  const archived = async () => (await page()).tasks.map(x => x.archived);
  expect(await archived()).toEqual([true, true]);
  await change('set_tasks_archived', { tasks: ['OPS-1', 'LP-1'], archived: false });
  expect(await archived()).toEqual([false, false]);

  expect(await change('set_project_archived', { project: 'LP', archived: true })).toMatchObject({ key: 'LP', archived: true });
  expect((await page()).projects.find(p => p.key === 'LP').archived).toBe(true);
  expect(await change('set_project_archived', { project: 'LP', archived: false })).toMatchObject({ archived: false });
  expect((await page()).projects.find(p => p.key === 'LP').archived).toBe(false);
});

it('starts a project with the tasks of a template', async () => {
  const { budi } = await studio();
  const web = TEMPLATES.find(t => t.id === 'web');
  const made = await budi.ask('create_project', { name: 'New site', description: '', ...DATES, template: 'web', icon: 'globe', color: 'teal' });
  expect(made).toMatchObject({ icon: 'globe', color: 'teal', description: '' });
  expect((await budi.ask('search_tasks', { project: made.key })).total).toBe(web.tasks.length);
});

it('needs the version to replace a description', async () => {
  const { ws, sari, web, budi } = await studio();
  await insertTask(ws, web, { key: 'WEB-1', description: '<p>Mine</p>', descriptionBy: ws.memberId });
  await insertTask(ws, web, { key: 'WEB-2' });
  // What an editor leaves behind when everything in it is deleted.
  await insertTask(ws, web, { key: 'WEB-3', description: '<p><br /></p>', descriptionBy: sari.memberId });
  const write = (key, values) => ({ changes: [{ task: key, ...values }] });
  const read = async key => (await budi.ask('get_task', { task: key })).description;

  // Also for a text of their own.
  for (const version of [undefined, 'wrong', textHash('')])
    expect(await refuses(budi, 'update_tasks', write('WEB-1', { description: '<p>New</p>', description_version: version }))).toBe(STALE('WEB-1'));
  await budi.ask('update_tasks', write('WEB-1', { title: 'No description in this one' }));
  const { description_version: version } = await budi.ask('get_task', { task: 'WEB-1' });
  await budi.ask('update_tasks', write('WEB-1', { description: '<p>New</p>', description_version: version }));
  expect(await read('WEB-1')).toBe('<p>New</p>');
  // The same version doesn't work twice, also not to empty it.
  expect(await refuses(budi, 'update_tasks', write('WEB-1', { description: '', description_version: version }))).toBe(STALE('WEB-1'));
  for (const key of ['WEB-2', 'WEB-3']) {
    await budi.ask('update_tasks', write(key, { description: '<p>First</p>' }));
    expect(await read(key)).toBe('<p>First</p>');
  }

  // A project, with plain text. This one would look empty as HTML.
  const about = values => ({ project: 'WEB', ...values });
  expect((await budi.ask('update_project', about({ description: '<todo>' }))).description).toBe('<todo>');
  for (const v of [undefined, 'wrong']) expect(await refuses(budi, 'update_project', about({ description: 'New', description_version: v }))).toBe(STALE('WEB'));
  await budi.ask('update_project', about({ name: 'Site' }));
  const { description_version: current } = await budi.ask('get_project', { project: 'WEB' });
  expect(await budi.ask('update_project', about({ description: 'New', description_version: current }))).toMatchObject({ description: 'New', name: 'Site' });
});

it('names a task by its number of now when its description is stale', async () => {
  const { ws, web, budi } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-1', description: '<p>Text</p>' });
  await db().insert(taskKeyAlias).values({ workspaceId: ws.id, taskId: id, key: 'OPS-9' });
  expect(await budi.no('update_tasks', { changes: [{ task: 'ops-9', description: 'x' }] })).toBe(STALE('WEB-1'));
});

it('saves nothing when one description is stale', async () => {
  const { ws, web, budi } = await studio();
  for (const key of ['WEB-1', 'WEB-2', 'WEB-3']) await insertTask(ws, web, { key, description: `<p>${key}</p>` });
  const changes = ['WEB-1', 'WEB-2', 'WEB-3'].map(key => ({
    task: key,
    title: 'New',
    description: '<p>New</p>',
    description_version: textHash(key === 'WEB-2' ? '<p>Old</p>' : `<p>${key}</p>`),
  }));
  expect(await refuses(budi, 'update_tasks', { changes })).toBe(STALE('WEB-2'));
});

it('lets only one of two changes at the same moment replace a description', async () => {
  const { ws, web, budi } = await studio();
  await insertTask(ws, web, { key: 'WEB-1', description: '<p>Old</p>' });
  const write = text =>
    call(budi.accessToken, 'update_tasks', {
      workspace: ws.slug,
      changes: [{ task: 'WEB-1', description: `<p>${text}</p>`, description_version: textHash('<p>Old</p>') }],
    });
  const answers = await Promise.all(['A', 'B', 'C'].map(write));
  expect(answers.filter(a => !a.error)).toHaveLength(1);
  expect(answers.filter(a => a.error).map(a => a.data)).toEqual([STALE('WEB-1'), STALE('WEB-1')]);
});

it('does not tell someone without the right whether a description changed', async () => {
  const { ws, sari, web, budi } = await studio();
  await insertTask(ws, web, { key: 'WEB-1', description: '<p>Text</p>' });
  const open = await insertProject(ws, { key: 'MY', leadId: sari.memberId });
  await insertTask(ws, open, { key: 'MY-1', description: '<p>Text</p>' });
  await budi.ask('update_project', { project: 'WEB', description: 'Text' });
  const { no } = await withClaude(sari); // may comment in WEB
  for (const version of [undefined, 'wrong', textHash('<p>Text</p>')]) {
    const change = { description: '<p>New</p>', description_version: version };
    // The one that is stale comes first, and the refusal is still about the rights.
    const changes = [
      { task: 'MY-1', description: 'x' },
      { task: 'WEB-1', ...change },
    ];
    expect(await no('update_tasks', { changes: [changes[1]] })).toBe(FORBIDDEN);
    expect(await no('update_tasks', { changes })).toBe(FORBIDDEN);
    expect(await no('update_project', { project: 'WEB', ...change })).toBe(FORBIDDEN);
  }
  expect(await no('update_project', { project: 'WEB', description: 'x', description_version: textHash('Text') })).toBe(FORBIDDEN);
});

it('refuses the same task twice', async () => {
  const { ws, web, budi } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-12' });
  await insertTask(ws, web, { key: 'WEB-13' });
  await db().insert(taskKeyAlias).values({ workspaceId: ws.id, taskId: id, key: 'OPS-3' });
  for (const twice of [
    ['WEB-12', 'WEB-13', 'OPS-3'],
    ['OPS-3', 'WEB-13', 'web-12'],
    ['WEB-12', 'WEB-12'],
  ]) {
    expect(await refuses(budi, 'update_tasks', { changes: twice.map(key => ({ task: key, title: 'New' })) })).toBe('WEB-12 is in the list twice.');
    expect(await refuses(budi, 'set_tasks_archived', { tasks: twice, archived: true })).toBe('WEB-12 is in the list twice.');
  }
  // Waiting for one task under two numbers is no contradiction.
  expect((await budi.ask('create_task', { project: 'WEB', title: 'Next', waits_for: ['WEB-12', 'OPS-3'] })).waits_for).toEqual(['WEB-12']);
});

/* What each level may do with a project and its tasks, written out by hand like the table in matrix.test.js. */
const RIGHTS = {
  //        tasks      project
  none: [GONE, GONE],
  view: [FORBIDDEN, FORBIDDEN],
  comment: [FORBIDDEN, FORBIDDEN],
  edit: [null, FORBIDDEN],
  full: [null, null],
};
it('follows the same rules as the page', { timeout: 60_000 }, async () => {
  const { ws, sari } = await studio();
  const claude = await withClaude(sari);
  const own = await insertProject(ws, { key: 'OWN', leadId: sari.memberId, taskSeq: 10 });
  await insertTask(ws, own, { key: 'OWN-1' });
  const seen = [];
  for (const [level, [onTasks, onProject]] of Object.entries(RIGHTS)) {
    const key = level.toUpperCase();
    const id = await insertProject(ws, { key, access: 'private', taskSeq: 10 });
    if (level !== 'none') await letIn(sari, id, level);
    const taskId = await insertTask(ws, id, { key: `${key}-1` });
    await insertTask(ws, id, { key: `${key}-2` });
    await insertTask(ws, own, { key: `OWN-${key}` });
    const step = await addSubtask(ws, taskId);
    // The tool, what it says to someone who can't open the project, and what the level says about it.
    const [project, first, second] = [GONE('project'), GONE_TASK(`${key}-1`), GONE_TASK(`${key}-2`)];
    const uses = [
      ['create_task', { project: key, title: 'New' }, project, onTasks],
      ['update_tasks', { changes: [{ task: `${key}-1`, priority: 'high' }] }, first, onTasks],
      // One that is closed stops the ones that are not.
      ['update_tasks', { changes: ['OWN-1', `${key}-1`].map(task => ({ task, title: 'Both' })) }, first, onTasks],
      ['set_tasks_archived', { tasks: [`${key}-1`], archived: true }, first, onTasks],
      ['set_tasks_archived', { tasks: [`${key}-1`], archived: false }, first, onTasks],
      ['add_subtask', { task: `${key}-1`, title: 'Step' }, first, onTasks],
      ['update_subtask', { subtask: step, done: true }, GONE('task'), onTasks],
      ['move_task', { task: `OWN-${key}`, project: key }, project, onTasks],
      ['move_task', { task: `${key}-2`, project: 'OWN' }, second, onTasks],
      ['update_project', { project: key, status: 'active' }, project, onProject],
      ['set_project_archived', { project: key, archived: true }, project, onProject],
      ['set_project_archived', { project: key, archived: false }, project, onProject],
    ];
    for (const [tool, args, closed, refusal] of uses) {
      seen.push(tool);
      if (!refusal) await claude.ask(tool, args);
      else expect([level, tool, await refuses(claude, tool, args)]).toEqual([level, tool, refusal === GONE ? closed : refusal]);
    }
  }
  expect(new Set(seen).size).toBe(8); // every writing tool but create_project

  // That one depends on the role and a setting.
  const create = { name: 'Mine', description: '', ...DATES };
  expect(await claude.ask('create_project', create)).toMatchObject({ lead: { name: 'Sari' }, my_access: 'full' });
  await db().update(workspace).set({ permCreate: false }).where(eq(workspace.id, ws.id));
  expect(await refuses(claude, 'create_project', create)).toBe(FORBIDDEN);
  await db().update(workspace).set({ permCreate: true }).where(eq(workspace.id, ws.id));
  await db().update(member).set({ role: 'guest' }).where(eq(member.id, sari.memberId));
  expect(await refuses(claude, 'create_project', create)).toBe(FORBIDDEN);
  // A guest is never more than someone who may comment.
  expect(await refuses(claude, 'update_tasks', { changes: [{ task: 'EDIT-1', title: 'x' }] })).toBe(FORBIDDEN);
});

it('has no way to do what is left out', async () => {
  const { ws, web, budi } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-1' });
  const step = await addSubtask(ws, id);
  const project = { name: 'New', description: '', ...DATES };
  for (const [tool, args, field] of [
    ...['lead', 'team', 'access'].flatMap(name => [
      ['create_project', { ...project, [name]: ws.memberId }, name],
      ['update_project', { project: 'WEB', name: 'New', [name]: ws.memberId }, name],
    ]),
    ['create_project', { ...project, status: 'active' }, 'status'],
    ['create_task', { project: 'WEB', title: 'New', order: 1 }, 'order'],
    ['update_tasks', { changes: [{ task: 'WEB-1', title: 'New', order: 1 }] }, 'order'],
    ['update_tasks', { changes: [{ task: 'WEB-1', title: 'New', project: 'OPS' }] }, 'project'],
    ['update_subtask', { subtask: step, note: 'New' }, 'note'],
    ['add_subtask', { task: 'WEB-1', title: 'New', note: 'New' }, 'note'],
  ])
    expect(await refuses(budi, tool, args)).toContain(field);
  const { tools } = (await send(budi.accessToken, 'tools/list')).message.result;
  expect(tools.map(t => t.name).sort()).toEqual(
    [
      ...['list_workspaces', 'list_members', 'list_projects', 'get_project', 'search_tasks', 'get_task'],
      ...['create_project', 'update_project', 'set_project_archived', 'create_task', 'update_tasks', 'move_task', 'set_tasks_archived'],
      ...['add_subtask', 'update_subtask'],
    ].sort(),
  );
});

it('describes every input, with the limits and choices of the app', async () => {
  const { accessToken } = await connect((await workspaceFor('budi@mail.com')).cookie);
  const { tools } = (await send(accessToken, 'tools/list')).message.result;
  const inputs = Object.fromEntries(tools.map(t => [t.name, t.inputSchema.properties]));
  const change = inputs.update_tasks.changes.items.properties;
  /* Goes through a schema and everything in it, and collects what is missing. */
  const problems = [];
  const look = (where, schema) => {
    for (const [name, input] of Object.entries(schema.properties ?? {})) {
      if (!input.description) problems.push(`${where}.${name}: no description`);
      look(`${where}.${name}`, input);
    }
    if (schema.type === 'array' && !(schema.maxItems >= 1)) problems.push(`${where}: a list without a maximum`);
    if (schema.type === 'string' && !schema.enum && !(schema.maxLength >= 1)) problems.push(`${where}: a text without a maximum`);
    if (schema.items) look(`${where}[]`, schema.items);
    for (const option of schema.anyOf ?? []) look(where, option);
  };
  for (const t of tools) look(t.name, t.inputSchema);
  expect(problems).toEqual([]);
  expect(change.waits_for).toMatchObject({ maxItems: LIMITS.blockers, description: expect.stringContaining('100') });
  expect(inputs.create_task.waits_for.maxItems).toBe(LIMITS.blockers);
  expect([inputs.update_tasks.changes.maxItems, inputs.set_tasks_archived.tasks.maxItems]).toEqual([LIMITS.toolTasks, LIMITS.toolTasks]);
  const ids = list => list.map(x => x.id);
  const choices = input => (input.anyOf?.[0] ?? input).enum;
  for (const input of [change, inputs.create_task]) {
    expect([input.status, input.priority, input.estimate, input.repeat].map(choices)).toEqual([ids(STATUSES), ids(PRIOS), ESTIMATES, Object.keys(RECUR_DAYS)]);
    expect(input.labels.items.enum).toEqual(ids(LABELS));
    expect([input.title.maxLength, input.description.maxLength]).toEqual([LIMITS.title, LIMITS.desc]);
  }
  const { template, icon, color } = inputs.create_project;
  expect([template, icon, color, inputs.update_project.status].map(choices)).toEqual([ids(TEMPLATES), PICONS, Object.keys(PCOLORS), Object.keys(PSTAT)]);
  for (const { name, description } of [inputs.create_project, inputs.update_project])
    expect([name.maxLength, description.maxLength]).toEqual([LIMITS.name, LIMITS.projectDesc]);
});

it('cleans html', async () => {
  const { budi } = await studio();
  const dirty = '<p onclick="steal()">Hi <a href="javascript:x">you</a></p><script>steal()</script>';
  const clean = '<p>Hi <a rel="noopener noreferrer">you</a></p>';
  const made = await budi.ask('create_task', { project: 'WEB', title: 'One', description: dirty });
  expect(made.description).toBe(clean);
  await budi.ask('update_tasks', { changes: [{ task: made.key, description: `${dirty}!`, description_version: made.description_version }] });
  expect((await budi.ask('get_task', { task: made.key })).description).toBe(`${clean}!`);
});

it('refuses too many blockers before it looks any of them up', async () => {
  const { ws, web, budi } = await studio();
  await insertTask(ws, web, { key: 'WEB-1' });
  let lookups = 0;
  const prepare = sql => ((lookups += sql.includes('"task_key_alias"')), env.DB.prepare(sql));
  const DB = new Proxy(env.DB, { get: (d, name) => (name === 'prepare' ? prepare : d[name].bind(d)) });
  const use = async (tool, args) => (await call(budi.accessToken, tool, { workspace: ws.slug, ...args }, { bindings: { DB } })).data;
  const numbers = n => Array.from({ length: n }, (_, i) => `NOPE-${i + 1}`);
  const uses = n => [
    ['create_task', { project: 'WEB', title: 'New', waits_for: numbers(n) }],
    ['update_tasks', { changes: [{ task: 'WEB-1', waits_for: numbers(n) }] }],
  ];
  for (const [tool, args] of uses(101)) expect(await use(tool, args)).toContain('<=100');
  expect(lookups).toBe(0);
  for (const [tool, args] of uses(100)) expect(await use(tool, args)).toBe(GONE_TASK('NOPE-1'));
  expect(lookups).toBeGreaterThan(0);
});

it('says which of many tasks it can not find, as it was written', async () => {
  const { ws, web, budi } = await studio();
  await insertTask(ws, web, { key: 'WEB-1' });
  expect(await refuses(budi, 'set_tasks_archived', { tasks: ['WEB-1', 'web-9'], archived: true })).toBe(GONE_TASK('web-9'));
  expect(await refuses(budi, 'update_tasks', { changes: [{ task: 'WEB-1', waits_for: ['WEB-8'] }] })).toBe(GONE_TASK('WEB-8'));
});

it('says in its own words that a number is taken', async () => {
  const { ws, web, budi } = await studio();
  await insertTask(ws, web, { key: 'WEB-1' }); // the project doesn't know that this number was given out
  const answer = await refuses(budi, 'create_task', { project: 'WEB', title: 'New' });
  expect(answer).toBe('Nothing was saved, because a number or key that this needs is already taken.');
});

it('takes at most 50 tasks', async () => {
  const { ws, web, budi } = await studio();
  const keys = Array.from({ length: 51 }, (_, i) => `WEB-${i + 1}`);
  for (const key of keys) await insertTask(ws, web, { key });
  const change = list => ({ changes: list.map(task => ({ task, title: `New ${task}` })) });
  const shelve = list => ({ tasks: list, archived: true });
  for (const [list, limit] of [
    [keys, '<=50'],
    [[], '>=1'],
  ]) {
    expect(await refuses(budi, 'update_tasks', change(list))).toContain(limit);
    expect(await refuses(budi, 'set_tasks_archived', shelve(list))).toContain(limit);
  }
  const fifty = keys.slice(0, 50).reverse();
  expect((await budi.ask('update_tasks', change(fifty))).tasks.map(t => t.title)).toEqual(fifty.map(key => `New ${key}`));
  expect((await budi.ask('set_tasks_archived', shelve(fifty))).tasks.map(t => t.key)).toEqual(fifty);
  expect((await budi.ask('search_tasks')).tasks.map(t => t.key)).toEqual(['WEB-51']);
});

it('refuses a change without anything in it', async () => {
  const { ws, web, budi } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-1' });
  await insertTask(ws, web, { key: 'WEB-2' });
  const step = await addSubtask(ws, id);
  const nothing = 'There is nothing to change.';
  expect(await refuses(budi, 'update_tasks', { changes: [{ task: 'WEB-2', title: 'New' }, { task: 'WEB-1' }] })).toBe(nothing);
  expect(await refuses(budi, 'update_tasks', { changes: [{ task: 'WEB-1', description_version: 'x' }] })).toBe(nothing);
  expect(await refuses(budi, 'update_project', { project: 'WEB' })).toBe(nothing);
  expect(await refuses(budi, 'update_subtask', { subtask: step })).toBe(nothing);
});

it('tells people what they would hear otherwise', async () => {
  const { ws, sari, budi } = await studio();
  const { key } = await budi.ask('create_task', { project: 'WEB', title: 'For Sari', assignee: sari.memberId });
  await budi.ask('update_tasks', { changes: [{ task: key, status: 'progress' }] });
  const page = (await bootstrap(sari)).json;
  const { id } = page.tasks.find(t => t.key === key);
  expect(page.notifications).toMatchObject([
    { type: 'update', by: ws.memberId, task: id, text: 'moved to In Progress' },
    { type: 'assign', by: ws.memberId, task: id, text: 'assigned you' },
  ]);
  expect(page.activity).toMatchObject([
    { by: ws.memberId, verb: 'moved', task: id },
    { by: ws.memberId, verb: 'created', task: id },
  ]);
  // Someone who gets a task in an open project joins it, as on the page.
  expect(page.projects.find(p => p.key === 'WEB').perm).toBe('edit');
});

it('refuses a person who does not exist or cannot open the project', async () => {
  const { ws, sari, budi } = await studio();
  const id = await insertTask(ws, await insertProject(ws, { key: 'SEC', access: 'private' }), { key: 'SEC-1' });
  const step = await addSubtask(ws, id);
  const uses = assignee => [
    ['create_task', { project: 'SEC', title: 'New', assignee }],
    ['update_tasks', { changes: [{ task: 'SEC-1', assignee }] }],
    ['update_subtask', { subtask: step, assignee }],
  ];
  for (const nobody of [uuid(), 'Sari', '']) {
    expect(await budi.no('search_tasks', { assignee: nobody })).toBe(GONE('person'));
    for (const [tool, args] of uses(nobody)) expect(await refuses(budi, tool, args)).toBe(GONE('person'));
  }
  // The page says "Share it with them first", which can't be done here.
  for (const [tool, args] of uses(sari.memberId)) expect(await refuses(budi, tool, args)).toBe(CLOSED);
  for (const nothing of [uuid(), 'A step']) expect(await refuses(budi, 'update_subtask', { subtask: nothing, done: true })).toBe(GONE('subtask'));
});

it('says who loses a task that moves to a project they cannot open', async () => {
  const { ws, sari, web, budi } = await studio();
  const ani = await memberOf(ws, 'ani@mail.com', 'member', 'Ani');
  const sec = await insertProject(ws, { key: 'SEC', access: 'private' });
  await letIn(ani, sec, 'edit');
  const id = await insertTask(ws, web, { key: 'WEB-1', assigneeId: sari.memberId });
  await addSubtask(ws, id, { assigneeId: sari.memberId });
  await addSubtask(ws, id, { assigneeId: ani.memberId, position: 2 });
  const moved = await budi.ask('move_task', { task: 'WEB-1', project: 'SEC' });
  expect(moved).toMatchObject({ key: 'SEC-1', assignee: null, unassigned: [{ id: sari.memberId, name: 'Sari' }] });
  expect(moved.subtasks.map(s => s.assignee?.name ?? null)).toEqual([null, 'Ani']);
  // Moving it where it is changes nothing.
  expect(await budi.ask('move_task', { task: 'SEC-1', project: 'SEC' })).toMatchObject({ key: 'SEC-1', unassigned: [] });
});

it('keeps blockers that someone cannot open', async () => {
  const { ws, sari, web } = await studio();
  await letIn(sari, web, 'edit');
  const [one, two] = [await insertTask(ws, web, { key: 'WEB-1' }), await insertTask(ws, web, { key: 'WEB-2' })];
  const hidden = await insertTask(ws, await insertProject(ws, { key: 'SEC', access: 'private' }), { key: 'SEC-1' });
  await db()
    .insert(taskDep)
    .values([two, hidden].map(dependsOnId => ({ taskId: one, dependsOnId, workspaceId: ws.id })));
  const { ask } = await withClaude(sari);
  await ask('update_tasks', { changes: [{ task: 'WEB-1', waits_for: [] }] });
  expect((await db().select().from(taskDep)).map(d => d.dependsOnId)).toEqual([hidden]);
});

it('shows the next task of one that repeats', async () => {
  const { budi } = await studio();
  const { key } = await budi.ask('create_task', { project: 'WEB', title: 'Report', due: '2026-12-10', repeat: 'Weekly' });
  const { tasks, next_tasks: next } = await budi.ask('update_tasks', { changes: [{ task: key, status: 'done' }] });
  expect(tasks).toMatchObject([{ key, status: 'done' }]);
  expect(next).toMatchObject([{ title: 'Report', status: 'todo', due: '2026-12-17' }]);
  expect(next[0].key).not.toBe(key);
});

/* The database, except that something else happens right after a change was saved. */
const afterSaving = then => {
  let saving = false;
  const prepare = sql => {
    saving ||= sql.startsWith('insert into "change_log"');
    return env.DB.prepare(sql);
  };
  const batch = async list => {
    const wasSaving = saving;
    const result = await env.DB.batch(list);
    if (wasSaving) {
      saving = false;
      await then();
    }
    return result;
  };
  return new Proxy(env.DB, { get: (d, name) => ({ prepare, batch })[name] ?? d[name].bind(d) });
};

it('never answers with an error when it was saved', async () => {
  const { ws, sari, web, budi } = await studio();
  const id = await insertTask(ws, web, { key: 'WEB-100' });
  await addSubtask(ws, id);
  const step = (await budi.ask('get_task', { task: 'WEB-100' })).subtasks[0].id;
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  // Reading fails for everything after the change was saved.
  const broken = () => {
    let gone = false;
    const saved = afterSaving(() => void (gone = true));
    const batch = async list => {
      if (gone) throw new Error('D1 is away', { cause: new Error('no such table: gone') });
      return saved.batch(list);
    };
    return new Proxy(env.DB, { get: (d, name) => ({ batch, prepare: saved.prepare })[name] ?? d[name].bind(d) });
  };
  const uses = [
    ['create_project', { name: 'New', description: '', ...DATES }, { name: 'New' }],
    ['update_project', { project: 'WEB', status: 'active' }, { project: 'WEB' }],
    ['set_project_archived', { project: 'WEB', archived: false }, { project: 'WEB' }],
    ['create_task', { project: 'WEB', title: 'Secret plan' }, { title: 'Secret plan', project: 'WEB' }],
    ['update_tasks', { changes: [{ task: 'WEB-100', title: 'Secret plan' }] }, { tasks: ['WEB-100'] }],
    ['set_tasks_archived', { tasks: ['WEB-100'], archived: false }, { tasks: ['WEB-100'] }],
    ['add_subtask', { task: 'WEB-100', title: 'Secret plan' }, { subtask: expect.any(String) }],
    ['update_subtask', { subtask: step, done: true }, { subtask: step }],
    ['move_task', { task: 'WEB-100', project: 'OPS' }, { task: 'WEB-100' }],
  ];
  for (const [tool, args, known] of uses) {
    const { seq } = (await bootstrap(ws)).json;
    const { error, data } = await call(budi.accessToken, tool, { workspace: ws.slug, ...args }, { bindings: { DB: broken() } });
    expect([tool, error, data]).toEqual([tool, false, { saved: true, ...known, note: expect.stringContaining("Don't send it again") }]);
    expect([tool, (await bootstrap(ws)).json.seq]).toEqual([tool, seq + 1]);
  }
  expect(logged).toHaveBeenCalledTimes(uses.length);
  expect(JSON.stringify(logged.mock.calls)).not.toContain('Secret plan');

  // Someone who loses access at that moment gets the same answer, and nothing about the task.
  await letIn(sari, web, 'edit');
  await insertTask(ws, web, { key: 'WEB-200' });
  const { accessToken } = await withClaude(sari);
  const DB = afterSaving(async () => {
    await db().update(project).set({ access: 'private' }).where(eq(project.id, web));
    await db().delete(projectMember).where(eq(projectMember.memberId, sari.memberId));
  });
  const args = { workspace: ws.slug, changes: [{ task: 'WEB-200', title: 'Last words' }] };
  expect(await call(accessToken, 'update_tasks', args, { bindings: { DB } })).toMatchObject({ error: false, data: { saved: true, tasks: ['WEB-200'] } });
  expect((await bootstrap(ws)).json.tasks.find(t => t.key === 'WEB-200').title).toBe('Last words');
});

it('saves a change once when the answer of the database gets lost', async () => {
  const { ws, web, budi } = await studio();
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  let lost = 0;
  const lose = async () => {
    lost++;
    throw new Error('Network connection lost.');
  };
  const create = DB => call(budi.accessToken, 'create_task', { workspace: ws.slug, project: 'WEB', title: 'Secret plan' }, { bindings: { DB } });
  expect(await create(afterSaving(lose))).toMatchObject({ error: false, data: { title: 'Secret plan', project: 'WEB' } });
  expect([lost, await count('task')]).toEqual([1, 1]);

  // When it stays unclear, the answer says so instead of "Try again".
  const away = new Proxy(env.DB, {
    get: (d, name) => (name === 'prepare' ? sql => d.prepare(sql.replace('insert into "change_log"', 'insert into "gone"')) : d[name].bind(d)),
  });
  expect(await create(away)).toMatchObject({ error: true, data: UNCLEAR });
  expect(await count('task')).toBe(1);
  expect(JSON.stringify(logged.mock.calls)).not.toContain('Secret plan');
  expect((await db().select().from(task).where(eq(task.projectId, web))).length).toBe(1);
});

/* The database, except that the reply to the first save gets lost. "between" gets what that save would write, and runs right
   after the second try has looked whether it is there. */
const lateSave = between => {
  let saving = false;
  let late;
  const prepare = sql => {
    saving ||= sql.startsWith('insert into "change_log"');
    return env.DB.prepare(sql);
  };
  const batch = async list => {
    if (saving && !late) {
      late = list;
      throw new Error('Network connection lost.');
    }
    const result = await env.DB.batch(list);
    if (late) {
      await between?.(late);
      between = null;
    }
    return result;
  };
  return new Proxy(env.DB, { get: (d, name) => ({ prepare, batch })[name] ?? d[name].bind(d) });
};

it('never calls it a refusal when the first try may have been saved', async () => {
  const { ws, sari, web, budi } = await studio();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await insertTask(ws, web, { key: 'WEB-1', description: '<p>Old</p>' });
  const use = (values, between) =>
    call(budi.accessToken, 'update_tasks', { workspace: ws.slug, changes: [{ task: 'WEB-1', ...values }] }, { bindings: { DB: lateSave(between) } });

  // The first try lands after all, so its own change makes the description stale for the second.
  const values = { description: '<p>New</p>', description_version: textHash('<p>Old</p>') };
  expect(await use(values, late => env.DB.batch(late))).toMatchObject({ error: true, data: UNCLEAR });
  expect((await budi.ask('get_task', { task: 'WEB-1' })).description).toBe('<p>New</p>');

  // The same for a person who can't open the project anymore.
  const close = () => db().update(project).set({ access: 'private' }).where(eq(project.id, web));
  expect(await use({ assignee: sari.memberId }, close)).toMatchObject({ error: true, data: UNCLEAR });
});
