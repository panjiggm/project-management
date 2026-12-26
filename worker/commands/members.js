import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import { LIMITS } from '../../shared/limits.js';
import { LEVELS } from '../../shared/perms.js';
import { effectivePerm, findMembers, findProject, findTeam, forbidden, isAdmin, missing, requireAdmin } from '../access.js';
import { inList } from '../db/index.js';
import { favorite, member, notification, project, projectMember, projectOrder, team } from '../db/schema.js';
import { ApiError } from '../http.js';
import { mailInvite, mayEmail, newInvite, renewInvite, sentAt } from '../invites.js';
import { disconnectMember } from '../live.js';
import { normalizeEmail } from '../signup.js';
import { releaseTasks } from './assignments.js';
import { hexColor, id, longText, oneOf, patchOf } from './fields.js';
import { reload, setProject } from './projects.js';
import { addToProject, requireRoom } from './sharing.js';

const MINUTE = 60 * 1000;
const invalid = message => new ApiError(400, 'INVALID', message);
const requireRoomFor = async (ctx, emails) => {
  if (!(await mayEmail(ctx, emails))) throw invalid("That's a lot of invitations. Try again tomorrow.");
};
const once = list => new Set(list).size === list.length;

const email = z.string('Enter a valid email address').transform(normalizeEmail).pipe(z.email('Enter a valid email address').max(254));
const role = oneOf(['admin', 'member', 'guest'], 'Choose a role');

const nameOf = async ctx => (await findMembers(ctx, [ctx.membership.memberId]))[0].name;
const setMember = (ctx, memberId, values) => {
  ctx.write(ctx.db.update(member).set(values).where(eq(member.id, memberId)));
  ctx.changed('people', ctx.membership.id);
};

/* Members may bring guests into a project they can share, if the workspace allows it. */
async function requireMayInvite(ctx, { role, project }) {
  if (isAdmin(ctx.membership)) return;
  if (ctx.membership.role !== 'member' || !ctx.permGuests || role !== 'guest' || !project) throw forbidden();
}

/* An invitation that this person could have sent. */
export async function findInvite(ctx, memberId) {
  const [found] = await findMembers(ctx, [memberId], { invited: true });
  if (found.status !== 'invited') throw missing('invitation');
  if (isAdmin(ctx.membership)) return found;
  const rows = await ctx.db.select().from(projectMember).where(eq(projectMember.memberId, memberId));
  const projects = await ctx.db
    .select({ project, perm: projectMember.perm })
    .from(project)
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, ctx.membership.memberId)))
    .where(
      inList(
        project.id,
        rows.map(r => r.projectId),
      ),
    );
  const shares = projects.some(p => effectivePerm(ctx.membership, p.project, p.perm) === 'full');
  await requireMayInvite(ctx, { role: found.role, project: shares });
  return found;
}

/* Someone whose place in the workspace an admin may change. */
async function findChangeable(ctx, memberId) {
  requireAdmin(ctx);
  const [found] = await findMembers(ctx, [memberId], { invited: true });
  if (found.id === ctx.membership.memberId && found.role !== 'owner') throw invalid("You can't do this to yourself.");
  if (found.role === 'owner') throw invalid("The owner can't be changed or removed.");
  return found;
}

/* Every project this person leads, also archived and deleted ones, which can come back. */
const ledBy = (ctx, memberId) =>
  ctx.db
    .select({ project, perm: projectMember.perm })
    .from(project)
    .leftJoin(projectMember, and(eq(projectMember.projectId, project.id), eq(projectMember.memberId, ctx.membership.memberId)))
    .where(and(eq(project.workspaceId, ctx.membership.id), eq(project.leadId, memberId)));
function takeOver(ctx, projects) {
  for (const { project: p } of projects) {
    addToProject(ctx, p.id, ctx.membership.memberId, 'full');
    setProject(ctx, p.id, { leadId: ctx.membership.memberId });
  }
}

export const memberCommands = {
  'member.invite': {
    payload: z.strictObject({
      people: z
        .array(z.strictObject({ id, email }))
        .min(1, 'Enter a valid email address')
        .max(LIMITS.invites, `Invite at most ${LIMITS.invites} people at a time`)
        .refine(people => once(people.map(p => p.email)), 'An email can only be in the list once.'),
      role,
      team: id.optional(),
      project: id.optional(),
      perm: oneOf(LEVELS, 'Choose what they may do').optional(),
    }),
    async run(ctx, { people, role, team: teamId, project: projectId, perm = 'comment' }) {
      await requireMayInvite(ctx, { role, project: projectId });
      if (projectId) await findProject(ctx, projectId, 'full');
      requireRoom(role, projectId ? perm : 'view');
      if (teamId && role === 'guest') throw invalid("Guests can't be in a team.");
      if (teamId) await findTeam(ctx, teamId);

      const inWorkspace = eq(member.workspaceId, ctx.membership.id);
      const emails = people.map(p => p.email);
      const known = await ctx.db
        .select()
        .from(member)
        .where(and(inWorkspace, inList(member.email, emails)));
      const here = known.find(m => m.status !== 'removed');
      if (here) throw invalid(here.status === 'active' ? `${here.email} is already in this workspace.` : `${here.email} was already invited.`);
      if (known.some(m => sentAt(m) > ctx.now - MINUTE)) throw invalid('You just sent this one. Wait a minute and try again.');
      await requireRoomFor(ctx, people.length);

      const inviter = await nameOf(ctx);
      // A millisecond apart, so that the list keeps the order they were typed in.
      for (const p of people) {
        const { token, hash, expiresAt } = await newInvite(ctx.now);
        // Someone who comes back keeps their old id and name, for what they did before.
        const before = known.find(m => m.email === p.email);
        const name = before?.name ?? p.email.split('@')[0].slice(0, 80);
        const values = { name, role, teamId: teamId ?? null, status: 'invited', inviteTokenHash: hash, inviteExpiresAt: expiresAt };
        const memberId = before?.id ?? p.id;
        ctx.write(
          before
            ? ctx.db
                .update(member)
                .set({ ...values, userId: null, title: null, color: null, tz: null, lastSeenAt: null })
                .where(eq(member.id, memberId))
            : ctx.db.insert(member).values({ ...values, id: memberId, workspaceId: ctx.membership.id, email: p.email, createdAt: ctx.now + people.indexOf(p) }),
        );
        if (projectId) addToProject(ctx, projectId, memberId, perm);
        mailInvite(ctx, { name, email: p.email, inviter, token });
      }
      ctx.changed('people', ctx.membership.id);
      if (projectId) setProject(ctx, projectId, {});
    },
  },

  'member.resendInvite': {
    payload: z.strictObject({ id }),
    async run(ctx, { id: memberId }) {
      const m = await findInvite(ctx, memberId);
      if (sentAt(m) > ctx.now - MINUTE) throw invalid('You just sent this one. Wait a minute and try again.');
      await requireRoomFor(ctx, 1);
      mailInvite(ctx, { ...m, inviter: await nameOf(ctx), token: await renewInvite(ctx, memberId) });
    },
  },

  'member.setRole': {
    payload: z.strictObject({ id, role }),
    async run(ctx, { id: memberId, role }) {
      const m = await findChangeable(ctx, memberId);
      if (m.role === role) return;
      const values = { role };
      if (role === 'guest') {
        const led = await ledBy(ctx, memberId);
        const first = led.find(p => p.project.deletedAt == null);
        if (first) {
          const visible = effectivePerm(ctx.membership, first.project, first.perm);
          throw invalid(`Choose another lead for ${visible ? first.project.name : 'a private project'} first.`);
        }
        takeOver(ctx, led);
        Object.assign(values, { teamId: null, teamBefore: m.teamId });
        const tooMuch = and(eq(projectMember.memberId, memberId), inArray(projectMember.perm, ['edit', 'full']));
        for (const { projectId } of await ctx.db.select().from(projectMember).where(tooMuch)) ctx.changed('project', projectId, { projectId });
        ctx.write(ctx.db.update(projectMember).set({ perm: 'comment', permBefore: projectMember.perm }).where(tooMuch));
      } else if (m.role === 'guest') {
        const [before] = m.teamBefore ? await ctx.db.select().from(team).where(eq(team.id, m.teamBefore)) : [];
        Object.assign(values, { teamId: before?.id ?? null, teamBefore: null });
        const less = and(eq(projectMember.memberId, memberId), isNotNull(projectMember.permBefore));
        for (const { projectId } of await ctx.db.select().from(projectMember).where(less)) ctx.changed('project', projectId, { projectId });
        ctx.write(ctx.db.update(projectMember).set({ perm: projectMember.permBefore, permBefore: null }).where(less));
      }
      setMember(ctx, memberId, values);
      await releaseTasks(ctx, { memberIds: [memberId] }, then => ({ ...then, role }));
      ctx.changed('workspace', ctx.membership.id, { op: 'resync', only: memberId });
      // The browser connects again on its own, and then as someone with the new role.
      ctx.after(async () => disconnectMember(ctx.env, ctx.membership.id, memberId, { ended: false }));
    },
  },

  'member.updateProfile': {
    payload: z.strictObject({
      patch: patchOf({
        title: longText(LIMITS.name)
          .trim()
          .transform(t => t || null),
        color: hexColor,
      }),
    }),
    run: async (ctx, { patch }) => setMember(ctx, ctx.membership.memberId, patch),
  },

  'member.remove': {
    payload: z.strictObject({ id }),
    async run(ctx, { id: memberId }) {
      await findChangeable(ctx, memberId);
      const led = await ledBy(ctx, memberId);
      const inProjects = await ctx.db
        .select()
        .from(projectMember)
        .where(and(eq(projectMember.memberId, memberId), ne(projectMember.memberId, ctx.membership.memberId)));
      await releaseTasks(ctx, { memberIds: [memberId] }, () => null);
      ctx.write(...[projectMember, projectOrder, favorite, notification].map(table => ctx.db.delete(table).where(eq(table.memberId, memberId))));
      for (const { projectId } of inProjects) ctx.changed('project', projectId, { projectId });
      takeOver(ctx, led);
      if (led.length) reload(ctx, led[0].project.id, ctx.membership.memberId);
      // The time of the invitation stays, because it counts for the number of emails in a day.
      setMember(ctx, memberId, { status: 'removed', userId: null, teamId: null, teamBefore: null, inviteTokenHash: null });
      ctx.after(async () => disconnectMember(ctx.env, ctx.membership.id, memberId, { ended: true }));
    },
  },
};
