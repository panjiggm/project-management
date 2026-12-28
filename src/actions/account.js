/* =====================================================================
   ACTIONS: the signed-in person's name, password, sessions and connected apps
   ===================================================================== */
import { passwordProblem } from '../../shared/password.js';
import { $ } from '../core/utils.js';
import { S, me } from '../core/store.js';
import { start } from '../shell/boot.js';
import { render } from '../shell/render.js';
import { changePassword, revokeOthers, revokeSession, saveName } from '../sync/account.js';
import { revokeConnection } from '../sync/connections.js';
import { live } from '../sync/live.js';
import { ask } from '../sync/save.js';
import { toast } from '../ui/toast.js';
import { A, confirmDlg } from './actions.js';
import { send, showErrors } from './auth.js';

/* When the session has ended in the meantime, start() asks to sign in again and returns here afterwards.
   The request still failed, so it must never count as done. */
export const sendSignedIn = (buttonId, request) =>
  send(buttonId, () =>
    request().catch(async err => {
      if (err.status === 401 && err.code !== 'INVALID_CODE') await start();
      throw err;
    }),
  );

A.saveProfile = async () => {
  const name = $('#pf-name').value.trim();
  const title = $('#pf-title').value.trim();
  if (!name) return showErrors({ name: 'Enter your name' });
  const saved = await sendSignedIn('pf-save', async () => {
    const { user } = await saveName(name);
    S.prefs.name = user.name;
    me().name = user.name;
    if (title === me().title) return;
    await ask('member.updateProfile', { patch: { title } });
    me().title = title;
  });
  if (!saved || S.ui.auth) return;
  S.ui.errors = {};
  render();
  toast('Profile updated');
};

A.savePassword = async () => {
  const currentPassword = $('#pw-cur').value;
  const newPassword = $('#pw-new').value;
  const e = {};
  if (!currentPassword) e.pwCur = 'Enter your current password';
  const weak = passwordProblem(newPassword);
  if (weak) e.pw = weak;
  if (newPassword !== $('#pw-conf').value) e.pwConf = "Passwords don't match";
  S.ui.pwDone = false;
  if (Object.keys(e).length) return showErrors(e);
  const saved = await sendSignedIn('pw-save', async () => {
    await changePassword({ currentPassword, newPassword });
    live.renew();
  });
  if (!saved || S.ui.auth) return;
  Object.assign(S.ui, { errors: {}, pwNew: '', pwDone: true });
  render();
};

const keepDevices = keep => {
  if (Array.isArray(S.ui.devices)) S.ui.devices = S.ui.devices.filter(keep);
  S.ui.errors = {};
  render();
};
A.revokeSession = async el => {
  const { id } = el.dataset;
  if (!(await sendSignedIn(el.id, () => revokeSession(id))) || S.ui.auth) return;
  keepDevices(s => s.id !== id);
  toast('Session signed out');
};
A.revokeAll = () =>
  confirmDlg({
    title: 'Sign out of all other sessions?',
    body: "You'll stay signed in on this device. Other devices will need to sign in again.",
    ok: 'Sign out others',
    danger: true,
    icon: 'log-out',
    run: async () => {
      if (!(await sendSignedIn('revoke-all', revokeOthers)) || S.ui.auth) return;
      keepDevices(s => s.current);
      toast('Signed out of other sessions');
    },
  });
A.retryDevices = () => start();

/* send() takes one request at a time and drops the others without a word, so a second app has to wait. */
let disconnecting = false;
A.disconnectApp = el => {
  if (disconnecting) return toast('Still disconnecting the other app. Try again in a moment.', { kind: 'info' });
  const { id } = el.dataset;
  confirmDlg({
    title: `Disconnect ${S.ui.apps.find(app => app.id === id).name}?`,
    body: 'It will lose access right away. You can connect it again later.',
    ok: 'Disconnect',
    danger: true,
    icon: 'unplug',
    run: async () => {
      disconnecting = true;
      const done = await sendSignedIn(el.id, () => revokeConnection(id));
      disconnecting = false;
      if (done && !S.ui.auth) removeApp(id);
    },
  });
};
/* The focused button goes away with its app, so the focus moves to what took its place. */
function removeApp(id) {
  const focused = document.activeElement;
  const held = focused === document.body || focused?.id === `disconnect-${id}`;
  const list = Array.isArray(S.ui.apps) ? S.ui.apps : [];
  const at = list.findIndex(app => app.id === id);
  if (at >= 0) S.ui.apps = list.filter(app => app.id !== id);
  S.ui.errors = {};
  render();
  toast('App disconnected');
  if (!held || at < 0) return;
  const next = S.ui.apps[at] ?? S.ui.apps[at - 1];
  $(next ? `#${CSS.escape(`disconnect-${next.id}`)}` : '.set-body [data-a="copyText"]')?.focus();
}
A.retryApps = () => start();
