import { and, asc, eq, isNull, min } from 'drizzle-orm';
import { z } from 'zod';
import { addDays } from '../../shared/dates.js';
import { LIMITS, withSuffix } from '../../shared/limits.js';
import { makeKey } from '../../shared/project-key.js';
import { TEMPLATES } from '../../shared/templates.js';
import { PCOLORS, PICONS, PSTAT } from '../../shared/vocab.js';
import { findMembers, findProject, findTeam, missing, requireCanCreate } from '../access.js';
import { insertMany } from '../db/index.js';
import { project, projectMember, projectOrder, subtask, task, taskDep, taskKeyAlias, taskLabel } from '../db/schema.js';
import { ApiError } from '../http.js';
import { orderQuery, shapeOrder } from '../read/entities.js';
import { keepAssignees } from './assignments.js';
import { date, id, idsOf, keysOf, longText, name, oneOf, patchOf } from './fields.js';
import { tellAssigned } from './notify.js';
import { lastPosition } from './tasks.js';

const fields = {
  name: name('Name your project'),
  desc: longText(LIMITS.projectDesc),
  icon: oneOf(PICONS, 'Choose an icon'),
  color: oneOf(keysOf(PCOLORS), 'Choose a color'),
  lead: id,
  team: id.nullable(),
  start: date,
  due: date,
};

async function findLead(ctx, memberId) {
  const [lead] = await findMembers(ctx, [memberId]);
  if (lead.role === 'guest') throw new ApiError(400, 'INVALID', "A guest can't lead a project.");
  return lead;
}

async function freeKey(ctx, projectName) {
  // Deleted projects keep their key, because they can come back. Once they are gone for good, old links to tasks that
  // moved out of them still use it.
  const { id } = ctx.membership;
  const projects = await ctx.db.select({ key: project.key }).from(project).where(eq(project.workspaceId, id));
  const links = await ctx.db.select({ key: taskKeyAlias.key }).from(taskKeyAlias).where(eq(taskKeyAlias.workspaceId, id));
  const used = [...projects.map(p => p.key), ...links.map(l => l.key.slice(0, l.key.lastIndexOf('-')))];
  return makeKey(projectName, used);
}

/* A new project, its first members, and its place on top of the creator's sidebar. */
async function addProject(ctx, values) {
  const { id: workspaceId, memberId } = ctx.membership;
  const [{ top }] = await ctx.db
    .select({ top: min(projectOrder.position) })
    .from(projectOrder)
    .where(eq(projectOrder.memberId, memberId));
  ctx.write(
    ctx.db.insert(project).values({ ...values, workspaceId, createdAt: ctx.now, updatedAt: ctx.now }),
    ...insertMany(
      ctx.db,
      projectMember,
      [...new Set([memberId, values.leadId])].map(m => ({ projectId: values.id, memberId: m, workspaceId, perm: 'full' })),
    ),
    ctx.db.insert(projectOrder).values({ memberId, workspaceId, projectId: values.id, position: (top ?? 0) - 1 }),
  );
  ctx.changed('project', values.id, { projectId: values.id });
  ctx.changed('order', memberId, { only: memberId });
  ctx.log('created project', { projectId: values.id });
}

export function setProject(ctx, id, values) {
  ctx.write(
    ctx.db
      .update(project)
      .set({ ...values, updatedAt: ctx.now })
      .where(eq(project.id, id)),
  );
  ctx.changed('project', id, { projectId: id });
}
/* For changes that bring so much with them that loading everything again is simpler. "only" is one member who has to. */
export const reload = (ctx, id, only = null) => ctx.changed('project', id, { projectId: id, op: 'resync', only });

const onProject = (change, opt) => ({
  payload: z.strictObject({ id }),
  async run(ctx, payload) {
    await findProject(ctx, payload.id, 'full', opt);
    change(ctx, payload.id);
  },
});

export const projectCommands = {
  'project.create': {
    payload: z.strictObject({ id, ...fields, team: fields.team.optional(), template: oneOf(idsOf(TEMPLATES), 'Choose a template') }),
    async run(ctx, p) {
      requireCanCreate(ctx);
      await findLead(ctx, p.lead);
      if (p.team) await findTeam(ctx, p.team);
      const key = await freeKey(ctx, p.name);
      const starters = TEMPLATES.find(t => t.id === p.template).tasks;
      await addProject(ctx, {
        id: p.id,
        key,
        name: p.name,
        description: p.desc,
        icon: p.icon,
        color: p.color,
        leadId: p.lead,
        teamId: p.team ?? null,
        start: p.start,
        due: p.due,
        taskSeq: starters.length,
      });
      if (!starters.length) return;
      const last = await lastPosition(ctx);
      const rows = starters.map((title, i) => ({
        id: crypto.randomUUID(),
        workspaceId: ctx.membership.id,
        projectId: p.id,
        key: `${key}-${i + 1}`,
        title,
        status: i ? 'backlog' : 'todo',
        priority: i ? 'medium' : 'high',
        assigneeId: i ? null : ctx.membership.memberId,
        start: addDays(p.start, i * 5),
        due: addDays(p.start, i * 5 + 5),
        position: last + 1 + i,
        createdBy: ctx.membership.memberId,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      }));
      ctx.write(...insertMany(ctx.db, task, rows));
      for (const t of rows) {
        ctx.changed('task', t.id, { projectId: p.id });
        ctx.log('created', { taskId: t.id, projectId: p.id });
      }
    },
  },

  'project.update': {
    payload: z.strictObject({ id, patch: patchOf({ ...fields, status: oneOf(keysOf(PSTAT), 'Choose a status') }) }),
    async run(ctx, { id, patch: { desc, lead, team, ...rest } }) {
      const { status, leadId } = await findProject(ctx, id, 'full');
      const values = { ...rest };
      if (rest.status && rest.status !== status) ctx.log('changed status of project', { projectId: id, extra: `to ${PSTAT[rest.status].name}` });
      if (desc !== undefined) values.description = desc;
      if (team !== undefined) values.teamId = team && (await findTeam(ctx, team)).id;
      if (lead !== undefined) {
        values.leadId = (await findLead(ctx, lead)).id;
        const row = { projectId: id, memberId: lead, workspaceId: ctx.membership.id, perm: 'full' };
        ctx.write(
          ctx.db
            .insert(projectMember)
            .values(row)
            .onConflictDoUpdate({ target: [projectMember.projectId, projectMember.memberId], set: { perm: 'full' } }),
        );
        if (lead !== leadId) reload(ctx, id, lead);
      }
      setProject(ctx, id, values);
    },
  },

  /* The copy starts over: open tasks only, all of them to do, numbered from 1. */
  'project.duplicate': {
    payload: z.strictObject({ id, newId: id, start: date }),
    async run(ctx, { id, newId, start }) {
      const from = await findProject(ctx, id, 'view');
      requireCanCreate(ctx);
      const copyName = withSuffix(from.name, ' copy', LIMITS.name);
      const key = await freeKey(ctx, copyName);
      const open = and(eq(task.projectId, id), isNull(task.deletedAt), isNull(task.archivedAt));
      const [tasks, labels, deps, subtasks] = await ctx.db.batch([
        ctx.db.select().from(task).where(open).orderBy(asc(task.position), asc(task.id)),
        ctx.db.select({ row: taskLabel }).from(taskLabel).innerJoin(task, eq(task.id, taskLabel.taskId)).where(open),
        ctx.db.select({ row: taskDep }).from(taskDep).innerJoin(task, eq(task.id, taskDep.taskId)).where(open),
        ctx.db
          .select({ row: subtask })
          .from(subtask)
          .innerJoin(task, eq(task.id, subtask.taskId))
          .where(and(open, isNull(subtask.deletedAt))),
      ]);
      const last = await lastPosition(ctx);
      const copyOf = new Map(tasks.map(t => [t.id, crypto.randomUUID()]));
      const { description, icon, color, leadId, teamId, access, due } = from;
      const copy = { id: newId, key, name: copyName, description, icon, color, leadId, teamId, access, start, due, taskSeq: tasks.length };
      await addProject(ctx, copy);
      const doing = [...tasks, ...subtasks.map(s => s.row)].map(x => x.assigneeId);
      const stillFor = await keepAssignees(ctx, copy, doing, [ctx.membership.memberId, leadId]);
      const copies = tasks.map((t, i) => ({
        ...t,
        id: copyOf.get(t.id),
        projectId: newId,
        assigneeId: stillFor(t.assigneeId),
        key: `${key}-${i + 1}`,
        status: 'todo',
        prevStatus: null,
        nextTaskId: null,
        completedAt: null,
        position: last + 1 + i,
        createdBy: ctx.membership.memberId,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      }));
      ctx.write(
        ...insertMany(ctx.db, task, copies),
        ...insertMany(
          ctx.db,
          taskLabel,
          labels.map(({ row }) => ({ ...row, taskId: copyOf.get(row.taskId) })),
        ),
        ...insertMany(
          ctx.db,
          taskDep,
          deps
            .filter(({ row }) => copyOf.has(row.dependsOnId))
            .map(({ row }) => ({ ...row, taskId: copyOf.get(row.taskId), dependsOnId: copyOf.get(row.dependsOnId) })),
        ),
        ...insertMany(
          ctx.db,
          subtask,
          subtasks.map(({ row }) => ({ ...row, id: crypto.randomUUID(), taskId: copyOf.get(row.taskId), assigneeId: stillFor(row.assigneeId) })),
        ),
      );
      await tellAssigned(ctx, copies);
      reload(ctx, newId);
    },
  },

  'project.archive': onProject((ctx, id) => setProject(ctx, id, { archivedAt: ctx.now })),
  'project.unarchive': onProject((ctx, id) => setProject(ctx, id, { archivedAt: null })),
  'project.delete': onProject((ctx, id) => setProject(ctx, id, { deletedAt: ctx.now })),
  'project.restore': onProject(
    (ctx, id) => {
      setProject(ctx, id, { deletedAt: null });
      reload(ctx, id);
    },
    { deleted: true },
  ),

  'project.reorder': {
    payload: z.strictObject({
      order: z
        .array(id)
        .min(1)
        .max(LIMITS.order)
        .refine(list => new Set(list).size === list.length, 'A project can only be in the list once.'),
    }),
    async run(ctx, { order }) {
      const { id: workspaceId, memberId } = ctx.membership;
      const visible = new Set(shapeOrder(ctx.membership, await orderQuery(ctx.db, ctx.membership)));
      if (!order.every(id => visible.has(id))) throw missing('project');
      ctx.write(
        ctx.db.delete(projectOrder).where(and(eq(projectOrder.workspaceId, workspaceId), eq(projectOrder.memberId, memberId))),
        ...insertMany(
          ctx.db,
          projectOrder,
          order.map((projectId, position) => ({ projectId, position, memberId, workspaceId })),
        ),
      );
      ctx.changed('order', memberId, { only: memberId });
    },
  },
};
