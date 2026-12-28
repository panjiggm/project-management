import { and, asc, eq, getTableColumns, or, sql } from 'drizzle-orm';
import { user } from '../db/auth-schema.ts';
import { member, team, workspace } from '../db/schema.js';

/* A guest only gets the people who show up in their projects: who works there, and who left something behind.
   A guest can open a project when they are in it, so that is what "mine" says (see effectivePerm in access.js). */
const inMyProjects = ({ memberId }) => {
  const mine = sql`(select p.id from project p join project_member pm on pm.project_id = p.id where pm.member_id = ${memberId} and p.deleted_at is null)`;
  const work = sql`(select id from task where project_id in ${mine} and deleted_at is null)`;
  const talk = sql`(select id from comment where task_id in ${work} and deleted_at is null)`;
  // Not one list with "union", because D1 allows only a few of those in a query.
  return or(
    eq(member.id, memberId),
    sql`${member.id} in (select member_id from project_member where project_id in ${mine})`,
    sql`${member.id} in (select lead_id from project where id in ${mine})`,
    sql`${member.id} in (select assignee_id from task where id in ${work})`,
    sql`${member.id} in (select assignee_id from subtask where task_id in ${work} and deleted_at is null)`,
    sql`${member.id} in (select author_id from comment where id in ${talk})`,
    sql`${member.id} in (select member_id from reaction where comment_id in ${talk})`,
    sql`${member.id} in (select actor_id from activity where project_id in ${mine})`,
  );
};

export const peopleQuery = (db, membership) =>
  db
    .select({ ...getTableColumns(member), photo: user.image })
    .from(member)
    .leftJoin(user, eq(user.id, member.userId))
    .where(and(eq(member.workspaceId, membership.id), membership.role === 'guest' ? inMyProjects(membership) : undefined))
    .orderBy(asc(member.createdAt), asc(member.id));

/* Someone who left keeps their name, because old comments and activity mention it. */
export const shapePeople = (membership, rows) =>
  rows.map(m => {
    const { id, name, color, photo, status } = m;
    if (status === 'removed') return { id, name, color, status };
    if (membership.role === 'guest' && id !== membership.memberId) return { id, name, color, photo, status };
    return {
      id,
      name,
      email: m.email,
      role: m.role,
      team: membership.role === 'guest' ? '' : (m.teamId ?? ''),
      title: m.title,
      color,
      photo,
      tz: m.tz,
      status,
      lastSeenAt: m.lastSeenAt,
      inviteExpiresAt: status === 'invited' ? m.inviteExpiresAt : null,
    };
  });

export const teamQuery = (db, { id }) => db.select().from(team).where(eq(team.workspaceId, id)).orderBy(asc(team.createdAt), asc(team.id));
export const shapeTeams = ({ role }, rows) =>
  role === 'guest' ? [] : rows.map(({ id, name, icon, color, description }) => ({ id, name, icon, color, desc: description }));

export const workspaceQuery = (db, { id }) => db.select().from(workspace).where(eq(workspace.id, id));
/* The workspace, and this person's place in it. */
export const shapeWorkspace = ({ memberId, role }, [{ id, name, slug, color, permCreate, permGuests }]) => ({
  id,
  name,
  slug,
  color,
  memberId,
  role,
  permCreate,
  permGuests,
});
