import { and, eq, isNull, lte } from 'drizzle-orm';
import { z } from 'zod';
import { LIMITS } from '../../shared/limits.js';
import { missing } from '../access.js';
import { inList } from '../db/index.js';
import { notification } from '../db/schema.js';
import { id } from './fields.js';

const mine = ({ membership: { id: workspaceId, memberId } }) => and(eq(notification.workspaceId, workspaceId), eq(notification.memberId, memberId));
const setRead = (ctx, readAt, where) => {
  ctx.write(ctx.db.update(notification).set({ readAt }).where(where));
  ctx.changed('inbox', ctx.membership.memberId, { only: ctx.membership.memberId });
};

export const notificationCommands = {
  'notification.setRead': {
    payload: z.strictObject({ ids: z.array(id).min(1).max(LIMITS.batch), read: z.boolean() }),
    async run(ctx, { ids, read }) {
      const where = and(mine(ctx), inList(notification.id, ids));
      const found = await ctx.db.select({ id: notification.id }).from(notification).where(where);
      if (found.length < new Set(ids).size) throw missing('notification');
      setRead(ctx, read ? ctx.now : null, where);
    },
  },
  /* until: the time of the newest one on the page, so that one that came in since then stays unread. */
  'notification.markAllRead': {
    payload: z.strictObject({ until: z.int().min(0) }),
    run: async (ctx, { until }) => setRead(ctx, ctx.now, and(mine(ctx), isNull(notification.readAt), lte(notification.createdAt, until))),
  },
};
