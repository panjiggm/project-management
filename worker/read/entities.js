import { and, asc, desc, eq, getTableColumns, isNull, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import { effectivePerm, mayOpen } from '../access.js';
import { getDb, inList } from '../db/index.js';
import {
  activity,
  comment,
  favorite,
  file,
  milestone,
  notification,
  project,
  projectMember,
  projectOrder,
  reaction,
  savedView,
  subtask,
  task,
  taskDep,
  taskKeyAlias,
  taskLabel,
} from '../db/schema.js';
import { peopleQuery, shapePeople, shapeTeams, shapeWorkspace, teamQuery, workspaceQuery } from './people.js';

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

/* Only what this person may see, so that others can't fill the list with things that are left out later. */
export const activityQuery = (db, membership, list) =>
  db
    .select(getTableColumns(activity))
    .from(activity)
    .leftJoin(project, eq(project.id, activity.projectId))
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, membership.memberId)))
    .where(
      and(
        scope(activity, activity.id, membership.id, list),
        isNull(project.deletedAt),
        or(membership.role === 'guest' ? undefined : isNull(activity.projectId), mayOpen(membership)),
      ),
    )
    .orderBy(desc(activity.createdAt), desc(sql`${activity}.rowid`))
    .limit(list ? -1 : ACTIVITY_LIMIT);

export const orderQuery = (db, { id: ws, memberId }) =>
  db
    .select({ id: project.id, key: project.key, access: project.access, leadId: project.leadId, perm: projectMember.perm, position: projectOrder.position })
    .from(project)
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, memberId)))
    .leftJoin(projectOrder, and(eq(projectOrder.projectId, project.id), eq(projectOrder.memberId, memberId)))
    .where(and(eq(project.workspaceId, ws), isNull(project.deletedAt)))
    // SQLite puts empty values first, so a project without a place comes before the sorted ones.
    .orderBy(asc(projectOrder.position), desc(project.createdAt), asc(project.id));

/* Every project this person may open or could open until it was deleted. */
const knownQuery = (db, membership) =>
  db
    .select({ id: project.id })
    .from(project)
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, membership.memberId)))
    .where(and(eq(project.workspaceId, membership.id), mayOpen(membership)));

function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row[key])) groups.set(row[key], []);
    groups.get(row[key]).push(row);
  }
  return id => groups.get(id) ?? [];
}

/* The projects this person may open. Of a private one, everyone but a guest gets to know that it exists and who to ask. */
export function shapeProjects(membership, [rows, members, milestones, favorites]) {
  const membersOf = groupBy(members, 'projectId');
  const milestonesOf = groupBy(milestones, 'projectId');
  const favs = new Set(favorites.map(f => f.id));
  return rows.flatMap(p => {
    const people = membersOf(p.id);
    const perm = effectivePerm(membership, p, people.find(m => m.memberId === membership.memberId)?.perm);
    if (!perm) {
      if (membership.role === 'guest' || p.archivedAt != null) return [];
      return { id: p.id, key: p.key, name: p.name, icon: p.icon, color: p.color, lead: p.leadId, locked: true };
    }
    return {
      id: p.id,
      key: p.key,
      name: p.name,
      icon: p.icon,
      color: p.color,
      status: p.status,
      team: membership.role === 'guest' ? '' : (p.teamId ?? ''),
      lead: p.leadId,
      start: p.start,
      due: p.due,
      fav: favs.has(p.id),
      members: people.map(m => m.memberId),
      perms: Object.fromEntries(people.map(m => [m.memberId, m.perm])),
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

/* An old number starts with the key of the project it is from. A guest may not know that project. */
const mayKnow = ({ role }, order, visible) => {
  if (role !== 'guest') return () => true;
  const keys = new Set(order.filter(p => visible.has(p.id)).map(p => p.key));
  return number => keys.has(number.slice(0, number.lastIndexOf('-')));
};
export function shapeTasks(membership, order, visible, [rows, labels, deps, subtasks, aliases, favorites]) {
  const labelsOf = groupBy(labels, 'taskId');
  const depsOf = groupBy(deps, 'taskId');
  const subtasksOf = groupBy(subtasks, 'taskId');
  const aliasesOf = groupBy(aliases, 'taskId');
  const favs = new Set(favorites.map(f => f.id));
  const known = mayKnow(membership, order, visible);
  return rows
    .filter(t => visible.has(t.projectId))
    .map(t => ({
      id: t.id,
      key: t.key,
      oldKeys: aliasesOf(t.id)
        .map(a => a.key)
        .filter(known),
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

export const shapeActivity = ({ role }, visible, rows) =>
  rows
    .filter(a => (a.projectId ? visible.has(a.projectId) : role !== 'guest'))
    .map(a => ({ id: a.id, by: a.actorId, verb: a.verb, task: a.taskId, project: a.projectId, at: a.createdAt, extra: a.extra }));

export const shapeOrder = (membership, rows) => rows.filter(p => effectivePerm(membership, p, p.perm)).map(p => p.id);

export const commentQueries = (db, { id: ws }, list) => [
  db
    .select({ ...getTableColumns(comment), projectId: task.projectId })
    .from(comment)
    .innerJoin(task, eq(task.id, comment.taskId))
    .where(and(scope(comment, comment.id, ws, list), isNull(comment.deletedAt), isNull(task.deletedAt)))
    .orderBy(asc(comment.createdAt), asc(sql`${comment}.rowid`)),
  db
    .select()
    .from(reaction)
    .where(scope(reaction, reaction.commentId, ws, list))
    .orderBy(asInserted),
];
export function shapeComments(visible, [rows, reactions]) {
  const reactionsOf = groupBy(reactions, 'commentId');
  return rows
    .filter(c => visible.has(c.projectId))
    .map(c => {
      const re = {};
      for (const { emoji, memberId } of reactionsOf(c.id)) (re[emoji] ??= []).push(memberId);
      return { id: c.id, task: c.taskId, by: c.authorId, at: c.createdAt, text: c.body, mentions: c.mentions, re };
    });
}

export const fileQuery = (db, { id: ws }, list) =>
  db
    .select(getTableColumns(file))
    .from(file)
    .leftJoin(task, eq(task.id, file.taskId))
    .where(and(scope(file, file.id, ws, list), eq(file.status, 'ready'), isNull(file.deletedAt), isNull(task.deletedAt)))
    .orderBy(asc(file.createdAt), asc(sql`${file}.rowid`));
export const shapeFiles = (visible, rows) =>
  rows
    .filter(f => visible.has(f.projectId))
    .map(f => ({ id: f.id, project: f.projectId, task: f.taskId, name: f.name, size: f.sizeBytes, by: f.uploadedBy, at: f.createdAt }));

/* The newest notifications of this person. A few more than are sent, because some may be about things they can't open now. */
export const INBOX_LIMIT = 100;
const about = alias(project, 'about');
export const inboxQuery = (db, { id: ws, memberId }) =>
  db
    .select({
      ...getTableColumns(notification),
      // In a batch, D1 loses one of two columns with the same name.
      projectId: sql`${about.id}`.as('about_id'),
      leadId: sql`${about.leadId}`.as('about_lead'),
    })
    .from(notification)
    .leftJoin(task, eq(task.id, notification.taskId))
    .leftJoin(comment, eq(comment.id, notification.commentId))
    .leftJoin(about, eq(about.id, sql`coalesce(${task.projectId}, ${notification.projectId})`))
    .where(and(eq(notification.workspaceId, ws), eq(notification.memberId, memberId), isNull(task.deletedAt), isNull(comment.deletedAt)))
    .orderBy(desc(notification.createdAt), desc(sql`${notification}.rowid`))
    .limit(INBOX_LIMIT * 5);
/* Only the lead can answer a request for access, so it goes away with the lead. */
export const shapeInbox = ({ memberId }, visible, rows) =>
  rows
    .filter(n => (n.projectId ? visible.has(n.projectId) : n.type !== 'access') && (n.type !== 'access' || n.leadId === memberId))
    .slice(0, INBOX_LIMIT)
    .map(n => ({
      id: n.id,
      type: n.type,
      by: n.actorId,
      task: n.taskId,
      project: n.projectId,
      text: n.text,
      snippet: n.snippet,
      at: n.createdAt,
      read: n.readAt != null,
    }));

/* The current state of the things a command touched, for this person. What they can't see is reported as deleted,
   but a guest hears nothing at all about a project they are not in.
   refs: [{ entity, id, op, projectId }], from change_log. */
export async function readEntities(env, membership, refs) {
  if (refs.some(r => r.op === 'resync')) return [{ op: 'resync' }];
  if (!refs.length) return [];
  const db = getDb(env);
  const idsOf = entity => [...new Set(refs.filter(r => r.entity === entity).map(r => r.id))];
  const [order, known, views, activities, inbox, people, teams, space, files, ...rest] = await db.batch([
    orderQuery(db, membership),
    knownQuery(db, membership),
    viewQuery(db, membership, idsOf('view')),
    activityQuery(db, membership, idsOf('activity')),
    inboxQuery(db, membership),
    peopleQuery(db, membership),
    teamQuery(db, membership),
    workspaceQuery(db, membership),
    fileQuery(db, membership, idsOf('file')),
    ...projectQueries(db, membership, idsOf('project')),
    ...taskQueries(db, membership, idsOf('task')),
    ...commentQueries(db, membership, idsOf('comment')),
  ]);
  const projOrder = shapeOrder(membership, order);
  const visible = new Set(projOrder);
  const found = {
    project: shapeProjects(membership, rest.slice(0, 4)),
    task: shapeTasks(membership, order, visible, rest.slice(4, 10)),
    comment: shapeComments(visible, rest.slice(10)),
    file: shapeFiles(visible, files),
    view: shapeViews(visible, views),
    activity: shapeActivity(membership, visible, activities),
  };
  const byId = Object.fromEntries(Object.entries(found).map(([entity, list]) => [entity, new Map(list.map(x => [x.id, x]))]));
  // There is one of each of these, so they are sent whole.
  const whole = {
    order: () => projOrder,
    inbox: () => shapeInbox(membership, visible, inbox),
    people: () => shapePeople(membership, people),
    teams: () => shapeTeams(membership, teams),
    workspace: () => shapeWorkspace(membership, space),
  };
  // Any change can show a guest someone new, or hide someone.
  const guest = membership.role === 'guest';
  const all = guest ? [...refs, { entity: 'people', id: membership.id }] : refs;
  const knownIds = new Set(known.map(p => p.id));
  const had = new Set(refs.filter(r => knownIds.has(r.projectId)).map(r => r.entity + r.id));
  const seen = new Set();
  return all.flatMap(({ entity, id }) => {
    if (seen.has(entity + id)) return [];
    seen.add(entity + id);
    const data = whole[entity] ? whole[entity]() : byId[entity].get(id);
    if (data) return { entity, id, op: 'put', data };
    return guest && !had.has(entity + id) ? [] : { entity, id, op: 'delete' };
  });
}
