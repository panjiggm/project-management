import { eq } from 'drizzle-orm';
import { workspace } from './db/schema.js';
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
