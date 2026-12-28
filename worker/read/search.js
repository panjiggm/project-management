import { and, count, desc, eq, getTableColumns, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { STATUSES } from '../../shared/vocab.js';
import { mayOpen } from '../access.js';
import { getDb, inList } from '../db/index.js';
import { project, projectMember, task, taskLabel } from '../db/schema.js';
import { ApiError } from '../http.js';
import { shapeTasks, taskQueries } from './entities.js';

/* The tasks this person may open. The rights are a part of the query, so that numbers and pages give nothing away either. */
const openTasks = (db, membership, columns, ...where) =>
  db
    .select(columns)
    .from(task)
    .innerJoin(project, eq(project.id, task.projectId))
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, membership.memberId)))
    .where(and(eq(task.workspaceId, membership.id), isNull(task.deletedAt), isNull(project.deletedAt), mayOpen(membership), ...where));

/* Not "like": D1 allows only short patterns there, and % has to mean %. lower() only knows the letters A to Z. */
const contains = (column, text) => sql`instr(lower(${column}), lower(${text})) > 0`;

/* Where a page ended: the last task on it. It only says where to continue, so it opens nothing for someone else. */
const toCursor = ({ createdAt, id }) => btoa(JSON.stringify([createdAt, id]));
function fromCursor(cursor) {
  let place;
  try {
    place = JSON.parse(atob(cursor));
  } catch {
    /* refused below */
  }
  if (!Array.isArray(place) || !Number.isSafeInteger(place[0]) || typeof place[1] !== 'string')
    throw new ApiError(400, 'INVALID', 'That cursor is not valid. Search again without it.');
  return place;
}

/* A description can be long, and a list doesn't show it. The copy keeps the table itself as it is. */
const columns = { ...getTableColumns(task) };
delete columns.description;

/* The tasks that fit every filter that is given, the newest first: { total, rows, next }. "total" counts all pages.
   The rows are like those of shapeTasks, but without what only one task on its own needs: the description, subtasks and blockers.
   only: ids, for just these tasks. assigneeId: null finds tasks of nobody. An empty list of statuses, priorities or labels is no filter. */
export async function searchTasks(env, membership, { only, text, projectId, status, priority, label, assigneeId, dueFrom, dueTo, archived, cursor, limit }) {
  const db = getDb(env);
  const oneOf = (column, list) => (list?.length ? inList(column, list) : undefined);
  // With the workspace, or this would read the labels of everyone.
  const withLabel = and(eq(taskLabel.workspaceId, membership.id), inList(taskLabel.label, label ?? []));
  const labelled = label?.length ? db.select({ id: taskLabel.taskId }).from(taskLabel).where(withLabel) : undefined;
  const filters = [
    only && inList(task.id, only),
    text ? or(contains(task.title, text), contains(task.key, text)) : undefined,
    projectId ? eq(task.projectId, projectId) : undefined,
    oneOf(task.status, status),
    oneOf(task.priority, priority),
    labelled && sql`${task.id} in ${labelled}`,
    assigneeId === null ? isNull(task.assigneeId) : assigneeId && eq(task.assigneeId, assigneeId),
    dueFrom ? gte(task.due, dueFrom) : undefined,
    dueTo ? lte(task.due, dueTo) : undefined,
    ...(archived ? [] : [isNull(task.archivedAt), isNull(project.archivedAt)]),
  ];
  const after = cursor == null ? undefined : fromCursor(cursor);
  const [[{ total }], found] = await db.batch([
    openTasks(db, membership, { total: count() }, ...filters),
    openTasks(db, membership, columns, ...filters, after && sql`(${task.createdAt}, ${task.id}) < (${after[0]}, ${after[1]})`)
      .orderBy(desc(task.createdAt), desc(task.id))
      .limit(limit + 1),
  ]);
  const page = found.slice(0, limit);
  const ids = page.map(t => t.id);
  const [, labelQuery] = taskQueries(db, membership, ids);
  const visible = new Set(page.map(t => t.projectId));
  const rows = shapeTasks(membership, [], visible, [page, await labelQuery, [], [], [], []]);
  return { total, rows, next: found.length > limit ? toCursor(page.at(-1)) : null };
}

/* How many tasks of a project have each status, without the archived ones. */
export async function countByStatus(env, membership, projectId) {
  const rows = await openTasks(getDb(env), membership, { status: task.status, total: count() }, eq(task.projectId, projectId), isNull(task.archivedAt)).groupBy(
    task.status,
  );
  const totals = Object.fromEntries(rows.map(r => [r.status, r.total]));
  return Object.fromEntries(STATUSES.map(s => [s.id, totals[s.id] ?? 0]));
}
