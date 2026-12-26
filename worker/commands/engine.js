import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, insertMany } from '../db/index.js';
import { activity, changeLog, workspace } from '../db/schema.js';
import { ApiError } from '../http.js';
import { readEntities } from '../read/entities.js';
import { id as uuid } from './fields.js';
import { COMMANDS } from './index.js';

export const Command = z.strictObject({ id: uuid, type: z.string(), payload: z.unknown() });

const ATTEMPTS = 10;
/* A random wait, so commands that collided don't collide again at the next attempt. */
const pause = attempt => new Promise(resolve => setTimeout(resolve, Math.random() * Math.min(20 * 2 ** attempt, 500)));

const uniqueError = err => /UNIQUE constraint failed: ([\w.]+)/.exec(`${err.message} ${err.cause?.message}`)?.[1];

/* What one command does. It reads through ctx.db, and collects its statements instead of running them. */
function makeContext(env, db, membership, { seq, permCreate }) {
  const statements = [];
  const activities = [];
  const touched = new Map();
  const replies = {};
  const now = Date.now();
  const ctx = {
    env,
    db,
    membership,
    now,
    seq,
    permCreate,
    write: (...list) => void statements.push(...list),
    /* Something this person's browser, and later everyone else's, has to load again. */
    changed(entity, id, { projectId = null, op = 'put', onlyMe = false } = {}) {
      touched.set(entity + id, { entity, entityId: id, op, projectId, onlyMemberId: onlyMe ? membership.memberId : null });
    },
    /* Something only the browser that sent the command has to know. Sending it again doesn't repeat this. */
    reply: values => void Object.assign(replies, values),
    log(verb, { taskId = null, projectId = null, extra = '' }) {
      const id = crypto.randomUUID();
      activities.push({ id, workspaceId: membership.id, actorId: membership.memberId, verb, taskId, projectId, extra, createdAt: now });
      ctx.changed('activity', id, { projectId });
    },
  };
  return { ctx, statements, activities, touched, replies };
}

/* Runs a command as one transaction and answers with the final version of everything it touched.
   Reading comes before writing, so two commands could work from the same old data. The primary key of change_log
   prevents that: the slower one can't write its number, nothing of it is saved, and it starts again. */
export async function runCommand(env, membership, { id: commandId, type, payload }) {
  const command = Object.hasOwn(COMMANDS, type) ? COMMANDS[type] : null;
  if (!command) throw new ApiError(400, 'UNKNOWN_COMMAND', 'This page is out of date. Reload it and try again.');
  const input = command.payload.safeParse(payload);
  if (!input.success) throw new ApiError(400, 'INVALID', input.error.issues[0].message);

  const db = getDb(env);
  const answer = async (seq, rows) => ({
    seq,
    changes: await readEntities(
      env,
      membership,
      rows.map(r => ({ entity: r.entity, id: r.entityId, op: r.op })),
    ),
  });

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const [earlier, [current]] = await db.batch([
      db
        .select()
        .from(changeLog)
        .where(and(eq(changeLog.workspaceId, membership.id), eq(changeLog.commandId, commandId)))
        .orderBy(asc(changeLog.ordinal)),
      db.select({ seq: workspace.seq, permCreate: workspace.permCreate }).from(workspace).where(eq(workspace.id, membership.id)),
    ]);
    if (earlier.length) return answer(earlier[0].seq, earlier);

    const { ctx, statements, activities, touched, replies } = makeContext(env, db, membership, current);
    await command.run(ctx, input.data);
    if (!touched.size) return { seq: current.seq, changes: [] };

    const seq = current.seq + 1;
    const rows = [...touched.values()].map((change, ordinal) => ({
      ...change,
      workspaceId: membership.id,
      seq,
      ordinal,
      commandId,
      actorId: membership.memberId,
      createdAt: ctx.now,
    }));
    try {
      await db.batch([
        // First, so that losing a race always shows up here and not as some other error.
        ...insertMany(db, changeLog, rows),
        ...statements,
        ...insertMany(db, activity, activities),
        db.update(workspace).set({ seq }).where(eq(workspace.id, membership.id)),
      ]);
    } catch (err) {
      const column = uniqueError(err);
      if (column?.startsWith('change_log.')) {
        await pause(attempt);
        continue;
      }
      // The browser would send a 500 again forever, and this can never succeed.
      if (column) throw new ApiError(409, 'ID_TAKEN', 'This was already saved. Reload the page to see it.');
      throw err;
    }
    return { ...(await answer(seq, rows)), ...(Object.keys(replies).length && { reply: replies }) };
  }
  throw new ApiError(503, 'BUSY', 'The server is busy. Try again.');
}
