import { and, asc, eq, gt } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import { changeLog, workspace } from '../db/schema.js';
import { readEntities } from './entities.js';

/* Above this, loading everything again is less work. */
const LIMIT = 1000;

/* What changed after the number "since", as this person may see it now. "by" is who changed it last.
   Every number has at least one row, so changes that were already cleaned up show as a gap. */
export async function loadChanges(env, membership, since) {
  const db = getDb(env);
  const [[{ seq }], rows] = await db.batch([
    db.select({ seq: workspace.seq }).from(workspace).where(eq(workspace.id, membership.id)),
    db
      .select()
      .from(changeLog)
      .where(and(eq(changeLog.workspaceId, membership.id), gt(changeLog.seq, since)))
      .orderBy(asc(changeLog.seq), asc(changeLog.ordinal))
      .limit(LIMIT + 1),
  ]);
  const gap = rows.length ? rows[0].seq > since + 1 : seq !== since;
  if (gap || rows.length > LIMIT) return { seq, changes: [{ op: 'resync' }] };

  const mine = rows.filter(r => !r.onlyMemberId || r.onlyMemberId === membership.memberId);
  const by = new Map(mine.map(r => [r.entity + r.entityId, r.actorId]));
  const changes = await readEntities(
    env,
    membership,
    mine.map(r => ({ entity: r.entity, id: r.entityId, op: r.op, projectId: r.projectId })),
  );
  // A guest doesn't get to know about people who are not in their projects.
  const shown = membership.role === 'guest' && new Set(changes.find(c => c.entity === 'people')?.data.map(m => m.id));
  const named = c => {
    const who = by.get(c.entity + c.id);
    return shown && !shown.has(who) ? c : { ...c, by: who };
  };
  return { seq, changes: changes.map(c => (c.op === 'resync' ? c : named(c))) };
}
