/* ---------- S.data, made from what the server sends ---------- */
import { ROLES } from '../core/constants.js';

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
const toWorkspace = ({ id, name, slug, color }) => ({ id, name, url: slug, c: color, plan: 'Free' });

/* The parts that come with the workspace itself. They are replaced when it is loaded again. */
export const contentsOf = ({ workspace, members, projects = [], tasks = [], savedViews = [], activity = [], projOrder = [] }) => ({
  ws: toWorkspace(workspace),
  me: workspace.memberId,
  members: members
    .filter(m => m.status !== 'removed')
    .map(m => ({
      id: m.id,
      name: m.name,
      email: m.email,
      role: roleName(m.role),
      team: '',
      title: m.title ?? '',
      c: m.color ?? '#6B7280',
      status: m.status,
      last: m.id === workspace.memberId ? 0 : null,
      tz: m.tz ?? '—',
    })),
  projects,
  tasks,
  savedViews,
  activity,
  projOrder,
});

/* All of S.data. Comments, notifications, files and teams arrive in later phases, so those lists stay empty. */
export const workspaceData = ({ workspaces, notifPrefs, ...opened }) => ({
  ...contentsOf(opened),
  workspaces: workspaces.map(toWorkspace),
  teams: [],
  comments: [],
  notifs: [],
  files: [],
  events: [],
  sessions: [],
  invoices: [],
  tfa: false,
  notifPrefs: { ...NOTIF_DEFAULTS, ...notifPrefs },
});
