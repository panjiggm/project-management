import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { user } from './auth-schema.ts';

/* App tables. Times are epoch milliseconds. Account tables live in auth-schema.ts, which is generated. */
const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`;
const bool = name => integer(name, { mode: 'boolean' });
const json = name => text(name, { mode: 'json' });

export const userPref = sqliteTable('user_pref', {
  userId: text('user_id')
    .primaryKey()
    .references(() => user.id, { onDelete: 'cascade' }),
  prefs: json('prefs').notNull().default({}),
  notifPrefs: json('notif_prefs').notNull().default({}),
});

export const workspace = sqliteTable('workspace', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  color: text('color').notNull(),
  seq: integer('seq').notNull().default(0),
  permCreate: bool('perm_create').notNull().default(true),
  permGuests: bool('perm_guests').notNull().default(true),
  createdAt: integer('created_at').notNull().default(now),
  deletedAt: integer('deleted_at'),
});

/* A person in a workspace. userId stays empty until an invited person signs up. */
export const member = sqliteTable(
  'member',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    email: text('email').notNull(),
    name: text('name').notNull(),
    title: text('title'),
    role: text('role', { enum: ['owner', 'admin', 'member', 'guest'] }).notNull(),
    teamId: text('team_id'),
    color: text('color'),
    tz: text('tz'),
    status: text('status', { enum: ['invited', 'active', 'removed'] }).notNull(),
    inviteTokenHash: text('invite_token_hash'),
    inviteExpiresAt: integer('invite_expires_at'),
    lastSeenAt: integer('last_seen_at'),
    createdAt: integer('created_at').notNull().default(now),
  },
  t => [uniqueIndex('member_workspace_email').on(t.workspaceId, t.email), index('member_user').on(t.userId), index('member_email').on(t.email)],
);
