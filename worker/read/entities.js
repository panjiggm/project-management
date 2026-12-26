import { and, asc, desc, eq, getTableColumns, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { effectivePerm } from '../access.js';
import { getDb } from '../db/index.js';
import {
  activity,
  favorite,
  milestone,
  project,
  projectMember,
  projectOrder,
  savedView,
  subtask,
  task,
  taskDep,
  taskKeyAlias,
  taskLabel,
} from '../db/schema.js';

/* D1 allows 100 values per query, so a list of ids travels as one JSON value. */
export const inList = (column, list) => sql`${column} in (select value from json_each(${JSON.stringify(list)}))`;
export const ACTIVITY_LIMIT = 200;
const asInserted = asc(sql`rowid`);

/* The queries below read either a whole workspace, or only the given ids. */
const scope = (table, column, workspaceId, list) => and(eq(table.workspaceId, workspaceId), list && inList(column, list));

export const projectQueries = (db, { id: ws, memberId }, list) => [
  db
    .select()
    .from(project)
    .where(and(scope(project, project.id, ws, list), isNull(project.deletedAt)))
    .orderBy(asc(project.createdAt), asc(project.id)),
  db
    .select()
    .from(projectMember)
    .where(scope(projectMember, projectMember.projectId, ws, list))
    .orderBy(asInserted),
  db
    .select()
    .from(milestone)
    .where(scope(milestone, milestone.projectId, ws, list))
    .orderBy(asc(milestone.date), asc(milestone.name)),
  db
    .select({ id: favorite.targetId })
    .from(favorite)
    .where(and(eq(favorite.memberId, memberId), eq(favorite.kind, 'project'))),
];

const blocker = alias(task, 'blocker');
export const taskQueries = (db, { id: ws, memberId }, list) => [
  db
    .select()
    .from(task)
    .where(and(scope(task, task.id, ws, list), isNull(task.deletedAt)))
    .orderBy(asc(task.createdAt), asc(task.id)),
  db
    .select()
    .from(taskLabel)
    .where(scope(taskLabel, taskLabel.taskId, ws, list))
    .orderBy(asInserted),
  db
    .select(getTableColumns(taskDep))
    .from(taskDep)
    .innerJoin(blocker, eq(blocker.id, taskDep.dependsOnId))
    .innerJoin(project, eq(project.id, blocker.projectId))
    .where(and(scope(taskDep, taskDep.taskId, ws, list), isNull(blocker.deletedAt), isNull(project.deletedAt)))
    .orderBy(asc(sql`${taskDep}.rowid`)),
  db
    .select()
    .from(subtask)
    .where(and(scope(subtask, subtask.taskId, ws, list), isNull(subtask.deletedAt)))
    .orderBy(asc(subtask.position), asc(subtask.id)),
  db
    .select()
    .from(taskKeyAlias)
    .where(scope(taskKeyAlias, taskKeyAlias.taskId, ws, list))
    .orderBy(asInserted),
  db
    .select({ id: favorite.targetId })
    .from(favorite)
    .where(and(eq(favorite.memberId, memberId), eq(favorite.kind, 'task'))),
];

export const viewQuery = (db, { id: ws }, list) =>
  db
    .select()
    .from(savedView)
    .where(scope(savedView, savedView.id, ws, list))
    .orderBy(asc(savedView.createdAt), asInserted);

export const activityQuery = (db, { id: ws }, list) =>
  db
    .select(getTableColumns(activity))
    .from(activity)
    .leftJoin(project, eq(project.id, activity.projectId))
    .where(and(scope(activity, activity.id, ws, list), isNull(project.deletedAt)))
    .orderBy(desc(activity.createdAt), desc(sql`${activity}.rowid`))
    .limit(list ? -1 : ACTIVITY_LIMIT);

export const orderQuery = (db, { id: ws, memberId }) =>
  db
    .select({ id: project.id, access: project.access, leadId: project.leadId, perm: projectMember.perm, position: projectOrder.position })
    .from(project)
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, memberId)))
    .leftJoin(projectOrder, and(eq(projectOrder.projectId, project.id), eq(projectOrder.memberId, memberId)))
    .where(and(eq(project.workspaceId, ws), isNull(project.deletedAt)))
    // SQLite puts empty values first, so a project without a place comes before the sorted ones.
    .orderBy(asc(projectOrder.position), desc(project.createdAt), asc(project.id));

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[key])) groups.set(row[key], []);
    groups.get(row[key]).push(row);
  }
  return id => groups.get(id) ?? [];
}

/* Only the projects this person may open. */
export function shapeProjects(membership, [rows, members, milestones, favorites]) {
  const membersOf = groupBy(members, 'projectId');
  const milestonesOf = groupBy(milestones, 'projectId');
  const favs = new Set(favorites.map(f => f.id));
  return rows.flatMap(p => {
    const people = membersOf(p.id);
    const perm = effectivePerm(membership, p, people.find(m => m.memberId === membership.memberId)?.perm);
    if (!perm) return [];
    return {
      id: p.id,
      key: p.key,
      name: p.name,
      icon: p.icon,
      color: p.color,
      status: p.status,
      team: p.teamId ?? '',
      lead: p.leadId,
      start: p.start,
      due: p.due,
      fav: favs.has(p.id),
      members: people.map(m => m.memberId),
      desc: p.description,
      milestones: milestonesOf(p.id).map(({ id, name, date }) => ({ id, name, date })),
      archived: p.archivedAt != null,
      archivedAt: p.archivedAt,
      access: p.access,
      perm,
      updatedAt: p.updatedAt,
    };
  });
}

export function shapeTasks(visible, [rows, labels, deps, subtasks, aliases, favorites]) {
  const labelsOf = groupBy(labels, 'taskId');
  const depsOf = groupBy(deps, 'taskId');
  const subtasksOf = groupBy(subtasks, 'taskId');
  const aliasesOf = groupBy(aliases, 'taskId');
  const favs = new Set(favorites.map(f => f.id));
  return rows
    .filter(t => visible.has(t.projectId))
    .map(t => ({
      id: t.id,
      key: t.key,
      oldKeys: aliasesOf(t.id).map(a => a.key),
      project: t.projectId,
      title: t.title,
      status: t.status,
      prevStatus: t.prevStatus,
      assignee: t.assigneeId,
      priority: t.priority,
      due: t.due,
      start: t.start,
      labels: labelsOf(t.id).map(l => l.label),
      subtasks: subtasksOf(t.id).map(s => ({ id: s.id, title: s.title, done: s.done, note: s.note, assignee: s.assigneeId, due: s.due })),
      attachments: [],
      deps: depsOf(t.id).map(d => d.dependsOnId),
      desc: t.description,
      estimate: t.estimate,
      created: t.createdAt,
      updated: t.updatedAt,
      completedAt: t.completedAt,
      order: t.position,
      fav: favs.has(t.id),
      recur: t.recur,
      archived: t.archivedAt != null,
      archivedAt: t.archivedAt,
    }));
}

export const shapeViews = (visible, rows) =>
  rows.filter(v => visible.has(v.projectId)).map(({ id, projectId, name, type, filters }) => ({ id, project: projectId, name, type, filters }));

export const shapeActivity = (visible, rows) =>
  rows
    .filter(a => !a.projectId || visible.has(a.projectId))
    .map(a => ({ id: a.id, by: a.actorId, verb: a.verb, task: a.taskId, project: a.projectId, at: a.createdAt, extra: a.extra }));

export const shapeOrder = (membership, rows) => rows.filter(p => effectivePerm(membership, p, p.perm)).map(p => p.id);

/* The current state of the things a command touched, for this person. What they can't see is reported as deleted.
   refs: [{ entity, id, op }], from change_log. */
export async function readEntities(env, membership, refs) {
  if (refs.some(r => r.op === 'resync')) return [{ op: 'resync' }];
  if (!refs.length) return [];
  const db = getDb(env);
  const idsOf = entity => [...new Set(refs.filter(r => r.entity === entity).map(r => r.id))];
  const wanted = { project: idsOf('project'), task: idsOf('task'), view: idsOf('view'), activity: idsOf('activity') };
  // Access is decided by project, so read the projects of everything else too.
  const needed = db
    .select({ id: project.id })
    .from(project)
    .where(
      and(
        eq(project.workspaceId, membership.id),
        or(
          inList(project.id, wanted.project),
          sql`${project.id} in (select project_id from task where ${inList(sql`id`, wanted.task)})`,
          sql`${project.id} in (select project_id from saved_view where ${inList(sql`id`, wanted.view)})`,
          sql`${project.id} in (select project_id from activity where ${inList(sql`id`, wanted.activity)})`,
        ),
      ),
    );
  const projectIds = (await needed).map(p => p.id);
  const results = await db.batch([
    ...projectQueries(db, membership, projectIds),
    ...taskQueries(db, membership, wanted.task),
    viewQuery(db, membership, wanted.view),
    activityQuery(db, membership, wanted.activity),
    orderQuery(db, membership),
  ]);
  const projects = shapeProjects(membership, results.slice(0, 4));
  const visible = new Set(projects.map(p => p.id));
  const found = {
    project: projects,
    task: shapeTasks(visible, results.slice(4, 10)),
    view: shapeViews(visible, results[10]),
    activity: shapeActivity(visible, results[11]),
  };
  const byId = Object.fromEntries(Object.entries(found).map(([entity, list]) => [entity, new Map(list.map(x => [x.id, x]))]));
  const seen = new Set();
  return refs.flatMap(({ entity, id }) => {
    if (seen.has(entity + id)) return [];
    seen.add(entity + id);
    if (entity === 'order') return { entity, id, op: 'put', data: shapeOrder(membership, results[12]) };
    const data = byId[entity].get(id);
    return data ? { entity, id, op: 'put', data } : { entity, id, op: 'delete' };
  });
}
