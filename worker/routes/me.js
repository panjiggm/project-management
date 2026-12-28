import { and, desc, eq, gt, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { getDb } from '../db/index.js';
import { session, user } from '../db/auth-schema.ts';
import { userPref } from '../db/schema.js';
import { readBody } from '../http.js';
import { disconnectSession } from '../live.js';
import { membershipsOf } from '../memberships.js';
import { connectionsOf, disconnect } from '../oauth.js';
import { tellWorkspaces } from '../profile.js';
import { requireUser } from '../session.js';

/* The values the settings pages offer. Language and time zone are plain labels there, so any short text is fine. */
const label = z.string().min(1).max(60);
const Prefs = z
  .strictObject({
    theme: z.enum(['light', 'dark', 'system']),
    accent: z.enum(['indigo', 'blue', 'violet', 'teal', 'rose', 'graphite']),
    side: z.enum(['comfortable', 'compact']),
    density: z.enum(['comfortable', 'compact']),
    weekStart: z.literal([0, 1, 6]),
    dateFmt: z.enum(['MMM d', 'd/M', 'M/d', 'yyyy-MM-dd']),
    timeFmt: z.enum(['12', '24']),
    lang: label,
    tz: label,
    motion: z.enum(['system', 'reduce']),
    home: z.enum(['home', 'mytasks', 'inbox']),
    openTasks: z.enum(['drawer', 'full']),
    defaultTab: z.enum(['board', 'list', 'table', 'overview', 'timeline']),
    confirmDel: z.boolean(),
    showDoneBoard: z.boolean(),
    spell: z.boolean(),
  })
  .partial();
/* What someone wants to hear about. Everything that isn't here is on. */
const NotifPrefs = z.strictObject({ mention: z.boolean(), assign: z.boolean(), comment: z.boolean(), status: z.boolean() }).partial();
const Profile = z.strictObject({ name: z.string('Enter your name').trim().min(1, 'Enter your name').max(80, 'Use at most 80 characters') });

const publicUser = ({ id, name, email }) => ({ id, name, email });

export const me = new Hono();
me.use(requireUser);

me.get('/', async c => {
  const person = c.get('user');
  const [[saved], workspaces] = await Promise.all([
    getDb(c.env).select().from(userPref).where(eq(userPref.userId, person.id)),
    membershipsOf(c.env, person.id),
  ]);
  return c.json({
    user: { ...publicUser(person), twoFactor: !!person.twoFactorEnabled },
    prefs: saved?.prefs ?? {},
    notifPrefs: saved?.notifPrefs ?? {},
    workspaces,
  });
});

/* The database merges, so two changes at once can't overwrite each other. */
const mergePrefs = (column, Body) => async c => {
  const values = await readBody(c, Body);
  const [saved] = await getDb(c.env)
    .insert(userPref)
    .values({ userId: c.get('user').id, [column]: values })
    .onConflictDoUpdate({
      target: userPref.userId,
      set: { [column]: sql`json_patch(${userPref[column]}, ${sql.raw(`excluded.${userPref[column].name}`)})` },
    })
    .returning({ [column]: userPref[column] });
  return c.json(saved);
};
me.patch('/prefs', mergePrefs('prefs', Prefs));
me.patch('/notif-prefs', mergePrefs('notifPrefs', NotifPrefs));

me.patch('/profile', async c => {
  const { name } = await readBody(c, Profile);
  const { id } = c.get('user');
  const [saved] = await getDb(c.env).update(user).set({ name }).where(eq(user.id, id)).returning();
  await tellWorkspaces(c.env, id, { name });
  return c.json({ user: publicUser(saved) });
});

/* Better Auth has a list too, but it stops a day after signing in and includes the tokens, which work like passwords. */
me.get('/sessions', async c => {
  const rows = await getDb(c.env)
    .select({ id: session.id, userAgent: session.userAgent, ip: session.ipAddress, createdAt: session.createdAt })
    .from(session)
    .where(and(eq(session.userId, c.get('user').id), gt(session.expiresAt, new Date())))
    .orderBy(desc(session.createdAt));
  return c.json({ sessions: rows.map(({ createdAt, ...s }) => ({ ...s, signedInAt: createdAt.getTime(), current: s.id === c.get('session').id })) });
});

/* The same answer when there is nothing to end, so it doesn't matter whether the session existed. */
me.post('/sessions/:id/revoke', async c => {
  const [ended] = await getDb(c.env)
    .delete(session)
    .where(and(eq(session.id, c.req.param('id')), eq(session.userId, c.get('user').id)))
    .returning({ id: session.id, userId: session.userId });
  if (ended) disconnectSession(c.env, ended);
  return c.json({ ok: true });
});

/* The apps that may act for this person. Ending one answers the same when it doesn't exist, like the sessions above. */
me.get('/connections', async c => c.json({ connections: await connectionsOf(c.env, c.get('user').id) }));
me.post('/connections/:id/revoke', async c => {
  await disconnect(c.env, c.get('user').id, c.req.param('id'));
  return c.json({ ok: true });
});
