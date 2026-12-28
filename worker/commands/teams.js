import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { LIMITS } from '../../shared/limits.js';
import { PCOLORS, TEAM_ICONS } from '../../shared/vocab.js';
import { findMembers, findTeam, requireAdmin } from '../access.js';
import { inList } from '../db/index.js';
import { member, project, team } from '../db/schema.js';
import { ApiError } from '../http.js';
import { id, keysOf, longText, name, oneOf, patchOf } from './fields.js';

const fields = {
  name: name('Give the team a name'),
  desc: longText(LIMITS.teamDesc).trim(),
  icon: oneOf(TEAM_ICONS, 'Choose an icon'),
  color: oneOf(keysOf(PCOLORS), 'Choose a color'),
  members: z
    .array(id)
    .max(LIMITS.order)
    .refine(list => new Set(list).size === list.length, 'A person can only be in the list once.'),
};
const invalid = message => new ApiError(400, 'INVALID', message);

async function requireFreeName(ctx, teamId, name) {
  const others = await ctx.db
    .select({ name: team.name })
    .from(team)
    .where(and(eq(team.workspaceId, ctx.membership.id), ne(team.id, teamId)));
  if (others.some(t => t.name.toLowerCase() === name.toLowerCase())) throw invalid('There is already a team with that name.');
}

/* Someone is in one team, so joining this one takes them out of another. */
async function setPeople(ctx, teamId, memberIds) {
  const people = await findMembers(ctx, memberIds, { invited: true });
  if (people.some(m => m.role === 'guest')) throw invalid("Guests can't be in a team.");
  ctx.write(
    ctx.db.update(member).set({ teamId: null }).where(eq(member.teamId, teamId)),
    ctx.db.update(member).set({ teamId }).where(inList(member.id, memberIds)),
  );
  ctx.changed('people', ctx.membership.id);
}

export const teamCommands = {
  'team.create': {
    payload: z.strictObject({ id, ...fields }),
    async run(ctx, { id: teamId, desc, members, ...values }) {
      requireAdmin(ctx);
      await requireFreeName(ctx, teamId, values.name);
      ctx.write(ctx.db.insert(team).values({ ...values, id: teamId, description: desc, workspaceId: ctx.membership.id, createdAt: ctx.now }));
      ctx.changed('teams', ctx.membership.id);
      if (members.length) await setPeople(ctx, teamId, members);
    },
  },
  'team.update': {
    payload: z.strictObject({ id, patch: patchOf(fields) }),
    async run(ctx, { id: teamId, patch: { desc, members, ...values } }) {
      requireAdmin(ctx);
      await findTeam(ctx, teamId);
      if (values.name) await requireFreeName(ctx, teamId, values.name);
      if (desc !== undefined) values.description = desc;
      if (Object.keys(values).length) ctx.write(ctx.db.update(team).set(values).where(eq(team.id, teamId)));
      ctx.changed('teams', ctx.membership.id);
      if (members) await setPeople(ctx, teamId, members);
    },
  },
  'team.delete': {
    payload: z.strictObject({ id }),
    async run(ctx, { id: teamId }) {
      requireAdmin(ctx);
      await findTeam(ctx, teamId);
      const projects = await ctx.db.select({ id: project.id }).from(project).where(eq(project.teamId, teamId));
      ctx.write(
        ctx.db.update(member).set({ teamId: null }).where(eq(member.teamId, teamId)),
        ctx.db.update(project).set({ teamId: null }).where(eq(project.teamId, teamId)),
        ctx.db.delete(team).where(eq(team.id, teamId)),
      );
      ctx.changed('teams', ctx.membership.id);
      ctx.changed('people', ctx.membership.id);
      for (const p of projects) ctx.changed('project', p.id, { projectId: p.id });
    },
  },
};
