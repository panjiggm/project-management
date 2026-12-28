import { and, eq, isNotNull } from 'drizzle-orm';
import { effectivePerm, findMembers } from '../access.js';
import { inList } from '../db/index.js';
import { member, project, projectMember, subtask, task } from '../db/schema.js';
import { ApiError } from '../http.js';

export const CANT_OPEN = "They can't open this project. Share it with them first.";

/* ---------- who a task can be given to ----------
   Only people who can open its project. A member who gets a task in an open project joins it, so that they can work on it. */

/* Which of these people can open the project. The members among them join it. */
function welcome(ctx, project, people, permOf) {
  const able = new Set();
  for (const m of people) {
    const person = { role: m.role, memberId: m.id };
    if (!effectivePerm(person, project, permOf(m.id))) continue;
    able.add(m.id);
    if (m.role !== 'member' || permOf(m.id) || project.leadId === m.id) continue;
    const row = { projectId: project.id, memberId: m.id, workspaceId: ctx.membership.id, perm: 'edit' };
    ctx.write(ctx.db.insert(projectMember).values(row).onConflictDoNothing());
    ctx.changed('project', project.id, { projectId: project.id });
  }
  return able;
}

/* items: [{ projectId, memberId }], who gets a task where. Answers with these people by id. */
export async function assign(ctx, items) {
  if (!items.length) return new Map();
  const memberIds = [...new Set(items.map(i => i.memberId))];
  const people = new Map((await findMembers(ctx, memberIds, { invited: true })).map(m => [m.id, m]));
  const projectIds = [...new Set(items.map(i => i.projectId))];
  const [projects, perms] = await ctx.db.batch([
    ctx.db.select().from(project).where(inList(project.id, projectIds)),
    ctx.db
      .select()
      .from(projectMember)
      .where(and(inList(projectMember.projectId, projectIds), inList(projectMember.memberId, memberIds))),
  ]);
  for (const p of projects) {
    const wanted = new Set(items.filter(i => i.projectId === p.id).map(i => i.memberId));
    const permOf = id => perms.find(r => r.projectId === p.id && r.memberId === id)?.perm;
    const able = welcome(
      ctx,
      p,
      [...wanted].map(id => people.get(id)),
      permOf,
    );
    if (able.size < wanted.size) throw new ApiError(400, 'INVALID', CANT_OPEN);
  }
  return people;
}

/* For tasks that arrive in a project with people on them: a function that leaves out who can't open it.
   members: ids of who is in a project that isn't saved yet. */
export async function keepAssignees(ctx, to, memberIds, members) {
  const ids = [...new Set(memberIds.filter(Boolean))];
  if (!ids.length) return () => null;
  const [people, perms] = await ctx.db.batch([
    ctx.db
      .select()
      .from(member)
      .where(and(eq(member.workspaceId, ctx.membership.id), inList(member.id, ids))),
    ctx.db.select().from(projectMember).where(eq(projectMember.projectId, to.id)),
  ]);
  const permOf = id => (members ? members.includes(id) && 'full' : perms.find(r => r.memberId === id)?.perm);
  const able = welcome(
    ctx,
    to,
    people.filter(m => m.status !== 'removed'),
    permOf,
  );
  return id => (able.has(id) ? id : null);
}

/* Takes tasks away from people who can't open their project once this change is saved, also archived and deleted tasks.
   after({ memberId, role, project, perm }): the same as it will be then, or null for someone who can't open anything.
   Answers how many tasks lost their assignee. */
export async function releaseTasks(ctx, { projectId, memberIds }, after) {
  const columns = { projectId: task.projectId, memberId: member.id, role: member.role, project, perm: projectMember.perm };
  const permRow = and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, member.id));
  const where = assignee =>
    and(eq(task.workspaceId, ctx.membership.id), isNotNull(assignee), projectId && eq(task.projectId, projectId), memberIds && inList(assignee, memberIds));
  const [tasks, subtasks] = [
    await ctx.db
      .select({ taskId: task.id, ...columns })
      .from(task)
      .innerJoin(member, eq(member.id, task.assigneeId))
      .innerJoin(project, eq(project.id, task.projectId))
      .leftJoin(projectMember, permRow)
      .where(where(task.assigneeId)),
    await ctx.db
      .select({ taskId: task.id, id: subtask.id, ...columns })
      .from(subtask)
      .innerJoin(task, eq(task.id, subtask.taskId))
      .innerJoin(member, eq(member.id, subtask.assigneeId))
      .innerJoin(project, eq(project.id, task.projectId))
      .leftJoin(projectMember, permRow)
      .where(where(subtask.assigneeId)),
  ];
  const lost = row => {
    const then = after(row);
    return !then || !effectivePerm(then, then.project, then.perm);
  };
  const [freeTasks, freeSubtasks] = [tasks.filter(lost), subtasks.filter(lost)];
  const ids = (list, key) => list.map(x => x[key]);
  if (freeTasks.length)
    ctx.write(
      ctx.db
        .update(task)
        .set({ assigneeId: null, updatedAt: ctx.now })
        .where(inList(task.id, ids(freeTasks, 'taskId'))),
    );
  if (freeSubtasks.length)
    ctx.write(
      ctx.db
        .update(subtask)
        .set({ assigneeId: null })
        .where(inList(subtask.id, ids(freeSubtasks, 'id'))),
    );
  for (const row of [...freeTasks, ...freeSubtasks]) ctx.changed('task', row.taskId, { projectId: row.projectId });
  return freeTasks.length;
}
