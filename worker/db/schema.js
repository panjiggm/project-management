import { sql } from 'drizzle-orm';
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import { PRIOS, PSTAT, STATUSES, VIEW_TYPES } from '../../shared/vocab.js';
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

const ids = list => list.map(x => x.id);
const inWorkspace = () =>
  text('workspace_id')
    .notNull()
    .references(() => workspace.id, { onDelete: 'cascade' });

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
    teamBefore: text('team_before'), // of a guest: the team to go back to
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

/* Every invitation email that was sent, to keep one person or workspace from sending too many. Only the last days are kept. */
export const inviteEmail = sqliteTable(
  'invite_email',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspace.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull(), // who sent it
    createdAt: integer('created_at').notNull(),
  },
  t => [index('invite_email_workspace').on(t.workspaceId, t.createdAt), index('invite_email_user').on(t.userId, t.createdAt)],
);

export const project = sqliteTable(
  'project',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    icon: text('icon').notNull(),
    color: text('color').notNull(),
    status: text('status', { enum: Object.keys(PSTAT) })
      .notNull()
      .default('planning'),
    teamId: text('team_id'),
    leadId: text('lead_id').references(() => member.id),
    start: text('start'),
    due: text('due'),
    access: text('access', { enum: ['workspace', 'private'] })
      .notNull()
      .default('workspace'),
    taskSeq: integer('task_seq').notNull().default(0),
    archivedAt: integer('archived_at'),
    deletedAt: integer('deleted_at'),
    createdAt: integer('created_at').notNull().default(now),
    updatedAt: integer('updated_at').notNull().default(now),
  },
  t => [uniqueIndex('project_workspace_key').on(t.workspaceId, t.key)],
);
const inProject = () =>
  text('project_id')
    .notNull()
    .references(() => project.id, { onDelete: 'cascade' });

export const projectMember = sqliteTable(
  'project_member',
  {
    projectId: inProject(),
    memberId: text('member_id')
      .notNull()
      .references(() => member.id, { onDelete: 'cascade' }),
    workspaceId: inWorkspace(),
    perm: text('perm', { enum: ['view', 'comment', 'edit', 'full'] }).notNull(),
    permBefore: text('perm_before', { enum: ['edit', 'full'] }), // of a guest: what they could do before
  },
  t => [primaryKey({ columns: [t.projectId, t.memberId] }), index('project_member_workspace').on(t.workspaceId)],
);

export const milestone = sqliteTable(
  'milestone',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    projectId: inProject(),
    name: text('name').notNull(),
    date: text('date').notNull(),
  },
  t => [index('milestone_workspace').on(t.workspaceId), index('milestone_project').on(t.projectId)],
);

export const task = sqliteTable(
  'task',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    projectId: inProject(),
    key: text('key').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    // Who wrote the description last, to tell someone else when they replace it without having seen it.
    descriptionBy: text('description_by'),
    status: text('status', { enum: ids(STATUSES) })
      .notNull()
      .default('todo'),
    prevStatus: text('prev_status', { enum: ids(STATUSES) }),
    priority: text('priority', { enum: ids(PRIOS) })
      .notNull()
      .default('none'),
    assigneeId: text('assignee_id').references(() => member.id),
    start: text('start'),
    due: text('due'),
    estimate: text('estimate'),
    recur: text('recur'),
    // The task that followed this repeating one, so completing it twice doesn't make two.
    nextTaskId: text('next_task_id'),
    position: real('position').notNull(),
    createdBy: text('created_by').references(() => member.id),
    createdAt: integer('created_at').notNull().default(now),
    updatedAt: integer('updated_at').notNull().default(now),
    completedAt: integer('completed_at'),
    archivedAt: integer('archived_at'),
    deletedAt: integer('deleted_at'),
  },
  t => [
    uniqueIndex('task_workspace_key').on(t.workspaceId, t.key),
    index('task_workspace_deleted').on(t.workspaceId, t.deletedAt),
    index('task_project').on(t.projectId),
  ],
);
const ofTask = (name = 'task_id') =>
  text(name)
    .notNull()
    .references(() => task.id, { onDelete: 'cascade' });

/* The numbers a task had in other projects. Old links keep working, and nobody else gets the number. */
export const taskKeyAlias = sqliteTable('task_key_alias', { workspaceId: inWorkspace(), key: text('key').notNull(), taskId: ofTask() }, t => [
  primaryKey({ columns: [t.workspaceId, t.key] }),
  index('task_key_alias_task').on(t.taskId),
]);

export const taskLabel = sqliteTable('task_label', { taskId: ofTask(), label: text('label').notNull(), workspaceId: inWorkspace() }, t => [
  primaryKey({ columns: [t.taskId, t.label] }),
  index('task_label_workspace').on(t.workspaceId),
]);

export const taskDep = sqliteTable('task_dep', { taskId: ofTask(), dependsOnId: ofTask('depends_on_id'), workspaceId: inWorkspace() }, t => [
  primaryKey({ columns: [t.taskId, t.dependsOnId] }),
  index('task_dep_workspace').on(t.workspaceId),
  index('task_dep_depends_on').on(t.dependsOnId),
]);

export const subtask = sqliteTable(
  'subtask',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    taskId: ofTask(),
    title: text('title').notNull(),
    done: bool('done').notNull().default(false),
    note: text('note').notNull().default(''),
    assigneeId: text('assignee_id').references(() => member.id),
    due: text('due'),
    position: real('position').notNull(),
    deletedAt: integer('deleted_at'),
  },
  t => [index('subtask_workspace').on(t.workspaceId), index('subtask_task').on(t.taskId)],
);

export const savedView = sqliteTable(
  'saved_view',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    projectId: inProject(),
    name: text('name').notNull(),
    type: text('type', { enum: VIEW_TYPES }).notNull(),
    filters: json('filters').notNull(),
    createdAt: integer('created_at').notNull().default(now),
  },
  t => [index('saved_view_workspace').on(t.workspaceId)],
);

/* Favorites and the order of the sidebar belong to one person. */
const ofMember = () =>
  text('member_id')
    .notNull()
    .references(() => member.id, { onDelete: 'cascade' });

export const favorite = sqliteTable(
  'favorite',
  { memberId: ofMember(), kind: text('kind', { enum: ['task', 'project'] }).notNull(), targetId: text('target_id').notNull(), workspaceId: inWorkspace() },
  t => [primaryKey({ columns: [t.memberId, t.kind, t.targetId] })],
);

export const projectOrder = sqliteTable(
  'project_order',
  { memberId: ofMember(), projectId: inProject(), position: real('position').notNull(), workspaceId: inWorkspace() },
  t => [primaryKey({ columns: [t.memberId, t.projectId] })],
);

export const activity = sqliteTable(
  'activity',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    actorId: text('actor_id').notNull(),
    verb: text('verb').notNull(),
    taskId: text('task_id'),
    projectId: text('project_id'),
    extra: text('extra').notNull().default(''),
    createdAt: integer('created_at').notNull(),
  },
  t => [index('activity_workspace_time').on(t.workspaceId, t.createdAt)],
);

export const team = sqliteTable(
  'team',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    name: text('name').notNull(),
    icon: text('icon').notNull(),
    color: text('color').notNull(),
    description: text('description').notNull().default(''),
    createdAt: integer('created_at').notNull().default(now),
  },
  t => [index('team_workspace').on(t.workspaceId)],
);

export const comment = sqliteTable(
  'comment',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    taskId: ofTask(),
    authorId: text('author_id')
      .notNull()
      .references(() => member.id),
    body: text('body').notNull(),
    // Who was told about it. Only those names are marked in the text.
    mentions: json('mentions').notNull().default([]),
    createdAt: integer('created_at').notNull().default(now),
    deletedAt: integer('deleted_at'),
  },
  t => [index('comment_workspace').on(t.workspaceId), index('comment_task').on(t.taskId)],
);

/* The contents are in the bucket FILES. Without "cascade" the database refuses to delete a workspace, project or task that
   still has files, so that nothing stays behind in the bucket without a row here. */
export const file = sqliteTable(
  'file',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => workspace.id),
    projectId: text('project_id')
      .notNull()
      .references(() => project.id),
    taskId: text('task_id').references(() => task.id),
    name: text('name').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    uploadedBy: text('uploaded_by')
      .notNull()
      .references(() => member.id),
    // "pending" until all of it has arrived, "purging" once its contents are being removed for good.
    status: text('status', { enum: ['pending', 'ready', 'purging'] })
      .notNull()
      .default('pending'),
    createdAt: integer('created_at').notNull().default(now),
    deletedAt: integer('deleted_at'),
  },
  t => [index('file_workspace').on(t.workspaceId), index('file_project').on(t.projectId), index('file_task').on(t.taskId)],
);

const ofComment = () => text('comment_id').references(() => comment.id, { onDelete: 'cascade' });

export const reaction = sqliteTable(
  'reaction',
  { commentId: ofComment().notNull(), memberId: ofMember(), emoji: text('emoji').notNull(), workspaceId: inWorkspace() },
  t => [primaryKey({ columns: [t.commentId, t.memberId, t.emoji] }), index('reaction_workspace').on(t.workspaceId)],
);

/* memberId receives it, actorId caused it. */
export const notification = sqliteTable(
  'notification',
  {
    id: text('id').primaryKey(),
    workspaceId: inWorkspace(),
    memberId: ofMember(),
    type: text('type', { enum: ['mention', 'assign', 'comment', 'update', 'access'] }).notNull(),
    actorId: text('actor_id'),
    taskId: text('task_id').references(() => task.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => project.id, { onDelete: 'cascade' }),
    commentId: ofComment(),
    text: text('text').notNull(),
    snippet: text('snippet').notNull().default(''),
    readAt: integer('read_at'),
    createdAt: integer('created_at').notNull().default(now),
  },
  t => [
    index('notification_member_time').on(t.memberId, t.createdAt),
    index('notification_created').on(t.createdAt),
    // Removing one of these for good looks for its notifications.
    index('notification_task').on(t.taskId),
    index('notification_project').on(t.projectId),
    index('notification_comment').on(t.commentId),
  ],
);

/* Which things a command touched, never their contents. The primary key also stops two commands from taking the same number. */
export const changeLog = sqliteTable(
  'change_log',
  {
    workspaceId: inWorkspace(),
    seq: integer('seq').notNull(),
    ordinal: integer('ordinal').notNull(),
    commandId: text('command_id').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id').notNull(),
    op: text('op', { enum: ['put', 'delete', 'resync'] }).notNull(),
    projectId: text('project_id'),
    onlyMemberId: text('only_member_id'),
    actorId: text('actor_id'), // empty in rows from before this column
    createdAt: integer('created_at').notNull().default(now),
  },
  t => [
    primaryKey({ columns: [t.workspaceId, t.seq, t.ordinal] }),
    index('change_log_command').on(t.workspaceId, t.commandId),
    index('change_log_created').on(t.createdAt),
  ],
);
