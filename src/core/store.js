/* ---------- store ---------- */
import { TODAY, diffD, iso, parse } from './utils.js';
import { PCOLORS } from './constants.js';
import { atLeast } from '../../shared/perms.js';
import { notForGuests } from './features.js';
import { syncPrefs } from '../sync/prefs.js';

export const DEFAULT_PREFS = {
  theme: 'system',
  accent: 'indigo',
  side: 'comfortable',
  density: 'comfortable',
  weekStart: 1,
  dateFmt: 'MMM d',
  lang: 'English (US)',
  tz: '(GMT-07:00) Pacific Time',
  motion: 'system',
  home: 'home',
  openTasks: 'drawer',
  name: '',
  title: '',
};
export const S = {
  email: null, // of whoever is signed in
  twoFactor: false, // whether they need a code to sign in
  data: null, // filled by loadSession; stays null while nobody is signed in
  prefs: { ...DEFAULT_PREFS },
  views: {},
  recent: [], // searches
  ui: {
    boot: 'loading',
    fx: {},
    auth: null,
    af: { email: '', name: '' }, // typed on one sign-in screen, shown on the next
    notice: null, // 'verified' after someone opened the link in their email
    linkFailed: false, // the link from an email was wrong, used or too old
    providers: null,
    devices: null, // see src/sync/devices.js
    apps: null, // see src/sync/connections.js
    tfa: null, // see src/pages/two-factor.js
    onb: 0,
    onbData: { use: 'product', team: 'kanban', ws: '', url: '' },
    route: 'home',
    params: {},
    collapsed: false,
    mnav: false,
    expanded: {},
    drawer: null,
    drawerFull: false,
    drawerTab: 'comments',
    modals: [],
    pop: null,
    palette: null,
    loading: false,
    saving: 'ok', // or 'offline' or 'server', while changes can't be saved
    sel: new Set(),
    asked: new Set(), // closed projects this person asked to be let into
    online: new Set(), // members with this workspace open; empty while we aren't connected ourselves
    composer: null,
    editCell: null,
    openTasks: {},
    collapsedGroups: {},
    calDate: iso(TODAY),
    calMode: 'month',
    tlZoom: 'week',
    tlGroup: 'status',
    fileView: 'grid',
    projView: 'grid',
    homeTab: 'upcoming',
    inboxCat: 'all',
    inboxUnread: false,
    inboxSel: null,
    notifFilter: 'all',
    settings: 'appearance',
    searchQ: '',
    searchCat: 'all',
    myView: 'list',
    membersTab: 'members',
    collapsedCols: {},
    errors: {},
    drafts: {},
  },
};

export const isOnline = id => S.ui.online.has(id);

/* View settings belong to this device, so they stay in the browser, separately for each person and workspace. */
let viewsKey = null;
export function openViews(id) {
  viewsKey = id && `projects.v3:${id}`;
  let kept = null;
  try {
    kept = viewsKey && JSON.parse(localStorage.getItem(viewsKey));
  } catch {
    /* storage blocked or corrupt: start with the defaults */
  }
  S.views = kept?.views || {};
  S.recent = kept?.recent || [];
  S.ui.collapsed = !!kept?.collapsed;
}
let saveTimer;
export function save() {
  syncPrefs(S.prefs);
  clearTimeout(saveTimer);
  const key = viewsKey;
  if (!key) return;
  saveTimer = setTimeout(() => {
    if (key !== viewsKey) return;
    try {
      localStorage.setItem(key, JSON.stringify({ views: S.views, collapsed: S.ui.collapsed, recent: S.recent }));
    } catch {
      /* storage full or blocked: keep working in memory */
    }
  }, 150);
}

/* ---------- lookups ---------- */
export const D = () => S.data;
export const me = () => D().members.find(m => m.id === D().me);
/* Also finds someone who left, because what they did keeps their name. Lists and choices use D().members. */
export const mem = id => D().people.find(m => m.id === id);
export const proj = id => D().projects.find(p => p.id === id);
export const task = id => D().tasks.find(t => t.id === id);
export const pColor = p => PCOLORS[p?.color] || PCOLORS.slate;
export const visibleProjects = () =>
  D()
    .projOrder.map(proj)
    .filter(Boolean)
    .filter(p => !p.archived);
/* Of a private project that someone isn't in, the server only sends the name and the lead. */
export const canSee = p => Boolean(p) && !p.locked;
export const lockedProjects = () => D().projects.filter(p => p.locked);

/* ---------- what this person may do. The server decides, with the same rules (worker/access.js) ---------- */
export const may = (p, needed) => canSee(p) && atLeast(p.perm, needed);
export const canEditTask = t => Boolean(t) && may(proj(t.project), 'edit');
export const canComment = t => Boolean(t) && may(proj(t.project), 'comment');
export const editableProjects = () => visibleProjects().filter(p => may(p, 'edit'));
/* Without a project: whether there is any that they can add a task to. */
export const canAddTo = id => (id ? may(proj(id), 'edit') : editableProjects().length > 0);
export const isAdmin = () => ['Owner', 'Admin'].includes(me()?.role);
/* Whether to show the way to a page or a settings section. */
export const offered = name => !(me()?.role === 'Guest' && notForGuests.includes(name));
export const canCreateProject = () => isAdmin() || (me()?.role === 'Member' && D().ws.permCreate);
export const canInviteTo = p => may(p, 'full') && (isAdmin() || (me()?.role === 'Member' && D().ws.permGuests));
/* The project that a list of tasks is about: 'p:<project>', 'sv:<saved view>', or a page with tasks of every project. */
export function projectFromKey(key) {
  if (!key) return null;
  if (key.startsWith('p:')) return key.slice(2);
  if (key.startsWith('sv:')) return D().savedViews.find(v => v.id === key.slice(3))?.project;
  return null;
}
/* Who can be given a task there: everybody who can open the project. */
export const assignable = p =>
  D().members.filter(m => m.status !== 'deactivated' && p && (p.members.includes(m.id) || p.lead === m.id || (p.access === 'workspace' && m.role !== 'Guest')));
export const tasksOf = pid => D().tasks.filter(t => t.project === pid && !t.archived);
export const allTasks = () => D().tasks.filter(t => !t.archived && canSee(proj(t.project)));
export const isOver = t => t.due && t.status !== 'done' && diffD(parse(t.due), TODAY) < 0;
export const commentsOf = tid =>
  D()
    .comments.filter(c => c.task === tid)
    .sort((a, b) => a.at - b.at);
export const filesOf = tid =>
  D()
    .files.filter(f => f.task === tid)
    .sort((a, b) => a.at - b.at);
/* Notifications, the newest first. The server sends everything that changed at once, but one about a task that isn't here has nothing to open. */
export const inbox = () =>
  D()
    .notifs.filter(n => (!n.task || task(n.task)) && (!n.project || canSee(proj(n.project))))
    .sort((a, b) => b.at - a.at);
/* When someone last changed the project or one of its tasks. */
export const lastActive = p => Math.max(p.updatedAt, ...tasksOf(p.id).map(t => t.updated));
export function progressOf(pid) {
  const ts = tasksOf(pid);
  if (!ts.length) return 0;
  return Math.round((ts.filter(t => t.status === 'done').length / ts.length) * 100);
}
export function taskProg(t) {
  if (t.status === 'done') return 100;
  if (t.subtasks.length) return Math.round((t.subtasks.filter(s => s.done).length / t.subtasks.length) * 100);
  return { backlog: 0, todo: 5, progress: 45, review: 80 }[t.status] || 0;
}

/* ---------- teams ---------- */
export const NO_TEAM = { id: '', name: 'No team', icon: 'users', c: '#8A867E', desc: '' };
export const teamsList = () => D().teams;
export function team(id) {
  return teamsList().find(t => t.id === id) || null;
}
export const TM = new Proxy({}, { get: (_, k) => team(k) || NO_TEAM });
