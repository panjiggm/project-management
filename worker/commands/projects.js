import { eq, max, min } from 'drizzle-orm';
import { z } from 'zod';
import { addDays } from '../../shared/dates.js';
import { LIMITS } from '../../shared/limits.js';
import { makeKey } from '../../shared/project-key.js';
import { TEMPLATES } from '../../shared/templates.js';
import { PCOLORS, PICONS } from '../../shared/vocab.js';
import { findMember, requireCanCreate } from '../access.js';
import { insertMany } from '../db/index.js';
import { project, projectMember, projectOrder, task } from '../db/schema.js';
import { ApiError } from '../http.js';
import { date, id, idsOf, keysOf, longText, name, oneOf } from './fields.js';

const fields = {
  name: name('Name your project'),
  desc: longText(LIMITS.projectDesc),
  icon: oneOf(PICONS, 'Choose an icon'),
  color: oneOf(keysOf(PCOLORS), 'Choose a color'),
  lead: id,
  start: date,
  due: date,
};

async function findLead(ctx, memberId) {
  const lead = await findMember(ctx, memberId);
  if (lead.role === 'guest') throw new ApiError(400, 'INVALID', "A guest can't lead a project.");
  return lead;
}

async function freeKey(ctx, projectName) {
  // Deleted projects keep their key, because they can come back.
  const rows = await ctx.db.select({ key: project.key }).from(project).where(eq(project.workspaceId, ctx.membership.id));
  return makeKey(
    projectName,
    rows.map(p => p.key),
  );
}

/* The place after every other task in the workspace. */
export async function lastPosition(ctx) {
  const [{ last }] = await ctx.db
    .select({ last: max(task.position) })
    .from(task)
    .where(eq(task.workspaceId, ctx.membership.id));
  return Math.max(0, last ?? 0);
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
  ctx.changed('order', memberId, { onlyMe: true });
  ctx.log('created project', { projectId: values.id });
}

export const projectCommands = {
  'project.create': {
    payload: z.strictObject({ id, ...fields, template: oneOf(idsOf(TEMPLATES), 'Choose a template') }),
    async run(ctx, p) {
      requireCanCreate(ctx);
      await findLead(ctx, p.lead);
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
};
