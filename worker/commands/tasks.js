import { and, eq, isNull, max, sql } from 'drizzle-orm';
import { z } from 'zod';
import { LIMITS, withSuffix } from '../../shared/limits.js';
import { textHash } from '../../shared/text-hash.js';
import { ESTIMATES, LABELS, PRIOS, RECUR_DAYS, STATUSES } from '../../shared/vocab.js';
import { canSeeTasks, findProject, findTask, findTasks } from '../access.js';
import { inList, insertMany } from '../db/index.js';
import { file, project, subtask, task, taskDep, taskKeyAlias, taskLabel } from '../db/schema.js';
import { cleanHtml } from '../html.js';
import { ApiError } from '../http.js';
import { assign, keepAssignees } from './assignments.js';
import { date, id, idsOf, keysOf, longText, oneOf, patchOf, title } from './fields.js';
import { tasksCameOrWent, tellAssigned, tellStatus } from './notify.js';
import { activityFor, needsSpacing, nextDue } from './task-rules.js';

const once = list => new Set(list).size === list.length;
const manyIds = z.array(id).min(1).max(LIMITS.batch, `Change at most ${LIMITS.batch} tasks at a time`).refine(once, 'A task can only be in the list once.');
const fields = {
  title,
  desc: longText(LIMITS.desc),
  status: oneOf(idsOf(STATUSES), 'Choose a status'),
  assignee: id.nullable(),
  priority: oneOf(idsOf(PRIOS), 'Choose a priority'),
  due: date.nullable(),
  start: date.nullable(),
  labels: z.array(oneOf(idsOf(LABELS), 'Choose a label')).refine(once, 'A label can only be used once.'),
  deps: z.array(id).max(LIMITS.blockers, `A task can wait for at most ${LIMITS.blockers} others`).refine(once, 'A task can only be in the list once.'),
  estimate: oneOf(ESTIMATES, 'Choose an estimate').nullable(),
  recur: oneOf(keysOf(RECUR_DAYS), 'Choose how often it repeats').nullable(),
  order: z.number(),
};
const subtasksField = z.array(z.strictObject({ id, title })).max(LIMITS.batch);

/* From the names the browser uses to the columns. Labels and deps have their own tables. */
const COLUMNS = { desc: 'description', assignee: 'assigneeId', order: 'position' };
const columnsOf = patch =>
  Object.fromEntries(
    Object.entries(patch)
      .filter(([k]) => k !== 'labels' && k !== 'deps')
      .map(([k, v]) => [COLUMNS[k] ?? k, v]),
  );

/* The place after every other task in the workspace. */
export async function lastPosition(ctx) {
  const [{ last }] = await ctx.db
    .select({ last: max(task.position) })
    .from(task)
    .where(eq(task.workspaceId, ctx.membership.id));
  return Math.max(0, last ?? 0);
}

/* New numbers for tasks in these projects, in the same order. A number is never used twice, so deleted tasks keep theirs. */
async function takeKeys(ctx, projectIds) {
  if (!projectIds.length) return [];
  const rows = await ctx.db
    .select({ id: project.id, key: project.key, taskSeq: project.taskSeq })
    .from(project)
    .where(and(eq(project.workspaceId, ctx.membership.id), inList(project.id, projectIds)));
  const projects = new Map(rows.map(p => [p.id, p]));
  const keys = projectIds.map(id => {
    const p = projects.get(id);
    return `${p.key}-${++p.taskSeq}`;
  });
  for (const p of rows) ctx.write(ctx.db.update(project).set({ taskSeq: p.taskSeq }).where(eq(project.id, p.id)));
  return keys;
}

/* Adds tasks to their projects, tells who gets them, and answers with their keys.
   items: [{ row: the columns that differ from an empty task, labels, deps, subtasks: rows without a task }] */
export async function addTasks(ctx, items, { tell = true } = {}) {
  const { id: workspaceId, memberId } = ctx.membership;
  const keys = await takeKeys(
    ctx,
    items.map(i => i.row.projectId),
  );
  const last = await lastPosition(ctx);
  const rowsOf = make => items.flatMap(({ row, ...item }) => make(item, row.id));
  ctx.write(
    ...items.flatMap(({ row }, i) =>
      insertMany(ctx.db, task, [
        {
          ...row,
          position: row.position ?? last + 1 + i,
          workspaceId,
          key: keys[i],
          nextTaskId: null,
          createdBy: memberId,
          createdAt: ctx.now,
          updatedAt: ctx.now,
        },
      ]),
    ),
    ...insertMany(
      ctx.db,
      taskLabel,
      rowsOf(({ labels = [] }, taskId) => labels.map(label => ({ taskId, label, workspaceId }))),
    ),
    ...insertMany(
      ctx.db,
      taskDep,
      rowsOf(({ deps = [] }, taskId) => deps.map(dependsOnId => ({ taskId, dependsOnId, workspaceId }))),
    ),
    ...insertMany(
      ctx.db,
      subtask,
      rowsOf(({ subtasks = [] }, taskId) => subtasks.map((s, position) => ({ ...s, taskId, position, workspaceId }))),
    ),
  );
  for (const { row } of items) {
    ctx.changed('task', row.id, { projectId: row.projectId });
    ctx.log('created', { taskId: row.id, projectId: row.projectId });
  }
  if (tell)
    await tellAssigned(
      ctx,
      items.map(i => i.row),
    );
  return keys;
}

/* The labels, deps and subtasks of tasks: id => { labels, deps, subtasks }. Links to deleted tasks are left out. */
export async function partsOf(ctx, ids) {
  const [labels, deps, subtasks] = await ctx.db.batch([
    ctx.db
      .select()
      .from(taskLabel)
      .where(inList(taskLabel.taskId, ids))
      .orderBy(sql`rowid`),
    ctx.db
      .select({ taskId: taskDep.taskId, id: taskDep.dependsOnId })
      .from(taskDep)
      .innerJoin(task, eq(task.id, taskDep.dependsOnId))
      .where(and(inList(taskDep.taskId, ids), isNull(task.deletedAt)))
      .orderBy(sql`${taskDep}.rowid`),
    ctx.db
      .select()
      .from(subtask)
      .where(and(inList(subtask.taskId, ids), isNull(subtask.deletedAt)))
      .orderBy(subtask.position, subtask.id),
  ]);
  const parts = new Map(ids.map(id => [id, { labels: [], deps: [], subtasks: [] }]));
  for (const l of labels) parts.get(l.taskId).labels.push(l.label);
  for (const d of deps) parts.get(d.taskId).deps.push(d.id);
  for (const s of subtasks) parts.get(s.taskId).subtasks.push(s);
  return id => parts.get(id);
}
export const copySubtask = ({ title, done, note, assigneeId, due }, id = crypto.randomUUID()) => ({ id, title, done, note, assigneeId, due });

/* Checks what tasks point at. items: [{ id, projectId, patch }], and "old" has the blockers and the assignee from before.
   Only what is new is checked: a task may already wait for one that this person can't open. Answers with the names of the assignees. */
async function checkLinks(ctx, items, old = () => ({ deps: [] })) {
  if (items.some(({ id, patch }) => patch.deps?.includes(id))) throw new ApiError(400, 'INVALID', "A task can't wait for itself.");
  const added = items.flatMap(({ id, patch }) => (patch.deps ?? []).filter(d => !old(id).deps.includes(d)));
  await findTasks(ctx, [...new Set(added)], 'view');
  const given = items.filter(({ id, patch }) => patch.assignee && patch.assignee !== old(id).assignee);
  const people = await assign(
    ctx,
    given.map(({ projectId, patch }) => ({ projectId, memberId: patch.assignee })),
  );
  return Object.fromEntries([...people].map(([id, m]) => [id, m.name]));
}
/* Nobody can mean to remove a blocker that they can't see, so those stay. */
async function withHiddenDeps(ctx, items, depsOf) {
  const left = items.flatMap(({ id, patch }) => (patch.deps ? depsOf(id).filter(d => !patch.deps.includes(d)) : []));
  if (!left.length) return items;
  const visible = await canSeeTasks(ctx, [...new Set(left)]);
  return items.map(item => {
    if (!item.patch.deps) return item;
    const hidden = depsOf(item.id).filter(d => !visible.has(d) && !item.patch.deps.includes(d));
    return { ...item, patch: { ...item.patch, deps: [...hidden, ...item.patch.deps] } };
  });
}

/* Numbers a column 1, 2, 3, … again when two of its cards are too close. "placed" are tasks as they will be. */
async function spaceOut(ctx, placed) {
  const statuses = [...new Set(placed.map(t => t.status))];
  if (!statuses.length) return;
  const inWorkspace = and(eq(task.workspaceId, ctx.membership.id), isNull(task.deletedAt), inList(task.status, statuses));
  const columns = { id: task.id, projectId: task.projectId, status: task.status, position: task.position };
  const rows = await ctx.db.select(columns).from(task).where(inWorkspace);
  const moved = new Set(placed.map(t => t.id));
  const all = [...rows.filter(t => !moved.has(t.id)), ...placed];
  const changes = [];
  for (const status of statuses) {
    const column = all.filter(t => t.status === status).sort((a, b) => a.position - b.position || (a.id < b.id ? -1 : 1));
    const tooClose = column.some(
      (t, i) =>
        moved.has(t.id) &&
        needsSpacing(
          t.position,
          [column[i - 1], column[i + 1]].filter(Boolean).map(n => n.position),
        ),
    );
    if (!tooClose) continue;
    column.forEach((t, i) => {
      if (t.position !== i + 1) changes.push({ ...t, position: i + 1 });
    });
  }
  if (!changes.length) return;
  const list = JSON.stringify(changes.map(t => [t.id, t.position]));
  ctx.write(
    ctx.db
      .update(task)
      .set({ position: sql`v.position` })
      .from(sql`(select value ->> 0 as id, value ->> 1 as position from json_each(${list})) as v`)
      .where(eq(task.id, sql`v.id`)),
  );
  for (const t of changes) ctx.changed('task', t.id, { projectId: t.projectId });
}

/* The next task of every repeating one that was just completed, unless it already has one. */
async function scheduleNext(ctx, completed) {
  const repeating = completed.filter(({ row }) => row.recur && row.due);
  if (!repeating.length) return;
  const scheduled = repeating.map(({ row }) => row.nextTaskId).filter(Boolean);
  const alive = await ctx.db
    .select({ id: task.id })
    .from(task)
    .where(and(inList(task.id, scheduled), isNull(task.deletedAt)));
  const existing = new Set(alive.map(t => t.id));
  const items = repeating
    .filter(({ row }) => !existing.has(row.nextTaskId))
    .map(({ row, labels, deps, subtasks }) => {
      const due = nextDue(row.due, row.recur);
      const { projectId, title, description, priority, assigneeId, estimate, recur } = row;
      const newId = crypto.randomUUID();
      ctx.write(ctx.db.update(task).set({ nextTaskId: newId }).where(eq(task.id, row.id)));
      return {
        row: { id: newId, projectId, title, description, priority, assigneeId, estimate, recur, status: 'todo', due, start: due },
        labels,
        deps,
        subtasks: subtasks.map(s => ({ ...copySubtask(s), done: false })),
      };
    });
  // Nobody gave it to them: it is the same task again.
  if (items.length) await addTasks(ctx, items, { tell: false });
}

const cleaned = patch => (patch.desc === undefined ? patch : { ...patch, desc: cleanHtml(patch.desc) });

async function updateTasks(ctx, wanted) {
  const ids = wanted.map(i => i.id);
  const tasks = await findTasks(ctx, ids, 'edit');
  const parts = await partsOf(ctx, ids);
  const before = new Map(tasks.map(t => [t.id, { deps: parts(t.id).deps, assignee: t.assigneeId }]));
  const names = await checkLinks(
    ctx,
    wanted.map((item, i) => ({ ...item, projectId: tasks[i].projectId })),
    id => before.get(id),
  );
  const items = await withHiddenDeps(ctx, wanted, id => parts(id).deps);
  const workspaceId = ctx.membership.id;
  const relabeled = items.filter(i => i.patch.labels);
  const relinked = items.filter(i => i.patch.deps);
  if (relabeled.length) ctx.write(ctx.db.delete(taskLabel).where(inList(taskLabel.taskId, idsOf(relabeled))));
  if (relinked.length) ctx.write(ctx.db.delete(taskDep).where(inList(taskDep.taskId, idsOf(relinked))));
  ctx.write(
    ...insertMany(
      ctx.db,
      taskLabel,
      relabeled.flatMap(({ id: taskId, patch }) => patch.labels.map(label => ({ taskId, label, workspaceId }))),
    ),
    ...insertMany(
      ctx.db,
      taskDep,
      relinked.flatMap(({ id: taskId, patch }) => patch.deps.map(dependsOnId => ({ taskId, dependsOnId, workspaceId }))),
    ),
  );

  const placed = [];
  const completed = [];
  const [given, moved] = [[], []];
  const { memberId } = ctx.membership;
  items.forEach(({ id: taskId, patch: raw, base }, i) => {
    const old = tasks[i];
    const patch = cleaned(raw);
    const values = { ...columnsOf(patch), updatedAt: ctx.now };
    if (patch.status && patch.status !== old.status) {
      if (patch.status === 'done') Object.assign(values, { completedAt: ctx.now, prevStatus: old.status });
      else values.completedAt = null;
    }
    if (patch.desc !== undefined && patch.desc !== old.description) {
      values.descriptionBy = memberId;
      const theirs = old.descriptionBy && old.descriptionBy !== memberId;
      if (theirs && base !== undefined && base !== textHash(old.description))
        ctx.reply({ replaced: { id: taskId, by: old.descriptionBy, desc: old.description } });
    }
    const row = { ...old, ...values };
    const { labels, deps, subtasks } = { ...parts(taskId), ...(patch.labels && { labels: patch.labels }), ...(patch.deps && { deps: patch.deps }) };
    ctx.write(ctx.db.update(task).set(values).where(eq(task.id, taskId)));
    ctx.changed('task', taskId, { projectId: old.projectId });
    if (patch.order !== undefined) placed.push(row);
    if (row.assigneeId !== old.assigneeId) given.push(row);
    else if (row.status !== old.status) moved.push(row);
    if (row.status === 'done' && old.status !== 'done') completed.push({ row, labels, deps, subtasks });
    const was = { ...old, assignee: old.assigneeId, labels: parts(taskId).labels, deps: parts(taskId).deps };
    for (const { verb, extra } of activityFor(was, patch, names)) ctx.log(verb, { taskId, projectId: old.projectId, extra });
  });
  await tellAssigned(ctx, given);
  await tellStatus(ctx, moved);
  await spaceOut(ctx, placed);
  await scheduleNext(ctx, completed);
}

/* The tasks that wait for these ones. Their list of blockers changes with them. */
async function waitingFor(ctx, ids) {
  return ctx.db
    .selectDistinct({ id: task.id, projectId: task.projectId })
    .from(taskDep)
    .innerJoin(task, eq(task.id, taskDep.taskId))
    .where(inList(taskDep.dependsOnId, ids));
}

/* One change to many tasks. values: a function of ctx. */
const onTasks = (values, { deleted, verb, links } = {}) => ({
  payload: z.strictObject({ ids: manyIds }),
  async run(ctx, { ids }) {
    const tasks = await findTasks(ctx, ids, 'edit', { deleted });
    ctx.write(
      ctx.db
        .update(task)
        .set({ ...values(ctx), updatedAt: ctx.now })
        .where(inList(task.id, ids)),
    );
    for (const t of [...tasks, ...(links ? await waitingFor(ctx, ids) : [])]) ctx.changed('task', t.id, { projectId: t.projectId });
    if (links) await tasksCameOrWent(ctx, ids);
    if (verb) for (const t of tasks) ctx.log(verb, { taskId: t.id, projectId: t.projectId });
  },
});

export const taskCommands = {
  'task.create': {
    payload: z.strictObject({ id, project: id, ...z.strictObject(fields).partial().shape, title, subtasks: subtasksField.optional() }),
    async run(ctx, { id: taskId, project: projectId, subtasks, ...raw }) {
      await findProject(ctx, projectId, 'edit');
      const patch = cleaned(raw);
      await checkLinks(ctx, [{ id: taskId, projectId, patch }]);
      const row = { id: taskId, projectId, ...columnsOf(patch) };
      if (row.status === 'done') row.completedAt = ctx.now;
      await addTasks(ctx, [{ row, labels: patch.labels, deps: patch.deps, subtasks }]);
      if (patch.order !== undefined) await spaceOut(ctx, [{ status: 'todo', ...row }]);
    },
  },
  'task.update': {
    // base: textHash() of the description that was edited.
    payload: z.strictObject({ id, patch: patchOf(fields), base: z.string().max(20).optional() }),
    run: (ctx, item) => updateTasks(ctx, [item]),
  },
  /* Every task has its own patch, so that Undo can give each one its old values back. */
  'task.bulkUpdate': {
    payload: z.strictObject({
      items: z
        .array(z.strictObject({ id, patch: patchOf(fields) }))
        .min(1)
        .max(LIMITS.batch, `Change at most ${LIMITS.batch} tasks at a time`)
        .refine(items => once(idsOf(items)), 'A task can only be in the list once.'),
    }),
    run: (ctx, { items }) => updateTasks(ctx, items),
  },

  'task.move': {
    payload: z.strictObject({ id, project: id }),
    async run(ctx, { id: taskId, project: projectId }) {
      const t = await findTask(ctx, taskId, 'edit');
      const to = await findProject(ctx, projectId, 'edit');
      if (t.projectId === projectId) return;
      const aliases = await ctx.db.select().from(taskKeyAlias).where(eq(taskKeyAlias.taskId, taskId));
      const old = aliases.find(a => a.key.slice(0, a.key.lastIndexOf('-')) === to.key);
      const key = old?.key ?? (await takeKeys(ctx, [projectId]))[0];
      const workspaceId = ctx.membership.id;
      const { subtasks } = (await partsOf(ctx, [taskId]))(taskId);
      const stillFor = await keepAssignees(ctx, to, [t.assigneeId, ...subtasks.map(s => s.assigneeId)]);
      const lost = subtasks.filter(s => s.assigneeId && !stillFor(s.assigneeId));
      if (lost.length)
        ctx.write(
          ctx.db
            .update(subtask)
            .set({ assigneeId: null })
            .where(inList(subtask.id, idsOf(lost))),
        );
      if (old) ctx.write(ctx.db.delete(taskKeyAlias).where(and(eq(taskKeyAlias.workspaceId, workspaceId), eq(taskKeyAlias.key, key))));
      ctx.write(
        ctx.db
          .update(task)
          .set({ projectId, key, assigneeId: stillFor(t.assigneeId), updatedAt: ctx.now })
          .where(eq(task.id, taskId)),
        ctx.db.insert(taskKeyAlias).values({ workspaceId, taskId, key: t.key }),
        // Also the deleted ones and those still on their way.
        ctx.db.update(file).set({ projectId }).where(eq(file.taskId, taskId)),
      );
      // The old project, so that a guest who can't open the new one hears that it is gone.
      ctx.changed('task', taskId, { projectId: t.projectId });
      await tasksCameOrWent(ctx, [taskId]);
      ctx.log('moved', { taskId, projectId, extra: `to ${to.name}` });
    },
  },

  'task.duplicate': {
    payload: z.strictObject({ id, newId: id, subtaskIds: z.array(id).max(LIMITS.batch) }),
    async run(ctx, { id: taskId, newId, subtaskIds }) {
      const t = await findTask(ctx, taskId, 'edit');
      const { labels, deps, subtasks } = (await partsOf(ctx, [taskId]))(taskId);
      if (subtasks.length !== subtaskIds.length) throw new ApiError(400, 'INVALID', 'This task has changed. Reload the page and try again.');
      await addTasks(ctx, [
        {
          row: { ...t, id: newId, title: withSuffix(t.title, ' (copy)', LIMITS.title), position: null, archivedAt: null },
          labels,
          deps,
          subtasks: subtasks.map((s, i) => copySubtask(s, subtaskIds[i])),
        },
      ]);
    },
  },

  'task.archive': onTasks(ctx => ({ archivedAt: ctx.now }), { verb: 'archived' }),
  'task.unarchive': onTasks(() => ({ archivedAt: null }), { verb: 'restored' }),
  'task.delete': onTasks(ctx => ({ deletedAt: ctx.now }), { links: true }),
  'task.restore': onTasks(() => ({ deletedAt: null }), { deleted: true, links: true }),
};
