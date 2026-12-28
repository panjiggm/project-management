import { and, eq, inArray, lt, or } from 'drizzle-orm';
import { deleteInRounds } from './cleanup.js';
import { getDb, inList } from './db/index.js';
import { activity, comment, favorite, file, project, subtask, task, workspace } from './db/schema.js';
import { removeObjects } from './files.js';

const DAY = 24 * 60 * 60 * 1000;
const PER_ROUND = 500;

/* Which rows of a workspace go, by table. Something goes together with what it is in. */
function dueIn(db, { id, deletedAt }, week, day) {
  const whole = deletedAt !== null && deletedAt < week;
  const due = (table, ...reasons) => and(eq(table.workspaceId, id), whole ? undefined : or(lt(table.deletedAt, week), ...reasons));
  const projects = due(project);
  const inProjects = table => inArray(table.projectId, db.select({ id: project.id }).from(project).where(projects));
  const tasks = due(task, inProjects(task));
  const inTasks = table => inArray(table.taskId, db.select({ id: task.id }).from(task).where(tasks));
  return {
    whole,
    projects,
    tasks,
    comments: due(comment, inTasks(comment)),
    subtasks: due(subtask, inTasks(subtask)),
    files: due(file, eq(file.status, 'purging'), and(eq(file.status, 'pending'), lt(file.createdAt, day)), inProjects(file), inTasks(file)),
  };
}

async function purgeWorkspace(env, db, row, week, day, removed) {
  const due = dueIn(db, row, week, day);

  /* The contents first. When that fails the row is still there, and the next night tries again. Marking the rows before
     that keeps them from coming back halfway: a restore or a resumed upload hears that the file is gone. */
  async function removeFiles() {
    for (;;) {
      const round = db.select({ id: file.id }).from(file).where(due.files).limit(PER_ROUND);
      const rows = await db.update(file).set({ status: 'purging' }).where(inArray(file.id, round)).returning({ id: file.id, workspaceId: file.workspaceId });
      if (!rows.length) return;
      await removeObjects(env, rows);
      await db.delete(file).where(
        inList(
          file.id,
          rows.map(r => r.id),
        ),
      );
      removed.files += rows.length;
      if (rows.length < PER_ROUND) return;
    }
  }
  /* "along" answers with what to delete together with the rows of a round. One that was restored a moment ago stays. */
  async function remove(name, table, along = () => []) {
    for (;;) {
      const rows = await db.select({ id: table.id }).from(table).where(due[name]).limit(PER_ROUND);
      if (!rows.length) return;
      const ids = rows.map(r => r.id);
      await db.batch([...along(ids), db.delete(table).where(and(inList(table.id, ids), due[name]))]);
      removed[name] += rows.length;
      if (rows.length < PER_ROUND) return;
    }
  }
  /* These point to a task or project without the database knowing it. */
  const pointers = (kind, column) => ids => [
    db.delete(activity).where(and(eq(activity.workspaceId, row.id), inList(column, ids))),
    db.delete(favorite).where(and(eq(favorite.workspaceId, row.id), eq(favorite.kind, kind), inList(favorite.targetId, ids))),
  ];

  await removeFiles();
  await remove('comments', comment);
  await remove('subtasks', subtask);
  await remove('tasks', task, pointers('task', activity.taskId));
  await remove('projects', project, pointers('project', activity.projectId));
  if (!due.whole) return;
  for (const table of ['activity', 'notification', 'change_log']) await deleteInRounds(env, table, 'workspace_id = ?', row.id);
  await db.delete(workspace).where(eq(workspace.id, row.id));
  removed.workspaces++;
}

/* Removes for good what was deleted more than a week ago, and uploads that didn't finish within a day. Answers with how
   many. One workspace that fails doesn't stop the others, but the whole still fails. */
export async function purge(env, now = Date.now()) {
  const db = getDb(env);
  const [week, day] = [now - 7 * DAY, now - DAY];
  const having = (table, where) => inArray(workspace.id, db.select({ id: table.workspaceId }).from(table).where(where));
  const rows = await db
    .select({ id: workspace.id, deletedAt: workspace.deletedAt })
    .from(workspace)
    .where(
      or(
        lt(workspace.deletedAt, week),
        ...[project, task, subtask, comment, file].map(table => having(table, lt(table.deletedAt, week))),
        having(file, and(eq(file.status, 'pending'), lt(file.createdAt, day))),
      ),
    );
  const removed = { files: 0, comments: 0, subtasks: 0, tasks: 0, projects: 0, workspaces: 0 };
  const failures = [];
  for (const row of rows) {
    try {
      await purgeWorkspace(env, db, row, week, day, removed);
    } catch (err) {
      failures.push(err);
    }
  }
  if (failures.length) {
    console.log('Cleanup: removed for good:', removed, 'workspaces that failed:', failures.length);
    throw failures[0];
  }
  return removed;
}
