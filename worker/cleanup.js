const DAY = 24 * 60 * 60 * 1000;
const KEEP = 7 * DAY;
const PER_ROUND = 5000;

/* Forgets which things changed more than a week ago, never the things themselves. A browser that was away longer
   loads everything again. In rounds, so that one query never holds up the database for long. */
export async function pruneChanges(env, now = Date.now()) {
  const round = env.DB.prepare('delete from change_log where rowid in (select rowid from change_log where created_at < ? limit ?)').bind(now - KEEP, PER_ROUND);
  let removed = 0;
  for (;;) {
    const { meta } = await round.run();
    // "changes" counts rows, while rows_written also counts what happens in the indexes.
    removed += meta.changes;
    if (meta.changes < PER_ROUND) return removed;
  }
}
