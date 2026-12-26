import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { findProject, missing } from '../access.js';
import { milestone } from '../db/schema.js';
import { date, id, name, patchOf } from './fields.js';
import { setProject } from './projects.js';

const fields = { name: name('Name the milestone'), date };

/* A milestone that this person may change. */
async function findMilestone(ctx, milestoneId) {
  const [found] = await ctx.db
    .select()
    .from(milestone)
    .where(and(eq(milestone.workspaceId, ctx.membership.id), eq(milestone.id, milestoneId)));
  if (!found) throw missing('milestone');
  await findProject(ctx, found.projectId, 'edit');
  return found;
}

/* Browsers receive milestones as a part of their project. */
export const milestoneCommands = {
  'milestone.create': {
    payload: z.strictObject({ id, project: id, ...fields }),
    async run(ctx, { project, ...values }) {
      await findProject(ctx, project, 'edit');
      ctx.write(ctx.db.insert(milestone).values({ ...values, projectId: project, workspaceId: ctx.membership.id }));
      setProject(ctx, project, {});
    },
  },
  'milestone.update': {
    payload: z.strictObject({ id, patch: patchOf(fields) }),
    async run(ctx, { id, patch }) {
      const { projectId } = await findMilestone(ctx, id);
      ctx.write(ctx.db.update(milestone).set(patch).where(eq(milestone.id, id)));
      setProject(ctx, projectId, {});
    },
  },
  'milestone.delete': {
    payload: z.strictObject({ id }),
    async run(ctx, { id }) {
      const { projectId } = await findMilestone(ctx, id);
      ctx.write(ctx.db.delete(milestone).where(eq(milestone.id, id)));
      setProject(ctx, projectId, {});
    },
  },
};
