const DAY = 24 * 60 * 60 * 1000;
const PER_ROUND = 5000;

/* Deletes rows in rounds, so that one query never holds up the database for long. Not for rows that take others with them. */
export async function deleteInRounds(env, table, where, value) {
  const round = env.DB.prepare(`delete from ${table} where rowid in (select rowid from ${table} where ${where} limit ?)`).bind(value, PER_ROUND);
  let removed = 0;
  for (;;) {
    const { meta } = await round.run();
    // "changes" counts rows, while rows_written also counts what happens in the indexes.
    removed += meta.changes;
    if (meta.changes < PER_ROUND) return removed;
  }
}
const prune = (env, table, before) => deleteInRounds(env, table, 'created_at < ?', before);

/* Forgets which things changed more than a week ago, never the things themselves. A browser that was away longer
   loads everything again. */
export const pruneChanges = (env, now = Date.now()) => prune(env, 'change_log', now - 7 * DAY);
export const pruneInviteEmails = (env, now = Date.now()) => prune(env, 'invite_email', now - 2 * DAY);
export const pruneNotifications = (env, now = Date.now()) => prune(env, 'notification', now - 90 * DAY);

/* Sessions and links that ran out, and the counts of attempts, which hold IP addresses. */
export async function pruneAccounts(env, now = Date.now()) {
  await deleteInRounds(env, 'session', 'expires_at < ?', now);
  await deleteInRounds(env, 'verification', 'expires_at < ?', now);
  await deleteInRounds(env, 'rate_limit', 'last_request < ?', now - DAY);
}

/* What apps used to get in and ran out, and apps that registered but were never allowed, or no longer are. Such an app
   takes only its link to /api/mcp with it, so rounds are fine here. */
export async function pruneConnections(env, now = Date.now()) {
  for (const table of ['oauth_access_token', 'oauth_refresh_token', 'oauth_client_assertion']) await deleteInRounds(env, table, 'expires_at < ?', now);
  const unused = 'created_at < ? and not exists (select 1 from oauth_consent where client_id = oauth_client.client_id)';
  await deleteInRounds(env, 'oauth_client', unused, now - 7 * DAY);
}
