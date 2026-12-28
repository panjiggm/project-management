import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { forbidden, requireAdmin } from '../access.js';
import { workspace } from '../db/schema.js';
import { ApiError } from '../http.js';
import { closeWorkspace } from '../live.js';
import { hexColor, patchOf, workspaceName } from './fields.js';

const setWorkspace = (ctx, values) => {
  ctx.write(ctx.db.update(workspace).set(values).where(eq(workspace.id, ctx.membership.id)));
  ctx.changed('workspace', ctx.membership.id);
};

export const workspaceCommands = {
  'workspace.update': {
    payload: z.strictObject({ patch: patchOf({ name: workspaceName, color: hexColor, permCreate: z.boolean(), permGuests: z.boolean() }) }),
    async run(ctx, { patch }) {
      requireAdmin(ctx);
      setWorkspace(ctx, patch);
    },
  },
  /* There is no way back from this in the app, so the name has to be typed. */
  'workspace.delete': {
    payload: z.strictObject({ name: z.string() }),
    async run(ctx, { name }) {
      if (ctx.membership.role !== 'owner') throw forbidden();
      if (name.trim() !== ctx.membership.name) throw new ApiError(400, 'INVALID', 'Type the name of the workspace to delete it.');
      setWorkspace(ctx, { deletedAt: ctx.now });
      ctx.after(async () => closeWorkspace(ctx.env, ctx.membership.id));
    },
  },
};
