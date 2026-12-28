import { and, eq, sql } from 'drizzle-orm';
import { copyName } from '../shared/files.js';
import { LIMITS } from '../shared/limits.js';
import { findFile, findProject, findTask, missing } from './access.js';
import { saveChange } from './commands/engine.js';
import { getDb } from './db/index.js';
import { file } from './db/schema.js';
import { ApiError } from './http.js';

/* The only place that touches the bucket. The bucket has no address of its own: everything goes through this Worker. */
const objectKey = (workspaceId, id) => `${workspaceId}/${id}`;

export const readObject = (env, { workspaceId, id }) => env.FILES.get(objectKey(workspaceId, id));

/* The stream fails when there is less or more than was promised, and then R2 keeps nothing. */
async function putObject(env, { workspaceId, id, sizeBytes }, body) {
  const key = objectKey(workspaceId, id);
  if (!body) return env.FILES.put(key, '');
  const { readable, writable } = new FixedLengthStream(sizeBytes);
  await Promise.all([env.FILES.put(key, readable), body.pipeTo(writable)]);
}

/* R2 takes at most 1000 at once. One that doesn't exist is fine. */
export async function removeObjects(env, rows) {
  const keys = rows.map(f => objectKey(f.workspaceId, f.id));
  for (let i = 0; i < keys.length; i += 1000) await env.FILES.delete(keys.slice(i, i + 1000));
}

/* The project a file goes to. For a task that is where the task is now: it may have moved after the file was chosen. */
const placeOf = async (ctx, { projectId, taskId }) =>
  taskId ? (await findTask(ctx, taskId, 'edit')).projectId : (await findProject(ctx, projectId, 'edit')).id;

/* Writes down what is coming. Everything in the bucket counts, also what is deleted or never finished. One statement, so
   two files at once can't both take the last space. Sending an unfinished file again continues its own row. */
async function reserve(db, row) {
  const [mine] = await db.select().from(file).where(eq(file.id, row.id));
  if (mine && (mine.workspaceId !== row.workspaceId || mine.uploadedBy !== row.uploadedBy))
    throw new ApiError(409, 'ID_TAKEN', 'This was already saved. Reload the page to see it.');
  if (mine?.status === 'ready') return false;
  if (mine?.status === 'purging') throw missing('file');
  const { meta } = await db.run(sql`
    insert into file (id, workspace_id, project_id, task_id, name, size_bytes, uploaded_by)
    select ${row.id}, ${row.workspaceId}, ${row.projectId}, ${row.taskId}, ${row.name}, ${row.sizeBytes}, ${row.uploadedBy}
    where ${row.sizeBytes} + (select coalesce(sum(size_bytes), 0) from file where workspace_id = ${row.workspaceId} and id <> ${row.id})
      <= ${LIMITS.workspaceFiles}
    on conflict (id) do update set
      project_id = excluded.project_id, task_id = excluded.task_id, name = excluded.name, size_bytes = excluded.size_bytes,
      created_at = ${Date.now()}
    where status = 'pending' and uploaded_by = excluded.uploaded_by`);
  if (!meta.changes)
    throw new ApiError(400, 'FULL', 'This workspace is out of space for files. Deleted files free up space after 7 days, unfinished uploads after a day.');
  return true;
}

/* An unfinished file that will never be finished. The row can be gone already, after another attempt with the same id. */
async function discard(env, db, row) {
  const [now] = await db.select().from(file).where(eq(file.id, row.id));
  if (now?.status === 'ready') return;
  await removeObjects(env, [row]);
  await db.delete(file).where(and(eq(file.id, row.id), eq(file.status, 'pending')));
}

/* The person who was sending it doesn't want to finish it. One that arrived after all stays. */
export async function cancelFile(env, { id: workspaceId, memberId }, id) {
  const db = getDb(env);
  const mine = and(eq(file.id, id), eq(file.workspaceId, workspaceId), eq(file.uploadedBy, memberId), eq(file.status, 'pending'));
  const [row] = await db.select().from(file).where(mine);
  if (row) await discard(env, db, row);
}

/* Saves a file and answers with the number of the change. "body" is a stream of exactly "size" bytes, and is never held in
   memory. The same id again gives the same answer. Access is checked before, and once more when everything has arrived. */
export async function storeFile(env, membership, { id, project: projectId, task: taskId = null, name, size }, body) {
  if (size > LIMITS.file) throw new ApiError(413, 'TOO_LARGE', 'Files can be up to 50 MB.');
  const { id: workspaceId, memberId } = membership;
  const db = getDb(env);
  const row = { id, workspaceId, projectId, taskId, name, sizeBytes: size, uploadedBy: memberId };
  row.projectId = await placeOf({ db, membership }, row);
  if (await reserve(db, row)) await putObject(env, row, body);
  try {
    const { seq } = await saveChange(env, { workspaceId, memberId, commandId: id }, async ctx => {
      // Read again: the task may have moved to another project in the meantime.
      const [now] = await ctx.db.select().from(file).where(eq(file.id, id));
      if (!now || now.status === 'purging') throw missing('file');
      if (now.status === 'ready') return;
      const place = await placeOf(ctx, now);
      ctx.write(ctx.db.update(file).set({ status: 'ready', projectId: place, createdAt: ctx.now }).where(eq(file.id, id)));
      ctx.changed('file', id, { projectId: place });
      ctx.log('uploaded', { taskId: now.taskId, projectId: place, extra: now.name });
    });
    return { seq };
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) await discard(env, db, row);
    throw err;
  }
}

/* R2 can't copy, so the contents are read and stored again. */
export async function copyFile(env, membership, id, newId) {
  const from = await findFile({ db: getDb(env), membership }, id, 'edit');
  const object = await readObject(env, from);
  if (!object) throw missing('file');
  const about = { id: newId, project: from.projectId, task: from.taskId, name: copyName(from.name), size: object.size };
  return storeFile(env, membership, about, object.body);
}
