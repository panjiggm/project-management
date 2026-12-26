/* ---------- S.data, made from what the server sends ---------- */
import { PCOLORS, ROLES } from '../core/constants.js';

const NOTIF_DEFAULTS = {
  email_mention: true,
  email_assign: true,
  email_digest: true,
  email_comment: false,
  push_mention: true,
  push_assign: true,
  push_comment: true,
  push_due: true,
  mention_all: true,
  assign_self: true,
};
const roleName = role => ROLES.find(r => r.toLowerCase() === role);
export const toWorkspace = ({ id, name, slug, color, permCreate, permGuests }) => ({ id, name, url: slug, c: color, plan: 'Free', permCreate, permGuests });
/* Everyone, and only the people who are still here. Of someone who left there is no more than a name. */
export const toPeople = list => {
  const people = list.map(m => ({
    id: m.id,
    name: m.name,
    email: m.email ?? '',
    role: roleName(m.role),
    team: m.team ?? '',
    title: m.title ?? '',
    c: m.color ?? '#6B7280',
    status: m.status,
    lastSeen: m.lastSeenAt ?? null,
    tz: m.tz ?? '—',
    inviteExpiresAt: m.inviteExpiresAt ?? null,
  }));
  return { people, members: people.filter(m => m.status !== 'removed') };
};
export const toTeams = list => list.map(team => ({ ...team, c: PCOLORS[team.color] ?? PCOLORS.slate }));
/* Of a project that this person may not open the server only sends the name, the looks and the lead. */
const LOCKED = { status: 'planning', team: '', start: null, due: null, fav: false, desc: '', archived: false, archivedAt: null, access: 'private', perm: null };
export const lockedProject = p => ({ ...LOCKED, members: [], perms: {}, milestones: [], updatedAt: 0, ...p });
export const toProject = p => (p.locked ? lockedProject(p) : p);

/* The parts that come with the workspace itself. They are replaced when it is loaded again. */
const LISTS = ['tasks', 'comments', 'savedViews', 'activity', 'projOrder'];
export const contentsOf = ({ workspace, members, teams = [], projects = [], notifications = [], ...more }) => ({
  ws: toWorkspace(workspace),
  me: workspace.memberId,
  ...toPeople(members),
  teams: toTeams(teams),
  projects: projects.map(toProject),
  notifs: notifications,
  ...Object.fromEntries(LISTS.map(list => [list, more[list] ?? []])),
});

/* All of S.data. Files arrive in a later phase, so that list stays empty. */
export const workspaceData = ({ workspaces, notifPrefs, ...opened }) => ({
  ...contentsOf(opened),
  workspaces: workspaces.map(toWorkspace),
  files: [],
  events: [],
  sessions: [],
  invoices: [],
  tfa: false,
  notifPrefs: { ...NOTIF_DEFAULTS, ...notifPrefs },
});
