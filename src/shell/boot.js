/* ---------- starting the app, and what shows until it has data ---------- */
import { D, S } from '../core/store.js';
import { page404, stateFailed } from '../pages/errors.js';
import { loadSession } from '../sync/session.js';
import { loginPath, linkTo, nextPath, pageAt, replaceAddress } from './address.js';
import { render, showPage } from './render.js';
import { parsePath } from './routes.js';
import { skeleton } from './skeletons.js';

/* Loads the session and shows what the address asks for: a page, onboarding, sign-in, or an error page. */
export async function start() {
  S.ui.boot = 'loading';
  render();
  const here = parsePath(location.pathname);
  // Someone who just signed in continues where they wanted to go.
  const next = here.auth && here.auth !== 'onboarding' ? nextPath() : null;
  const path = next?.split(/[?#]/)[0] ?? location.pathname;
  const target = next ? parsePath(path) : here;
  const result = await loadSession(target.slug);
  if (result === 'stale') return result;

  S.ui.boot = result === 'error' || result === 'missing' ? result : 'ready';
  S.ui.auth = null;
  if (result === 'missing') replaceAddress(path);
  if (result === 'onboarding' || (result === 'ready' && here.auth === 'onboarding')) {
    S.ui.auth = 'onboarding';
    replaceAddress('/onboarding');
  } else if (result === 'ready') {
    const { route, params } = pageAt(target.slug ? target : { route: S.prefs.home, params: {} });
    Object.assign(S.ui, { route, params });
    replaceAddress(target.slug ? path : linkTo(route, params));
  } else if (result === 'guest') {
    const screen = here.auth && here.auth !== 'onboarding' ? here.auth : 'login';
    S.ui.auth = screen;
    if (screen !== here.auth) replaceAddress(loginPath(screen, here.slug && path));
  }
  render();
  return result;
}

/* Back and Forward: the address has already changed, so follow it. */
export function openAddress() {
  const here = parsePath(location.pathname);
  const ready = S.ui.boot === 'ready';
  if (ready && S.data && here.slug === D().ws.url) {
    Object.assign(S.ui, { auth: null, palette: null, modals: [], drawer: null });
    const { route, params } = pageAt(here);
    showPage(route, params);
  } else if (ready && here.auth && (!S.data || here.auth === 'onboarding')) {
    S.ui.auth = here.auth;
    S.ui.errors = {};
    render();
  } else start();
}

export const renderBoot = () => {
  if (S.ui.boot === 'loading')
    return `<div class="shell"><div class="side"></div><main class="main" id="main"><div class="content">${skeleton()}</div></main></div>`;
  return `<main class="main" id="main" style="height:100%">${S.ui.boot === 'missing' ? page404(true) : stateFailed(true)}</main>`;
};
