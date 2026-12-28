import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { LIMITS } from '../../shared/limits.js';
import { REACTIONS } from '../../shared/vocab.js';
import { findTask, missing } from '../access.js';
import { comment, reaction } from '../db/schema.js';
import { id, longText, oneOf } from './fields.js';
import { commentsChanged, notify, whoCanOpen } from './notify.js';

/* A comment on a task this person can open: { comment, task }. "needed" can depend on the comment. */
async function findComment(ctx, commentId, needed, { deleted = false } = {}) {
  const [found] = await ctx.db
    .select()
    .from(comment)
    .where(and(eq(comment.workspaceId, ctx.membership.id), eq(comment.id, commentId), deleted ? isNotNull(comment.deletedAt) : isNull(comment.deletedAt)));
  if (!found) throw missing('comment');
  return { comment: found, task: await findTask(ctx, found.taskId, needed(found)) };
}

/* Only for the author, or someone who may do everything in the project. */
const onOwn = (values, opt) => ({
  payload: z.strictObject({ id }),
  async run(ctx, { id: commentId }) {
    const mine = c => (c.authorId === ctx.membership.memberId ? 'view' : 'full');
    const { task } = await findComment(ctx, commentId, mine, opt);
    ctx.write(ctx.db.update(comment).set(values(ctx)).where(eq(comment.id, commentId)));
    ctx.changed('comment', commentId, { projectId: task.projectId });
    await commentsChanged(ctx, [commentId]);
  },
});

export const commentCommands = {
  'comment.create': {
    payload: z.strictObject({
      id,
      task: id,
      text: longText(LIMITS.comment).trim().min(1, 'Write something first'),
      mentions: z.array(id).max(100, 'Mention at most 100 people'),
    }),
    async run(ctx, { id: commentId, task: taskId, text, mentions }) {
      const { id: workspaceId, memberId } = ctx.membership;
      const t = await findTask(ctx, taskId, 'comment');
      // Someone who can't open the project, or left in the meantime, is no reason to lose the comment.
      const able = await whoCanOpen(ctx, t.projectId, [...mentions, t.createdBy, t.assigneeId].filter(Boolean));
      const named = [...new Set(mentions)].filter(m => able.has(m));
      ctx.write(ctx.db.insert(comment).values({ id: commentId, workspaceId, taskId, authorId: memberId, body: text, mentions: named, createdAt: ctx.now }));
      ctx.changed('comment', commentId, { projectId: t.projectId });
      ctx.log('commented on', { taskId, projectId: t.projectId });
      const about = { taskId, commentId, snippet: text };
      const involved = [...new Set([t.createdBy, t.assigneeId])].filter(m => able.has(m) && !named.includes(m));
      await notify(ctx, [
        ...named.map(to => ({ to, type: 'mention', text: 'mentioned you in', ...about })),
        ...involved.map(to => ({ to, type: 'comment', text: 'commented on', ...about })),
      ]);
    },
  },
  'comment.delete': onOwn(ctx => ({ deletedAt: ctx.now })),
  'comment.restore': onOwn(() => ({ deletedAt: null }), { deleted: true }),
  'comment.react': {
    payload: z.strictObject({ id, emoji: oneOf(REACTIONS, 'Choose a reaction'), on: z.boolean() }),
    async run(ctx, { id: commentId, emoji, on }) {
      const { task } = await findComment(ctx, commentId, () => 'comment');
      const { id: workspaceId, memberId } = ctx.membership;
      ctx.write(
        on
          ? ctx.db.insert(reaction).values({ commentId, memberId, emoji, workspaceId }).onConflictDoNothing()
          : ctx.db.delete(reaction).where(and(eq(reaction.commentId, commentId), eq(reaction.memberId, memberId), eq(reaction.emoji, emoji))),
      );
      ctx.changed('comment', commentId, { projectId: task.projectId });
    },
  },
};
