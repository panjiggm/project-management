/* ---------- starting the app, and what shows until it has data ---------- */
import { S } from '../core/store.js';
import { stateFailed } from '../pages/errors.js';
import { loadSession } from '../sync/session.js';
import { render } from './render.js';
import { skeleton } from './skeletons.js';

let asked; // so trying again opens the same workspace

/* Loads the session and shows the result: the app, onboarding, sign-in, or a page to try again. */
export async function start(slug = asked) {
  asked = slug;
  S.ui.boot = 'loading';
  render();
  const result = await loadSession(slug);
  S.ui.boot = result === 'error' ? 'error' : 'ready';
  if (result === 'ready') {
    S.ui.auth = null;
    S.ui.route ??= S.prefs.home;
  }
  if (result === 'onboarding') S.ui.auth = 'onboarding';
  if (result === 'guest' && (!S.ui.auth || S.ui.auth === 'onboarding')) S.ui.auth = 'login';
  render();
  return result;
}
export const renderBoot = () =>
  S.ui.boot === 'error'
    ? `<main class="main" id="main" style="height:100%">${stateFailed(true)}</main>`
    : `<div class="shell"><div class="side"></div><main class="main" id="main"><div class="content">${skeleton()}</div></main></div>`;
