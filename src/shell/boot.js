/* ---------- starting the app, and what shows until it has data ---------- */
import { LOST_FILE } from '../core/constants.js';
import { routeReady } from '../core/features.js';
import { D, S, canSee, proj } from '../core/store.js';
import { toast } from '../ui/toast.js';
import { page404, stateFailed } from '../pages/errors.js';
import { acceptInvite, googleProblem, previewInvite } from '../sync/account.js';
import { asksToSignIn, keepRequest, keptRequest, loadRequest, restartUrl, takeRequest } from '../sync/connections.js';
import { rescueDrafts } from '../ui/drafts.js';
import { live } from '../sync/live.js';
import { loadSession } from '../sync/session.js';
import { loginPath, linkTo, nextPath, pageAt, replaceAddress } from './address.js';
import { render, showPage } from './render.js';
import { parsePath } from './routes.js';
import { skeleton } from './skeletons.js';

const noMessages = () => ({ errors: {}, notice: null, linkFailed: false, devices: null, apps: null, tfa: null });

/* What an invitation link is about. "failed" when it doesn't work anymore, null when the server couldn't be asked. */
async function loadInvite(token) {
  try {
    return { ...(await previewInvite(token)), token };
  } catch (err) {
    return err.code === 'INVITE_INVALID' ? { token, failed: true } : null;
  }
}

/* What to do at /connect. show: what the page is about, again: the address that starts the request again. Someone who
   still has to sign in gets neither, and null means that the server couldn't be asked. */
async function openRequest(search, guest) {
  const arrived = restartUrl(search) !== null;
  const request = arrived ? search : keptRequest();
  if (!request) return { show: { expired: true } };
  if (guest) {
    keepRequest(request);
    return {};
  }
  try {
    const show = await loadRequest(request);
    if (!show) return { show: { expired: true } };
    // After signing in the server has to sign the request again, because the old signature may be too old by now.
    return arrived && !asksToSignIn(request) ? { show } : { again: restartUrl(request) };
  } catch {
    return null;
  }
}

/* A link to a file opens it on top of the files of its project, also after it moved to another one. */
function openLinkedFile(id) {
  const f = D().files.find(f => f.id === id);
  if (f) {
    Object.assign(S.ui, { route: 'project', params: { id: f.project, tab: 'files' }, modals: [{ type: 'filePreview', id }] });
    replaceAddress(linkTo('project', S.ui.params));
  } else if (S.ui.route === 'project' && canSee(proj(S.ui.params.id))) toast(LOST_FILE, { kind: 'info' });
}

let newest = 0;
/* Loads the session and shows what the address asks for: a page, onboarding, sign-in, or an error page. */
export async function start() {
  const call = ++newest;
  S.ui.boot = 'loading';
  render();
  const here = parsePath(location.pathname);
  // Someone who just signed in continues where they wanted to go.
  const connecting = here.auth === 'connect';
  const next = connecting ? '/connect' : here.auth && !['onboarding', 'invite'].includes(here.auth) ? nextPath() : null;
  const path = next?.split(/[?#]/)[0] ?? location.pathname;
  const target = next ? parsePath(path) : here;
  const file = new URLSearchParams(next ? next.split('#')[0].split('?')[1] : location.search).get('file');
  const result = await loadSession(target.slug);
  if (result === 'stale') return result;
  live.watch(D()?.ws.url ?? null);
  // Someone who was removed ends up here.
  if (target.slug && ['ready', 'missing'].includes(result)) rescueDrafts(target.slug);

  const invited = target.auth === 'invite' && result !== 'error';
  const invite = invited ? await loadInvite(target.params.token) : null;
  if (call !== newest) return 'stale';
  if (invite?.state === 'joined') {
    const accepted = await acceptInvite(invite.token).catch(() => null);
    if (call !== newest) return 'stale';
    if (accepted) {
      replaceAddress(`/${accepted.slug}`);
      return start();
    }
  }
  const guest = result === 'guest';
  const asked = target.auth === 'connect' && result !== 'error' && (!guest || connecting);
  const request = asked ? await openRequest(connecting ? location.search : '', guest) : {};
  if (call !== newest) return 'stale';
  // It is about to be answered, or it can't be.
  if (request?.again || request?.show) takeRequest();
  if (request?.again) {
    location.replace(request.again);
    return result;
  }
  S.ui.invite = invite;
  S.ui.connect = request?.show ?? null;
  if (invite?.email) S.ui.af.email = invite.email;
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
  // Someone who still has to sign in only sees the invitation when they open its own address.
  if (invited && (result !== 'guest' || here.auth === 'invite')) {
    if (invite) S.ui.auth = 'invite';
    else S.ui.boot = 'error';
    replaceAddress(path);
    render();
    return result;
  }
  if (!request || request.show) {
    if (request) S.ui.auth = 'connect';
    else S.ui.boot = 'error';
    if (!connecting) replaceAddress(path);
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
    if (file) openLinkedFile(file);
  } else if (result === 'guest') {
    let screen = here.auth && !['onboarding', 'connect'].includes(here.auth) ? here.auth : 'login';
    if (screen === 'verify' && failed) S.ui.linkFailed = true;
    else if (screen === 'verify' && query.has('done')) {
      screen = 'login';
      S.ui.notice = 'verified';
    } else if (failed) S.ui.errors = { form: googleProblem(failed) };
    S.ui.auth = screen;
    replaceAddress(loginPath(screen, here.slug ? path + (file ? `?file=${encodeURIComponent(file)}` : '') : next));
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
  } else if (ready && here.auth && !['invite', 'connect'].includes(here.auth) && (!S.data || here.auth === 'onboarding')) {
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
