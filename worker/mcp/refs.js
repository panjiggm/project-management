import { and, eq, isNull } from 'drizzle-orm';
import { missing } from '../access.js';
import { getDb, inList } from '../db/index.js';
import { task, taskKeyAlias, workspace } from '../db/schema.js';
import { ApiError } from '../http.js';
import { membershipsOf } from '../memberships.js';
import { mayKnow, orderQuery, shapeOrder } from '../read/entities.js';

/* ---------- from what a person calls something to its id ----------
   Something closed to this person gives the same answer as something that doesn't exist. */

export async function workspaceOf(env, userId, slug) {
  const [found] = await membershipsOf(env, userId, eq(workspace.slug, slug.trim().toLowerCase()));
  if (!found) throw missing('workspace');
  return found;
}

/* Every key is stored in capitals. */
const asKey = text => text.trim().toUpperCase();

export async function projectIdOf(env, membership, key) {
  const projects = await orderQuery(getDb(env), membership);
  const open = new Set(shapeOrder(membership, projects));
  const found = projects.find(p => p.key === asKey(key) && open.has(p.id));
  if (!found) throw missing('project');
  return found.id;
}

/* In the same order as "keys". One that can't be found is named the way it was asked for, because there can be many.
   A task keeps answering to the numbers it had in other projects. */
export async function taskIdsOf(env, membership, keys) {
  const db = getDb(env);
  const wanted = keys.map(asKey);
  const [order, current, old] = await db.batch([
    orderQuery(db, membership),
    db
      .select({ id: task.id, key: task.key, project: task.projectId })
      .from(task)
      .where(and(eq(task.workspaceId, membership.id), inList(task.key, wanted), isNull(task.deletedAt))),
    db
      .select({ id: task.id, key: taskKeyAlias.key, project: task.projectId })
      .from(taskKeyAlias)
      .innerJoin(task, eq(task.id, taskKeyAlias.taskId))
      .where(and(eq(taskKeyAlias.workspaceId, membership.id), inList(taskKeyAlias.key, wanted), isNull(task.deletedAt))),
  ]);
  const open = new Set(shapeOrder(membership, order));
  const known = mayKnow(membership, order, open);
  // The current numbers come last, because they win.
  const found = new Map([...old.filter(t => known(t.key)), ...current].filter(t => open.has(t.project)).map(t => [t.key, t.id]));
  return wanted.map((key, i) => {
    if (!found.has(key)) throw new ApiError(404, 'NOT_FOUND', `Task ${keys[i]} was deleted or you no longer have access to it.`);
    return found.get(key);
  });
}

/* "me" is the person who connected. Anything else is already an id, and null is nobody. */
export const personOf = (membership, value) => (value?.trim().toLowerCase() === 'me' ? membership.memberId : value);
