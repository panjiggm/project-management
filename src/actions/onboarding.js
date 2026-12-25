/* =====================================================================
   ACTIONS: creating a workspace, for new and existing people
   ===================================================================== */
import { slugProblem, toSlug } from '../../shared/slug.js';
import { $ } from '../core/utils.js';
import { S, save } from '../core/store.js';
import { pushAddress, setAuth } from '../shell/address.js';
import { start } from '../shell/boot.js';
import { go, render } from '../shell/render.js';
import { flushPrefs } from '../sync/prefs.js';
import { createWorkspace } from '../sync/session.js';
import { toast } from '../ui/toast.js';
import { A, IN } from './actions.js';
import { send, showErrors } from './auth.js';

const COLORS = ['#5A67D8', '#23918A', '#C54B78', '#2F2E2A'];
const VIEW_FOR = { marketing: 'timeline', personal: 'list' };
const TAB_OF = { kanban: 'board', list: 'list', timeline: 'timeline', table: 'table' };

function reset(step) {
  S.ui.onb = step;
  S.ui.onbData = { use: 'product', team: 'kanban', ws: '', url: '' };
  S.ui.errors = {};
}
const showStep = step => {
  S.ui.onb = step;
  S.ui.errors = {};
  render();
  setTimeout(() => $('.auth input')?.focus(), 20);
};

A.newWorkspace = () => {
  S.ui.pop = null;
  reset(1);
  setAuth('onboarding');
  showStep(1);
};
A.onbSet = el => {
  const o = S.ui.onbData;
  const { k, v } = el.dataset;
  o[k] = v;
  if (k === 'team') o.teamPicked = true;
  if (k === 'use' && !o.teamPicked) o.team = VIEW_FOR[v] ?? 'kanban';
  render();
};
/* These two don't render, because replacing an input breaks off typing in Japanese or Chinese. */
IN.onbWs = el => {
  const o = S.ui.onbData;
  o.ws = el.value;
  if (o.urlTouched) return;
  o.url = toSlug(el.value);
  $('#o-url').value = o.url;
};
IN.onbUrl = el => {
  Object.assign(S.ui.onbData, { url: el.value.trim().toLowerCase(), urlTouched: true });
};
A.onbBack = () => showStep(Math.max(0, S.ui.onb - 1));
A.onbNext = () => {
  const o = S.ui.onbData;
  if (S.ui.onb === 1) {
    const e = {};
    if (!o.ws.trim()) e.ws = 'Name your workspace to continue';
    const problem = o.url ? slugProblem(o.url) : 'Choose a URL, like acme-studio';
    if (problem) e.url = problem;
    if (Object.keys(e).length) return showErrors(e);
  }
  showStep(S.ui.onb + 1);
};
A.onbCreate = async () => {
  const o = S.ui.onbData;
  const first = !S.data;
  const color = COLORS[(S.data?.workspaces.length ?? 0) % COLORS.length];
  const created = await send('onb-next', () =>
    createWorkspace({ name: o.ws.trim(), slug: o.url, color }).catch(err => {
      if (err.code === 'SLUG_TAKEN') S.ui.onb = 1;
      throw err;
    }),
  );
  if (!created) return;
  if (first || o.teamPicked) {
    S.prefs.defaultTab = TAB_OF[o.team];
    save();
  }
  // From here on a refresh opens the new workspace.
  pushAddress(`/${o.url}`);
  showStep(3);
};
A.onbOpen = async () => {
  const name = S.ui.onbData.ws.trim();
  await flushPrefs(); // start() reads them back
  if ((await start()) !== 'ready') return;
  reset(0);
  toast(`Welcome to ${name}`);
};
A.onbExit = () => {
  S.ui.auth = null;
  S.ui.errors = {};
  go(S.ui.route || 'home', S.ui.params);
};
