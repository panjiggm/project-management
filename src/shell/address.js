/* ---------- the browser's address and history ---------- */
import { D, S, lockedProjects, proj } from '../core/store.js';
import { parsePath, pathFor, safeNext } from './routes.js';

/* Links name a project by its key. The app itself uses its id. */
const forLink = (route, { id, key, ...rest }) => (route === 'project' ? { key: proj(id)?.key ?? key, ...rest } : { id, key, ...rest });
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
/* A task keeps answering to the keys it had in other projects, unless another task has that key now. */
const taskAt = key => D().tasks.find(t => same(t.key, key)) ?? D().tasks.find(t => t.oldKeys?.some(k => same(k, key)));
/* What to show at an address. A task opens on top of its project. */
export function pageAt({ route, params }) {
  if (route === 'task') {
    const t = taskAt(params.key);
    if (t) return { route: 'project', params: { id: t.project, tab: S.prefs.defaultTab || 'board' }, drawer: t.id };
    // The server doesn't tell whether there is such a task in a closed project, but they can ask to be let in.
    const closed = lockedProjects().find(p => same(p.key, params.key.replace(/-\d+$/, '')));
    return closed ? { route: 'project', params: { id: closed.id, tab: 'board' } } : { route: 'notfound', params: {} };
  }
  if (route !== 'project') return { route, params };
  const { key, tab = 'board' } = params;
  const p = D().projects.find(x => same(x.key, key));
  return { route, params: p ? { id: p.id, tab } : { key, tab } };
}
export const linkTo = (route, params = {}) => pathFor(D().ws.url, route, forLink(route, params));

export const nextPath = () => safeNext(new URLSearchParams(location.search).get('next'));
export const loginPath = (screen, next) => `/${screen}${next ? `?next=${encodeURIComponent(next)}` : ''}`;

/* Where an email or Google sends someone back to. The login server only accepts plain characters, and "*" isn't one. */
export function returnTo(screen, flags = {}) {
  const query = new URLSearchParams(flags);
  const next = nextPath();
  if (next) query.set('next', next);
  return `/${screen}${query.size ? `?${query}` : ''}`.replaceAll('*', '%2A');
}

export const replaceAddress = path => {
  if (path !== location.pathname + location.search) history.replaceState(history.state, '', path);
};
/* "n" counts the steps taken inside the app, so Back never leaves it by surprise. */
export const pushAddress = path => {
  if (path !== location.pathname + location.search) history.pushState({ n: (history.state?.n ?? 0) + 1 }, '', path);
};

/* The address of a task lasts as long as the task is open. After that it becomes the address of the page behind it. */
export function leaveTaskAddress() {
  const { route, params } = parsePath(location.pathname);
  if (route === 'task' && S.ui.route === 'project' && taskAt(params.key)?.id !== S.ui.drawer) replaceAddress(linkTo('project', S.ui.params));
}

/* These screens have no address of their own, because they only make sense right after another one. */
const SCREEN_AT = { 'forgot-sent': 'forgot', 'reset-done': 'login', code: 'login' };
export function setAuth(screen) {
  const here = parsePath(location.pathname);
  // Also for an invitation that doesn't work: after signing in it may turn out that this person already used it.
  const next = ['invite', 'connect'].includes(here.auth) ? location.pathname : here.auth && nextPath();
  S.ui.auth = screen;
  pushAddress(loginPath(SCREEN_AT[screen] ?? screen, next));
}
