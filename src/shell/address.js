/* ---------- the browser's address and history ---------- */
import { D, S, proj } from '../core/store.js';
import { parsePath, pathFor, safeNext } from './routes.js';

/* Links name a project by its key. The app itself uses its id. */
const forLink = (route, { id, key, ...rest }) => (route === 'project' ? { key: proj(id)?.key ?? key, ...rest } : { id, key, ...rest });
export function pageAt({ route, params }) {
  if (route !== 'project') return { route, params };
  const { key, tab = 'board' } = params;
  const p = D().projects.find(x => x.key.toLowerCase() === key.toLowerCase());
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

/* Two screens have no address of their own, because they only make sense right after another one. */
const SCREEN_AT = { 'forgot-sent': 'forgot', 'reset-done': 'login' };
export function setAuth(screen) {
  S.ui.auth = screen;
  pushAddress(loginPath(SCREEN_AT[screen] ?? screen, parsePath(location.pathname).auth ? nextPath() : null));
}
