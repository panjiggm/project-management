import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { atLeast } from '../shared/perms.js';
import { inList } from './db/index.js';
import { file, member, project, projectMember, task, team, workspace } from './db/schema.js';
import { ApiError } from './http.js';
import { membershipsOf } from './memberships.js';

export { atLeast };

/* What someone may do in a project, or null when they may not open it. The first rule that fits decides.
   "perm" is their own permission from project_member, if they have one. */
export function effectivePerm({ role, memberId }, project, perm) {
  if (project.leadId === memberId) return 'full';
  if (project.access === 'workspace' && (role === 'owner' || role === 'admin')) return 'full';
  if (perm) return role === 'guest' && atLeast(perm, 'comment') ? 'comment' : perm;
  return project.access === 'workspace' && role === 'member' ? 'comment' : null;
}

/* The same question in a query that also joins their row in project_member: may they open this project at all? */
export const mayOpen = ({ role, memberId }) =>
  or(eq(project.leadId, memberId), isNotNull(projectMember.perm), role === 'guest' ? undefined : eq(project.access, 'workspace'));

/* Puts the person's place in the workspace of this address in c.get('membership'). Needs requireUser first. */
export async function requireMembership(c, next) {
  const [found] = await membershipsOf(c.env, c.get('user').id, eq(workspace.slug, c.req.param('slug')));
  // The same answer as for an address nobody uses, so outsiders can't tell the difference.
  if (!found) throw new ApiError(404, 'NOT_FOUND', "We couldn't find that.");
  c.set('membership', found);
  await next();
}

/* ---------- looking things up for a command ----------
   Something that doesn't exist, was deleted, or belongs to another workspace gives the same answer. */
export const missing = what => new ApiError(404, 'NOT_FOUND', `That ${what} was deleted or you no longer have access to it.`);
export const forbidden = () => new ApiError(403, 'FORBIDDEN', "You don't have permission to do that.");

export const isAdmin = ({ role }) => role === 'owner' || role === 'admin';
export function requireAdmin({ membership }) {
  if (!isAdmin(membership)) throw forbidden();
}
export function requireCanCreate({ membership: { role }, permCreate }) {
  if (role === 'guest' || (role === 'member' && !permCreate)) throw forbidden();
}

/* The active members with these ids. One that can't be found stops the whole command.
   invited: true also finds people who haven't accepted their invitation yet. */
export async function findMembers({ db, membership }, ids, { invited = false } = {}) {
  if (!ids.length) return [];
  const rows = await db
    .select()
    .from(member)
    .where(and(eq(member.workspaceId, membership.id), inList(member.id, ids), inList(member.status, invited ? ['active', 'invited'] : ['active'])));
  if (rows.length < ids.length) throw missing('person');
  return rows;
}

export async function findTeam({ db, membership }, id) {
  const [found] = await db
    .select()
    .from(team)
    .where(and(eq(team.workspaceId, membership.id), eq(team.id, id)));
  if (!found) throw missing('team');
  return found;
}

const withPerm = (membership, rows) => rows.map(row => ({ ...row, may: effectivePerm(membership, row.project, row.perm) })).filter(row => row.may);

/* deleted: true finds only deleted projects, to bring them back. */
export async function findProject({ db, membership }, id, needed, { deleted = false } = {}) {
  const rows = await db
    .select({ project, perm: projectMember.perm })
    .from(project)
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, membership.memberId)))
    .where(and(eq(project.workspaceId, membership.id), eq(project.id, id), deleted ? isNotNull(project.deletedAt) : isNull(project.deletedAt)));
  const [found] = withPerm(membership, rows);
  if (!found) throw missing('project');
  if (!atLeast(found.may, needed)) throw forbidden();
  return found.project;
}

/* The ones of these tasks that this person may open, by id. */
async function openTasks({ db, membership }, ids, deleted) {
  const rows = await db
    .select({ task, project, perm: projectMember.perm })
    .from(task)
    .innerJoin(project, eq(project.id, task.projectId))
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, membership.memberId)))
    .where(
      and(eq(task.workspaceId, membership.id), inList(task.id, ids), isNull(project.deletedAt), deleted ? isNotNull(task.deletedAt) : isNull(task.deletedAt)),
    );
  return new Map(withPerm(membership, rows).map(row => [row.task.id, row]));
}
export const canSeeTasks = async (ctx, ids) => new Set((ids.length ? await openTasks(ctx, ids, false) : new Map()).keys());

/* The tasks in the order of "ids". One that can't be found stops the whole command. */
export async function findTasks(ctx, ids, needed, { deleted = false } = {}) {
  if (!ids.length) return [];
  const found = await openTasks(ctx, ids, deleted);
  return ids.map(id => {
    const row = found.get(id);
    if (!row) throw missing('task');
    if (!atLeast(row.may, needed)) throw forbidden();
    return row.task;
  });
}
export const findTask = async (ctx, id, needed, opt) => (await findTasks(ctx, [id], needed, opt))[0];

/* A complete file, if this person may open its project and its task isn't deleted. */
export async function findFile(ctx, id, needed, { deleted = false } = {}) {
  const { db, membership } = ctx;
  const [found] = await db
    .select()
    .from(file)
    .where(and(eq(file.workspaceId, membership.id), eq(file.id, id), eq(file.status, 'ready'), deleted ? isNotNull(file.deletedAt) : isNull(file.deletedAt)));
  if (!found) throw missing('file');
  try {
    if (found.taskId) await findTask(ctx, found.taskId, needed);
    else await findProject(ctx, found.projectId, needed);
  } catch (err) {
    throw err.status === 404 ? missing('file') : err;
  }
  return found;
}
