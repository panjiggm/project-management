/* =====================================================================
   ACTIONS: creating a workspace, for new and existing people
   ===================================================================== */
import { TEMPLATES } from '../../shared/templates.js';
import { slugProblem, toSlug } from '../../shared/slug.js';
import { $, dOff } from '../core/utils.js';
import { S, save } from '../core/store.js';
import { pushAddress, setAuth } from '../shell/address.js';
import { start } from '../shell/boot.js';
import { go, render } from '../shell/render.js';
import { api } from '../sync/api.js';
import { flushPrefs } from '../sync/prefs.js';
import { createWorkspace } from '../sync/session.js';
import { toast } from '../ui/toast.js';
import { A, EMAIL_RE, IN, newId } from './actions.js';
import { send, showErrors } from './auth.js';
import { addressesIn } from './people.js';

const COLORS = ['#5A67D8', '#23918A', '#C54B78', '#2F2E2A'];
const VIEW_FOR = { marketing: 'timeline', personal: 'list' };
const TEMPLATE_FOR = { product: 'product', design: 'design', marketing: 'mkt', engineering: 'software', personal: 'personal', other: 'blank' };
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
  setTimeout(() => $('.auth input, .auth textarea')?.focus(), 20);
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
  const created = await send('onb-next', async () => {
    try {
      o.me = (await createWorkspace({ name: o.ws.trim(), slug: o.url, color })).workspace.memberId;
    } catch (err) {
      if (err.code === 'SLUG_TAKEN') S.ui.onb = 1;
      throw err;
    }
  });
  if (!created) return;
  if (first || o.teamPicked) {
    S.prefs.defaultTab = TAB_OF[o.team];
    save();
  }
  // From here on a refresh opens the new workspace.
  pushAddress(`/${o.url}`);
  // The ids stay the same when it is sent again, so there is never a second project.
  Object.assign(o, { project: '', tmpl: TEMPLATE_FOR[o.use], projectId: newId(), commandId: newId(), emails: '', invited: {} });
  showStep(3);
};
IN.onbProject = el => (S.ui.onbData.project = el.value);
A.onbSkip = () => showStep(S.ui.onb + 1);
A.onbProject = async () => {
  const o = S.ui.onbData;
  const name = o.project.trim();
  if (!name) return showErrors({ project: 'Give the project a name' });
  const { id: template, icon } = TEMPLATES.find(t => t.id === o.tmpl);
  const payload = {
    id: o.projectId,
    name,
    desc: '',
    icon: icon === 'file' ? 'folder' : icon,
    color: 'indigo',
    lead: o.me,
    start: dOff(0),
    due: dOff(30),
    template,
  };
  const body = { id: o.commandId, type: 'project.create', payload };
  const made = await send('onb-next', () => api(`/api/w/${o.url}/commands`, { method: 'POST', body }));
  if (made && S.ui.onb === 3) showStep(4); // unless they skipped ahead
};
IN.onbEmails = el => (S.ui.onbData.emails = el.value);
A.onbInvite = async () => {
  const o = S.ui.onbData;
  const emails = addressesIn(o.emails);
  const bad = emails.find(e => !EMAIL_RE.test(e));
  if (!emails.length) return showErrors({ invite: 'Enter at least one email address' });
  if (bad) return showErrors({ invite: `${bad} isn't a valid email address` });
  // The same list keeps its ids when it is sent again, so nobody is invited twice.
  const key = emails.join();
  o.invited[key] ??= { id: newId(), type: 'member.invite', payload: { role: 'member', people: emails.map(email => ({ id: newId(), email })) } };
  let unsent = [];
  const sent = await send('onb-next', async () => {
    ({ unsent = [] } = await api(`/api/w/${o.url}/commands`, { method: 'POST', body: o.invited[key] }));
  });
  if (!sent) return;
  if (S.ui.onb === 4) showStep(5);
  if (unsent.length)
    toast(`Invited, but the email to ${unsent.join(', ')} couldn't be sent. Copy their link from the Members page.`, { kind: 'err', ms: 10_000 });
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
