import { asc, eq } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { member, workspace } from '../db/schema.js';
import {
  activityQuery,
  orderQuery,
  projectQueries,
  shapeActivity,
  shapeOrder,
  shapeProjects,
  shapeTasks,
  shapeViews,
  taskQueries,
  viewQuery,
} from './entities.js';

/* Everything this person may see in the workspace. One batch, so all of it is from the same moment as "seq". */
export async function loadBootstrap(env, membership) {
  const db = getDb(env);
  const { id, name, email, role, title, color, tz, status, lastSeenAt } = member;
  const [[{ seq }], members, order, views, activities, ...rest] = await db.batch([
    db.select({ seq: workspace.seq }).from(workspace).where(eq(workspace.id, membership.id)),
    db
      .select({ id, name, email, role, title, color, tz, status, lastSeenAt })
      .from(member)
      .where(eq(member.workspaceId, membership.id))
      .orderBy(asc(member.createdAt), asc(member.id)),
    orderQuery(db, membership),
    viewQuery(db, membership),
    activityQuery(db, membership),
    ...projectQueries(db, membership),
    ...taskQueries(db, membership),
  ]);
  const projects = shapeProjects(membership, rest.slice(0, 4));
  const visible = new Set(projects.map(p => p.id));
  return {
    workspace: membership,
    members,
    projects,
    tasks: shapeTasks(visible, rest.slice(4)),
    savedViews: shapeViews(visible, views),
    activity: shapeActivity(visible, activities),
    projOrder: shapeOrder(membership, order),
    seq,
  };
}
