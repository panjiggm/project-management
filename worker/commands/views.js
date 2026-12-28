import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { VIEW_TYPES } from '../../shared/vocab.js';
import { findProject, missing } from '../access.js';
import { savedView } from '../db/schema.js';
import { id, name, oneOf } from './fields.js';

const filters = z.array(z.strictObject({ f: z.string().max(40), op: z.enum(['is', 'not']), v: z.array(z.string().max(100)).max(100) })).max(20);
const viewName = name('Name the view');

async function findView(ctx, viewId) {
  const [found] = await ctx.db
    .select()
    .from(savedView)
    .where(and(eq(savedView.workspaceId, ctx.membership.id), eq(savedView.id, viewId)));
  if (!found) throw missing('view');
  await findProject(ctx, found.projectId, 'edit');
  return found;
}

export const viewCommands = {
  'view.create': {
    payload: z.strictObject({ id, project: id, name: viewName, type: oneOf(VIEW_TYPES, 'Choose a layout'), filters }),
    async run(ctx, { project, ...values }) {
      await findProject(ctx, project, 'edit');
      ctx.write(ctx.db.insert(savedView).values({ ...values, projectId: project, workspaceId: ctx.membership.id, createdAt: ctx.now }));
      ctx.changed('view', values.id, { projectId: project });
    },
  },
  'view.rename': {
    payload: z.strictObject({ id, name: viewName }),
    async run(ctx, { id, name }) {
      const { projectId } = await findView(ctx, id);
      ctx.write(ctx.db.update(savedView).set({ name }).where(eq(savedView.id, id)));
      ctx.changed('view', id, { projectId });
    },
  },
  'view.delete': {
    payload: z.strictObject({ id }),
    async run(ctx, { id }) {
      const { projectId } = await findView(ctx, id);
      ctx.write(ctx.db.delete(savedView).where(eq(savedView.id, id)));
      ctx.changed('view', id, { projectId, op: 'delete' });
    },
  },
};
