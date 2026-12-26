/* ---------- starting the app, and what shows until it has data ---------- */
import { routeReady } from '../core/features.js';
import { D, S } from '../core/store.js';
import { page404, stateFailed } from '../pages/errors.js';
import { googleProblem } from '../sync/account.js';
import { live } from '../sync/live.js';
import { loadSession } from '../sync/session.js';
import { loginPath, linkTo, nextPath, pageAt, replaceAddress } from './address.js';
import { render, showPage } from './render.js';
import { parsePath } from './routes.js';
import { skeleton } from './skeletons.js';

const noMessages = () => ({ errors: {}, notice: null, linkFailed: false, devices: null });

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
  live.watch(D()?.ws.url ?? null);

  S.ui.boot = result === 'error' || result === 'missing' ? result : 'ready';
  Object.assign(S.ui, { auth: null, ...noMessages() });
  const query = new URLSearchParams(location.search);
  const failed = query.get('error');
  if (here.auth === 'reset' && S.ui.boot === 'ready' && (result === 'guest' || query.has('token') || failed)) {
    // The link in a reset email also has to work for someone who is still signed in.
    Object.assign(S.ui, { auth: 'reset', linkFailed: !query.get('token') });
    if (S.ui.linkFailed) replaceAddress('/reset');
    render();
    return result;
  }
  if (result === 'missing') replaceAddress(path);
  if (result === 'onboarding' || (result === 'ready' && here.auth === 'onboarding')) {
    S.ui.auth = 'onboarding';
    replaceAddress('/onboarding');
  } else if (result === 'ready') {
    const { route, params, drawer = null } = pageAt(target.slug ? target : { route: routeReady(S.prefs.home) ? S.prefs.home : 'home', params: {} });
    Object.assign(S.ui, { route, params, drawer, drawerFull: !!drawer && S.prefs.openTasks === 'full' });
    replaceAddress(target.slug ? path : linkTo(route, params));
  } else if (result === 'guest') {
    let screen = here.auth && here.auth !== 'onboarding' ? here.auth : 'login';
    if (screen === 'verify' && failed) S.ui.linkFailed = true;
    else if (screen === 'verify' && query.has('done')) {
      screen = 'login';
      S.ui.notice = 'verified';
    } else if (failed) S.ui.errors = { form: googleProblem(failed) };
    S.ui.auth = screen;
    replaceAddress(loginPath(screen, here.slug ? path : next));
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
    const { route, params, drawer = null } = pageAt(here);
    Object.assign(S.ui, { drawer, drawerFull: !!drawer && S.prefs.openTasks === 'full' });
    showPage(route, params, { keepDrawer: true });
  } else if (ready && here.auth && (!S.data || here.auth === 'onboarding')) {
    Object.assign(S.ui, { auth: here.auth, ...noMessages() });
    if (here.auth === 'reset') S.ui.linkFailed = !new URLSearchParams(location.search).get('token');
    render();
  } else start();
}

export const renderBoot = () => {
  if (S.ui.boot === 'loading')
    return `<div class="shell"><div class="side"></div><main class="main" id="main"><div class="content">${skeleton()}</div></main></div>`;
  return `<main class="main" id="main" style="height:100%">${S.ui.boot === 'missing' ? page404(true) : stateFailed(true)}</main>`;
};
