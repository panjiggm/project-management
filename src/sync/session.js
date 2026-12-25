/* ---------- loading the signed-in person and their workspace ---------- */
import { ROLES } from '../core/constants.js';
import { DEFAULT_PREFS, S, openViews } from '../core/store.js';
import { api } from './api.js';
import { trackPrefs } from './prefs.js';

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

/* S.data for a workspace. Projects and tasks arrive in phase 2, so those lists start empty. */
export const emptyData = ({ workspace, members, workspaces, notifPrefs }) => ({
  ws: toWorkspace(workspace),
  workspaces: workspaces.map(toWorkspace),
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
  teams: [],
  projects: [],
  tasks: [],
  comments: [],
  activity: [],
  notifs: [],
  files: [],
  events: [],
  projOrder: [],
  savedViews: [],
  recentSearches: [],
  sessions: [],
  invoices: [],
  tfa: false,
  notifPrefs: { ...NOTIF_DEFAULTS, ...notifPrefs },
});

function setPerson(me) {
  S.data = null;
  S.prefs = { ...DEFAULT_PREFS, ...me?.prefs, name: me?.user.name ?? '' };
  trackPrefs(me ? S.prefs : null);
  openViews(null);
}

/* Fills S for whoever is signed in. Without a slug, or with one they can't open, their first workspace is used. */
export async function loadSession(slug) {
  try {
    const me = await api('/api/me');
    const chosen = me.workspaces.find(w => w.slug === slug) ?? me.workspaces[0];
    const opened = chosen && (await api(`/api/w/${chosen.slug}`));
    setPerson(me);
    if (!opened) return 'onboarding';
    S.data = emptyData({ ...opened, workspaces: me.workspaces, notifPrefs: me.notifPrefs });
    S.prefs.title = S.data.members.find(m => m.id === S.data.me)?.title ?? '';
    openViews(`${me.user.id}:${chosen.id}`);
    return 'ready';
  } catch (err) {
    if (err.status !== 401) return 'error';
    setPerson(null);
    return 'guest';
  }
}
