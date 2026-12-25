import { and, asc, eq, isNull } from 'drizzle-orm';
import { getDb } from './db/index.js';
import { member, workspace } from './db/schema.js';

/* The workspaces a person is active in. Every check of who may open a workspace goes through here. */
export const membershipsOf = (env, userId, ...where) =>
  getDb(env)
    .select({ id: workspace.id, name: workspace.name, slug: workspace.slug, color: workspace.color, memberId: member.id, role: member.role })
    .from(member)
    .innerJoin(workspace, eq(workspace.id, member.workspaceId))
    .where(and(eq(member.userId, userId), eq(member.status, 'active'), isNull(workspace.deletedAt), ...where))
    .orderBy(asc(workspace.createdAt), asc(workspace.id));
