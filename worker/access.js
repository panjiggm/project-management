import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { inList } from './db/index.js';
import { member, project, projectMember, task, workspace } from './db/schema.js';
import { ApiError } from './http.js';
import { membershipsOf } from './memberships.js';

const LEVELS = ['view', 'comment', 'edit', 'full'];
const level = perm => LEVELS.indexOf(perm);
export const atLeast = (perm, needed) => level(perm) >= level(needed);

/* What someone may do in a project, or null when they may not open it. The first rule that fits decides.
   "perm" is their own permission from project_member, if they have one. */
export function effectivePerm({ role, memberId }, project, perm) {
  if (project.leadId === memberId) return 'full';
  if (project.access === 'workspace' && (role === 'owner' || role === 'admin')) return 'full';
  if (perm) return role === 'guest' && atLeast(perm, 'comment') ? 'comment' : perm;
  return project.access === 'workspace' && role === 'member' ? 'comment' : null;
}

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
const forbidden = () => new ApiError(403, 'FORBIDDEN', "You don't have permission to do that.");

export function requireCanCreate({ membership: { role }, permCreate }) {
  if (role === 'guest' || (role === 'member' && !permCreate)) throw forbidden();
}

/* The active members with these ids. One that can't be found stops the whole command. */
export async function findMembers({ db, membership }, ids) {
  if (!ids.length) return [];
  const rows = await db
    .select()
    .from(member)
    .where(and(eq(member.workspaceId, membership.id), inList(member.id, ids), eq(member.status, 'active')));
  if (rows.length < ids.length) throw missing('person');
  return rows;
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

/* The tasks in the order of "ids". One that can't be found stops the whole command. */
export async function findTasks({ db, membership }, ids, needed, { deleted = false } = {}) {
  if (!ids.length) return [];
  const rows = await db
    .select({ task, project, perm: projectMember.perm })
    .from(task)
    .innerJoin(project, eq(project.id, task.projectId))
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, membership.memberId)))
    .where(
      and(eq(task.workspaceId, membership.id), inList(task.id, ids), isNull(project.deletedAt), deleted ? isNotNull(task.deletedAt) : isNull(task.deletedAt)),
    );
  const found = new Map(withPerm(membership, rows).map(row => [row.task.id, row]));
  return ids.map(id => {
    const row = found.get(id);
    if (!row) throw missing('task');
    if (!atLeast(row.may, needed)) throw forbidden();
    return row.task;
  });
}
export const findTask = async (ctx, id, needed, opt) => (await findTasks(ctx, [id], needed, opt))[0];
