import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { getDb, insertMany } from '../db/index.js';
import { activity, changeLog, member, workspace } from '../db/schema.js';
import { ApiError } from '../http.js';
import { announce } from '../live.js';
import { readEntities } from '../read/entities.js';
import { id as uuid } from './fields.js';
import { COMMANDS } from './index.js';

export const Command = z.strictObject({ id: uuid, type: z.string(), payload: z.unknown() });

const ATTEMPTS = 10;
/* A random wait, so commands that collided don't collide again at the next attempt. */
const pause = attempt => new Promise(resolve => setTimeout(resolve, Math.random() * Math.min(20 * 2 ** attempt, 500)));

const uniqueError = err => /UNIQUE constraint failed: ([\w.]+)/.exec(`${err.message} ${err.cause?.message}`)?.[1];

/* What one command does. It reads through ctx.db, and collects its statements instead of running them. */
function makeContext(env, db, membership, { seq, permCreate, permGuests }) {
  const statements = [];
  const activities = [];
  const touched = new Map();
  const replies = {};
  const later = [];
  const now = Date.now();
  const ctx = {
    env,
    db,
    membership,
    now,
    seq,
    permCreate,
    permGuests,
    write: (...list) => void statements.push(...list),
    /* Something every browser has to load again, or only the ones of one member. */
    changed(entity, id, { projectId = null, op = 'put', only = null } = {}) {
      touched.set([entity, id, only].join(), { entity, entityId: id, op, projectId, onlyMemberId: only });
    },
    /* Something only the browser that sent the command has to know. Sending it again doesn't repeat this. */
    reply: values => void Object.assign(replies, values),
    /* Work for when everything is saved, like sending an email. A failure doesn't undo anything. */
    after: work => void later.push(work),
    log(verb, { taskId = null, projectId = null, extra = '' }) {
      const id = crypto.randomUUID();
      activities.push({ id, workspaceId: membership.id, actorId: membership.memberId, verb, taskId, projectId, extra, createdAt: now });
      ctx.changed('activity', id, { projectId });
    },
  };
  return { ctx, statements, activities, touched, replies, later };
}

/* The place of a member in the workspace, as it is right now. */
const membershipOf = (space, person) => ({
  id: space.id,
  name: space.name,
  slug: space.slug,
  color: space.color,
  memberId: person.id,
  userId: person.userId,
  role: person.role,
});

/* Runs one change as a transaction, tells the other browsers, and answers with its number, what it touched, and the
   membership it used. "run" gets the ctx from above. Reading comes before writing, so two changes could work from the same
   old data. The primary key of change_log prevents that: the slower one can't write its number, nothing of it is saved, and
   it starts again. The role is read with that number too, so a role that was just taken away doesn't count anymore.
   invited: true is for someone who is only now joining. */
export async function saveChange(env, { workspaceId, memberId, commandId = crypto.randomUUID() }, run, { invited = false } = {}) {
  const db = getDb(env);
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const [earlier, [current], [person]] = await db.batch([
      db
        .select()
        .from(changeLog)
        .where(and(eq(changeLog.workspaceId, workspaceId), eq(changeLog.commandId, commandId)))
        .orderBy(asc(changeLog.ordinal)),
      db.select().from(workspace).where(eq(workspace.id, workspaceId)),
      db
        .select()
        .from(member)
        .where(and(eq(member.workspaceId, workspaceId), eq(member.id, memberId))),
    ]);
    const allowed = person?.status === 'active' || (invited && person?.status === 'invited');
    if (!allowed || current.deletedAt) throw new ApiError(404, 'NOT_FOUND', "We couldn't find that.");
    const membership = membershipOf(current, person);
    if (earlier.length) return { seq: earlier[0].seq, rows: earlier, membership };

    const { ctx, statements, activities, touched, replies, later } = makeContext(env, db, membership, current);
    await run(ctx);
    if (!touched.size) return { seq: current.seq, rows: [], membership };

    const seq = current.seq + 1;
    const rows = [...touched.values()].map((change, ordinal) => ({
      ...change,
      workspaceId,
      seq,
      ordinal,
      commandId,
      actorId: memberId,
      createdAt: ctx.now,
    }));
    try {
      await db.batch([
        // First, so that losing a race always shows up here and not as some other error.
        ...insertMany(db, changeLog, rows),
        ...statements,
        ...insertMany(db, activity, activities),
        db.update(workspace).set({ seq }).where(eq(workspace.id, workspaceId)),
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
    announce(env, workspaceId, seq);
    for (const result of await Promise.allSettled(later.map(work => work())))
      if (result.status === 'rejected') console.error('After saving:', result.reason?.name, result.reason?.message?.split('\nparams:')[0]);
    return { seq, rows, membership, ...(Object.keys(replies).length && { reply: replies }) };
  }
  throw new ApiError(503, 'BUSY', 'The server is busy. Try again.');
}

/* Runs a command and answers like saveChange. check(ctx) can refuse with an ApiError what the command itself would allow.
   It runs before the command at every attempt, so it sees what this attempt works from. A command that was already saved
   isn't checked again. */
export async function saveCommand(env, { id: workspaceId, memberId }, { id: commandId, type, payload }, { check } = {}) {
  const command = Object.hasOwn(COMMANDS, type) ? COMMANDS[type] : null;
  if (!command) throw new ApiError(400, 'UNKNOWN_COMMAND', 'This page is out of date. Reload it and try again.');
  const input = command.payload.safeParse(payload);
  if (!input.success) throw new ApiError(400, 'INVALID', input.error.issues[0].message);

  return saveChange(env, { workspaceId, memberId, commandId }, async ctx => {
    await check?.(ctx);
    await command.run(ctx, input.data);
  });
}

/* The same for a browser: the answer is the final version of everything it touched. */
export async function runCommand(env, person, command, options) {
  const { seq, rows, membership, reply } = await saveCommand(env, person, command, options);
  const mine = rows.filter(r => !r.onlyMemberId || r.onlyMemberId === person.memberId);
  const refs = mine.map(r => ({ entity: r.entity, id: r.entityId, op: r.op, projectId: r.projectId }));
  return { seq, changes: await readEntities(env, membership, refs), ...(reply && { reply }) };
}
