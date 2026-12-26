import { and, eq, isNotNull, isNull, max } from 'drizzle-orm';
import { z } from 'zod';
import { LIMITS } from '../../shared/limits.js';
import { findTask, missing } from '../access.js';
import { subtask, task } from '../db/schema.js';
import { escapeHtml } from '../html.js';
import { assign } from './assignments.js';
import { date, id, longText, patchOf, title } from './fields.js';
import { addTasks, partsOf } from './tasks.js';

/* A subtask that this person may change, with its task. */
async function findSubtask(ctx, subtaskId, { deleted = false } = {}) {
  const [found] = await ctx.db
    .select()
    .from(subtask)
    .where(and(eq(subtask.workspaceId, ctx.membership.id), eq(subtask.id, subtaskId), deleted ? isNotNull(subtask.deletedAt) : isNull(subtask.deletedAt)));
  if (!found) throw missing('subtask');
  return { sub: found, parent: await findTask(ctx, found.taskId, 'edit') };
}

/* Browsers receive subtasks as a part of their task. */
function touchTask(ctx, t) {
  ctx.write(ctx.db.update(task).set({ updatedAt: ctx.now }).where(eq(task.id, t.id)));
  ctx.changed('task', t.id, { projectId: t.projectId });
}
function setSubtask(ctx, { sub, parent }, values) {
  ctx.write(ctx.db.update(subtask).set(values).where(eq(subtask.id, sub.id)));
  touchTask(ctx, parent);
}
const say = (ctx, verb, t, extra) => ctx.log(verb, { taskId: t.id, projectId: t.projectId, extra });

export const subtaskCommands = {
  'subtask.create': {
    payload: z.strictObject({ id, task: id, title }),
    async run(ctx, { id: subtaskId, task: taskId, title }) {
      const parent = await findTask(ctx, taskId, 'edit');
      const [{ last }] = await ctx.db
        .select({ last: max(subtask.position) })
        .from(subtask)
        .where(eq(subtask.taskId, taskId));
      const row = { id: subtaskId, workspaceId: ctx.membership.id, taskId, title, position: (last ?? 0) + 1 };
      ctx.write(ctx.db.insert(subtask).values(row));
      touchTask(ctx, parent);
      say(ctx, 'added subtask to', parent, `“${title}”`);
    },
  },
  'subtask.update': {
    payload: z.strictObject({
      id,
      patch: patchOf({ title, done: z.boolean(), note: longText(LIMITS.note), assignee: id.nullable(), due: date.nullable() }),
    }),
    async run(ctx, { id: subtaskId, patch: { assignee, ...values } }) {
      const found = await findSubtask(ctx, subtaskId);
      if (assignee && assignee !== found.sub.assigneeId) await assign(ctx, [{ projectId: found.parent.projectId, memberId: assignee }]);
      setSubtask(ctx, found, assignee === undefined ? values : { ...values, assigneeId: assignee });
      if (values.done !== undefined && values.done !== found.sub.done)
        say(ctx, values.done ? 'completed subtask on' : 'reopened subtask on', found.parent, `“${values.title ?? found.sub.title}”`);
    },
  },
  'subtask.delete': {
    payload: z.strictObject({ id }),
    run: async (ctx, { id }) => setSubtask(ctx, await findSubtask(ctx, id), { deletedAt: ctx.now }),
  },
  'subtask.restore': {
    payload: z.strictObject({ id }),
    run: async (ctx, { id }) => setSubtask(ctx, await findSubtask(ctx, id, { deleted: true }), { deletedAt: null }),
  },
  'subtask.promote': {
    payload: z.strictObject({ id, newId: id }),
    async run(ctx, { id: subtaskId, newId }) {
      const found = await findSubtask(ctx, subtaskId);
      const { sub, parent } = found;
      const { labels } = (await partsOf(ctx, [parent.id]))(parent.id);
      setSubtask(ctx, found, { deletedAt: ctx.now });
      const row = {
        id: newId,
        projectId: parent.projectId,
        title: sub.title,
        description: sub.note ? `<p>${escapeHtml(sub.note)}</p>` : '',
        status: sub.done ? 'done' : 'todo',
        completedAt: sub.done ? ctx.now : null,
        priority: parent.priority,
        assigneeId: sub.assigneeId ?? parent.assigneeId,
        due: sub.due,
      };
      const [key] = await addTasks(ctx, [{ row, labels }]);
      say(ctx, 'converted a subtask of', parent, `into ${key}`);
    },
  },
};
