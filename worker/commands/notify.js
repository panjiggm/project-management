import { and, eq, isNull, ne } from 'drizzle-orm';
import { ST } from '../../shared/vocab.js';
import { effectivePerm } from '../access.js';
import { inList, insertMany } from '../db/index.js';
import { comment, file, member, notification, project, projectMember, task, userPref } from '../db/schema.js';

/* ---------- telling people about something ----------
   The only place that writes notifications. */

const SNIPPET = 200;
/* From this many on, one notification covers all of them. */
const TOO_MANY = 6;
/* What each type is called in the preferences. A request for access can't be turned off. */
const PREF = { mention: 'mention', assign: 'assign', comment: 'comment', update: 'status' };

/* The ones of these people who can open a project, by id. Someone who left or belongs to another workspace is not in it. */
export async function whoCanOpen(ctx, projectId, memberIds) {
  if (!memberIds.length) return new Set();
  const rows = await ctx.db
    .select({ id: member.id, role: member.role, project, perm: projectMember.perm })
    .from(member)
    .innerJoin(project, eq(project.id, projectId))
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, member.id)))
    .where(and(eq(member.workspaceId, ctx.membership.id), inList(member.id, memberIds), ne(member.status, 'removed')));
  return new Set(rows.filter(r => effectivePerm({ role: r.role, memberId: r.id }, r.project, r.perm)).map(r => r.id));
}

/* items: [{ to, type, taskId?, projectId?, commentId?, text, snippet? }]. Nobody hears about what they did themselves, or what
   they turned off. Whoever calls this makes sure that they can open the project. */
export async function notify(ctx, items) {
  const { id: workspaceId, memberId: actorId } = ctx.membership;
  const others = items.filter(i => i.to && i.to !== actorId);
  if (!others.length) return;
  const people = await ctx.db
    .select({ id: member.id, prefs: userPref.notifPrefs })
    .from(member)
    .leftJoin(userPref, eq(userPref.userId, member.userId))
    .where(
      and(
        eq(member.workspaceId, workspaceId),
        ne(member.status, 'removed'),
        inList(
          member.id,
          others.map(i => i.to),
        ),
      ),
    );
  const prefsOf = new Map(people.map(p => [p.id, p.prefs ?? {}]));
  const wanted = others.filter(i => prefsOf.has(i.to) && prefsOf.get(i.to)[PREF[i.type]] !== false);
  ctx.write(
    ...insertMany(
      ctx.db,
      notification,
      wanted.map(({ to, snippet = '', ...values }) => ({
        ...values,
        id: crypto.randomUUID(),
        workspaceId,
        memberId: to,
        actorId,
        snippet: snippet.slice(0, SNIPPET),
        createdAt: ctx.now,
      })),
    ),
  );
  for (const i of wanted) ctx.changed('inbox', i.to, { only: i.to });
}

/* tasks: [{ id, assigneeId }]. One notification for each, or a single one for someone with many. */
const perPerson = (tasks, one, all) =>
  Object.entries(Object.groupBy(tasks, t => t.assigneeId)).flatMap(([to, list]) =>
    list.length < TOO_MANY ? list.map(t => ({ to, taskId: t.id, ...one(t) })) : { to, ...all(list.length) },
  );
export const tellAssigned = (ctx, tasks) =>
  notify(
    ctx,
    perPerson(
      tasks.filter(t => t.assigneeId),
      () => ({ type: 'assign', text: 'assigned you' }),
      n => ({ type: 'assign', text: `assigned you ${n} tasks` }),
    ),
  );
export const tellStatus = (ctx, tasks) =>
  notify(
    ctx,
    perPerson(
      tasks.filter(t => t.assigneeId),
      t => ({ type: 'update', text: `moved to ${ST[t.status].name}` }),
      n => ({ type: 'update', text: `updated ${n} of your tasks` }),
    ),
  );

/* ---------- things that come and go together with something else ---------- */

/* The inboxes with notifications about these tasks or comments. */
async function inboxesChanged(ctx, column, ids) {
  const rows = await ctx.db.selectDistinct({ memberId: notification.memberId }).from(notification).where(inList(column, ids));
  for (const { memberId } of rows) ctx.changed('inbox', memberId, { only: memberId });
}
export const commentsChanged = (ctx, ids) => inboxesChanged(ctx, notification.commentId, ids);

/* For tasks that people can open now, or not anymore. */
export async function tasksCameOrWent(ctx, ids) {
  const comments = await ctx.db
    .select({ id: comment.id, projectId: task.projectId })
    .from(comment)
    .innerJoin(task, eq(task.id, comment.taskId))
    .where(and(inList(comment.taskId, ids), isNull(comment.deletedAt)));
  for (const c of comments) ctx.changed('comment', c.id, { projectId: c.projectId });
  const files = await ctx.db
    .select({ id: file.id, projectId: file.projectId })
    .from(file)
    .where(and(inList(file.taskId, ids), isNull(file.deletedAt), eq(file.status, 'ready')));
  for (const f of files) ctx.changed('file', f.id, { projectId: f.projectId });
  await inboxesChanged(ctx, notification.taskId, ids);
}
