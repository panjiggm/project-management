import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { saveChange } from '../commands/engine.js';
import { getDb } from '../db/index.js';
import { member, workspace } from '../db/schema.js';
import { ApiError, readBody } from '../http.js';
import { hashToken } from '../invites.js';
import { currentUser, requireUser } from '../session.js';
import { normalizeEmail } from '../signup.js';

/* The token travels in the body, so that it never shows up in the log of an address. */
const Token = z.strictObject({ token: z.string() });
const invalid = () => new ApiError(404, 'INVITE_INVALID', 'This invitation has expired or was already used. Ask for a new one.');

/* The invitation of this token. "joined" when this person already accepted it, so a second click still works. */
async function findInvitation(c, person) {
  const { token } = await readBody(c, Token).catch(() => {
    throw invalid();
  });
  const hash = await hashToken(token.slice(0, 100));
  const [found] = await getDb(c.env)
    .select({ member, workspace })
    .from(member)
    .innerJoin(workspace, eq(workspace.id, member.workspaceId))
    .where(and(eq(member.inviteTokenHash, hash), isNull(workspace.deletedAt)));
  const m = found?.member;
  if (m?.status === 'invited' && m.inviteExpiresAt > Date.now()) return { ...found, hash, state: 'open' };
  if (m?.status === 'active' && person && m.userId === person.id) return { ...found, hash, state: 'joined' };
  throw invalid();
}

export const invites = new Hono();

invites.post('/preview', async c => {
  const { member: m, workspace: w, state } = await findInvitation(c, await currentUser(c));
  return c.json({ workspace: { name: w.name, color: w.color }, email: m.email, state });
});

invites.post('/accept', requireUser, async c => {
  const person = c.get('user');
  const { member: m, workspace: w, hash, state } = await findInvitation(c, person);
  if (state === 'joined') return c.json({ slug: w.slug });
  if (normalizeEmail(person.email) !== m.email)
    throw new ApiError(403, 'WRONG_ACCOUNT', `This invitation is for ${m.email}. You're signed in as ${person.email}.`);
  await saveChange(
    c.env,
    { workspaceId: w.id, memberId: m.id },
    async ctx => {
      // Read again, because a second click or a new link may have come in between.
      const [now] = await ctx.db.select().from(member).where(eq(member.id, m.id));
      if (now.status === 'active' && now.userId === person.id) return;
      if (now.status !== 'invited' || now.inviteTokenHash !== hash) throw invalid();
      ctx.write(ctx.db.update(member).set({ userId: person.id, name: person.name, status: 'active' }).where(eq(member.id, m.id)));
      ctx.changed('people', w.id);
    },
    { invited: true },
  );
  return c.json({ slug: w.slug });
});
