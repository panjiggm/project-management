import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { LEVELS, atLeast } from '../../shared/perms.js';
import { effectivePerm, findMembers, findProject, missing } from '../access.js';
import { notification, project, projectMember } from '../db/schema.js';
import { ApiError } from '../http.js';
import { releaseTasks } from './assignments.js';
import { id, oneOf } from './fields.js';
import { reload, setProject } from './projects.js';

const invalid = message => new ApiError(400, 'INVALID', message);
const perm = oneOf(LEVELS, 'Choose what they may do');

/* What a guest may get. Also for invitations, where the person isn't there yet. */
export function requireRoom(role, wanted) {
  if (role === 'guest' && atLeast(wanted, 'edit')) throw invalid('Guests can view and comment, but not edit.');
}

/* The project and someone in it who isn't the lead, for a person who may share it. */
async function findPlace(ctx, projectId, memberId) {
  const p = await findProject(ctx, projectId, 'full');
  const [person] = await findMembers(ctx, [memberId], { invited: true });
  if (p.leadId === memberId) throw invalid('Choose another lead first.');
  const where = and(eq(projectMember.projectId, projectId), eq(projectMember.memberId, memberId));
  const [row] = await ctx.db.select().from(projectMember).where(where);
  return { person, row, where };
}

export const addToProject = (ctx, projectId, memberId, perm) =>
  ctx.write(
    ctx.db
      .insert(projectMember)
      .values({ projectId, memberId, workspaceId: ctx.membership.id, perm })
      .onConflictDoUpdate({ target: [projectMember.projectId, projectMember.memberId], set: { perm } }),
  );

export const sharingCommands = {
  'project.addMember': {
    payload: z.strictObject({ id, member: id, perm }),
    async run(ctx, { id: projectId, member, perm }) {
      const { person } = await findPlace(ctx, projectId, member);
      requireRoom(person.role, perm);
      addToProject(ctx, projectId, member, perm);
      setProject(ctx, projectId, {});
      reload(ctx, projectId, member);
    },
  },
  'project.setPerm': {
    payload: z.strictObject({ id, member: id, perm }),
    async run(ctx, { id: projectId, member, perm }) {
      const { person, row } = await findPlace(ctx, projectId, member);
      if (!row) throw missing('person');
      requireRoom(person.role, perm);
      addToProject(ctx, projectId, member, perm);
      setProject(ctx, projectId, {});
    },
  },
  'project.removeMember': {
    payload: z.strictObject({ id, member: id }),
    async run(ctx, { id: projectId, member }) {
      const { row, where } = await findPlace(ctx, projectId, member);
      if (!row) throw missing('person');
      ctx.write(ctx.db.delete(projectMember).where(where));
      setProject(ctx, projectId, {});
      await releaseTasks(ctx, { projectId, memberIds: [member] }, then => ({ ...then, perm: null }));
      reload(ctx, projectId, member);
    },
  },
  'project.setAccess': {
    payload: z.strictObject({ id, access: oneOf(['workspace', 'private'], 'Choose who can open it') }),
    async run(ctx, { id: projectId, access }) {
      const p = await findProject(ctx, projectId, 'full');
      if (p.access === access) return;
      const { memberId } = ctx.membership;
      setProject(ctx, projectId, { access });
      if (access === 'private') {
        // An owner or admin who isn't in the project would lock themself out.
        addToProject(ctx, projectId, memberId, 'full');
        await releaseTasks(ctx, { projectId }, then => ({
          ...then,
          project: { ...then.project, access },
          perm: then.memberId === memberId ? 'full' : then.perm,
        }));
      }
      reload(ctx, projectId);
    },
  },

  'project.requestAccess': {
    payload: z.strictObject({ id }),
    async run(ctx, { id: projectId }) {
      const { id: workspaceId, memberId, role } = ctx.membership;
      const [found] = await ctx.db
        .select({ project, perm: projectMember.perm })
        .from(project)
        .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, memberId)))
        .where(and(eq(project.workspaceId, workspaceId), eq(project.id, projectId), isNull(project.deletedAt)));
      if (!found || (role === 'guest' && !found.perm)) throw missing('project');
      // Someone let them in a moment ago.
      if (effectivePerm(ctx.membership, found.project, found.perm)) return;
      if (found.project.archivedAt != null) throw missing('project');
      const { leadId } = found.project;
      const [asked] = await ctx.db
        .select({ id: notification.id })
        .from(notification)
        .where(
          and(
            eq(notification.memberId, leadId),
            eq(notification.type, 'access'),
            eq(notification.actorId, memberId),
            eq(notification.projectId, projectId),
            isNull(notification.readAt),
          ),
        );
      if (asked) return;
      const row = { id: crypto.randomUUID(), workspaceId, memberId: leadId, type: 'access', actorId: memberId, projectId, text: 'asked for access to' };
      ctx.write(ctx.db.insert(notification).values({ ...row, createdAt: ctx.now }));
      ctx.changed('inbox', leadId, { only: leadId });
    },
  },
};
