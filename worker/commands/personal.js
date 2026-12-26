import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { findProject, findTask } from '../access.js';
import { favorite } from '../db/schema.js';
import { id } from './fields.js';

export const personalCommands = {
  'favorite.set': {
    payload: z.strictObject({ kind: z.enum(['task', 'project']), id, on: z.boolean() }),
    async run(ctx, { kind, id, on }) {
      const projectId = kind === 'task' ? (await findTask(ctx, id, 'view')).projectId : (await findProject(ctx, id, 'view')).id;
      const { id: workspaceId, memberId } = ctx.membership;
      ctx.write(
        on
          ? ctx.db.insert(favorite).values({ memberId, kind, targetId: id, workspaceId }).onConflictDoNothing()
          : ctx.db.delete(favorite).where(and(eq(favorite.memberId, memberId), eq(favorite.kind, kind), eq(favorite.targetId, id))),
      );
      ctx.changed(kind, id, { projectId, only: memberId });
    },
  },
};
