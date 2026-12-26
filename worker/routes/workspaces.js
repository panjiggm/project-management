import { Hono } from 'hono';
import { z } from 'zod';
import { slugProblem } from '../../shared/slug.js';
import { getDb } from '../db/index.js';
import { member, workspace } from '../db/schema.js';
import { ApiError, readBody } from '../http.js';
import { requireUser } from '../session.js';

const NewWorkspace = z.strictObject({
  name: z.string('Name your workspace').trim().min(1, 'Name your workspace').max(60, 'Use at most 60 characters'),
  slug: z.string('Choose a URL').superRefine((slug, ctx) => {
    const message = slugProblem(slug);
    if (message) ctx.addIssue({ code: 'custom', message });
  }),
  color: z.string().regex(/^#[0-9a-f]{6}$/i, 'Choose a color'),
});

const slugTaken = err => /UNIQUE constraint failed: workspace\.slug/.test(`${err.message} ${err.cause?.message}`);

export const workspaces = new Hono();

workspaces.post('/workspaces', requireUser, async c => {
  const input = await readBody(c, NewWorkspace);
  const person = c.get('user');
  const id = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const db = getDb(c.env);
  try {
    // One transaction: a workspace never exists without its owner.
    await db.batch([
      db.insert(workspace).values({ id, ...input }),
      db.insert(member).values({ id: memberId, workspaceId: id, userId: person.id, email: person.email, name: person.name, role: 'owner', status: 'active' }),
    ]);
  } catch (err) {
    if (slugTaken(err)) throw new ApiError(409, 'SLUG_TAKEN', 'That URL is taken. Try another.');
    throw err;
  }
  return c.json({ workspace: { id, ...input, memberId, role: 'owner' } }, 201);
});
