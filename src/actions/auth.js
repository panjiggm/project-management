/* =====================================================================
   ACTIONS: signing up, in and out
   ===================================================================== */
import { passwordProblem } from '../../shared/password.js';
import { $, $$ } from '../core/utils.js';
import { S } from '../core/store.js';
import { returnTo, setAuth } from '../shell/address.js';
import { start } from '../shell/boot.js';
import { render } from '../shell/render.js';
import { explain, loadProviders, requestReset, resetPassword, sendVerification, signIn, signOut, signUp, socialUrl } from '../sync/account.js';
import { flushPrefs } from '../sync/prefs.js';
import { flushAll, unsaved } from '../sync/save.js';
import { live } from '../sync/live.js';
import { clearSession } from '../sync/session.js';
import { uploads } from '../sync/uploads.js';
import { toast } from '../ui/toast.js';
import { A, EMAIL_RE, confirmDlg } from './actions.js';

const BAD_EMAIL = 'Enter a valid email, like name@company.com';
const afterVerifying = () => returnTo('verify', { done: 1 });

/* Rendering replaces the inputs, so put back what was typed. These forms are on the sign-in screens and in the settings. */
function renderKeeping() {
  const typed = $$('.auth input[id], .set-body input[id]').map(({ id, value, checked }) => ({ id, value, checked }));
  render();
  for (const { id, ...was } of typed) {
    const el = document.getElementById(id);
    if (el) Object.assign(el, was);
  }
}
export function showErrors(errors) {
  S.ui.errors = errors;
  renderKeeping();
  $('.auth input.is-error, .set-body input.is-error')?.focus();
}
/* Shows a screen from its start. */
export function openScreen(screen, tfa = null) {
  setAuth(screen);
  Object.assign(S.ui, { errors: {}, notice: null, linkFailed: false, pwNew: '', showPw: false, tfa });
  render();
}

const place = () => [S.ui.auth, S.ui.route, S.ui.params.sec].join();

/* One request at a time, so a double click counts once. Answers true when it worked and the person is still on the same screen. */
let busy = false;
export async function send(buttonId, request) {
  if (busy) return false;
  busy = true;
  const from = place();
  const button = document.getElementById(buttonId);
  button?.classList.add('is-loading');
  button?.setAttribute('aria-busy', 'true');
  try {
    await request();
    return place() === from;
  } catch (err) {
    const errors = explain(err);
    if (place() === from) showErrors(errors);
    return false;
  } finally {
    busy = false;
  }
}

A.auth = el => {
  const typed = $('.auth input[type=email]')?.value.trim();
  if (typed) S.ui.af.email = typed;
  openScreen(el.dataset.v);
  $('.auth input')?.focus(); // at once, or it would take the place of what someone is typing by then
};
A.toggleShowPw = () => {
  S.ui.showPw = !S.ui.showPw;
  renderKeeping();
  $('#l-pw')?.focus();
};

A.doLogin = async () => {
  const email = $('#l-email').value.trim();
  const password = $('#l-pw').value;
  const rememberMe = $('#l-rem').checked;
  const e = {};
  if (!email) e.email = 'Enter your email address';
  else if (!EMAIL_RE.test(email)) e.email = BAD_EMAIL;
  if (!password) e.pw = 'Enter your password';
  S.ui.af.email = email;
  S.ui.notice = null;
  if (Object.keys(e).length) return showErrors(e);
  let answer;
  if (!(await send('login-btn', async () => (answer = await signIn({ email, password, rememberMe, back: afterVerifying() }))))) return;
  if (!answer?.twoFactorRedirect) return enter();
  openScreen('code', { step: 'signin' });
  $('#tfa-code')?.focus();
};
/* The server says that someone is signed in now. */
export async function enter() {
  if ((await start()) === 'guest') showErrors({ form: "Your browser didn't keep you signed in. Allow cookies for this site, then try again." });
}
A.socialAuth = el => {
  let url;
  // The page is about to change, so the button stays busy.
  send(el.id, async () => (url = await socialUrl({ provider: el.dataset.v, back: returnTo('login') }))).then(ok => ok && location.assign(url));
};

A.doSignup = async () => {
  const name = $('#s-name').value.trim();
  const email = $('#s-email').value.trim();
  const password = $('#s-pw').value;
  const e = {};
  if (!name) e.name = 'Enter your name';
  if (!EMAIL_RE.test(email)) e.email = 'Enter a valid work email';
  const weak = passwordProblem(password);
  if (weak) e.pw = weak;
  Object.assign(S.ui.af, { name, email });
  if (Object.keys(e).length) return showErrors(e);
  if (!(await send('signup-btn', () => signUp({ name, email, password, back: afterVerifying() })))) return;
  startResend();
  openScreen('verify');
};

function startResend() {
  S.ui.resendT = 30;
  clearInterval(startResend._i);
  startResend._i = setInterval(() => {
    S.ui.resendT--;
    const el = $('#resend-t');
    if (el) el.textContent = S.ui.resendT;
    if (S.ui.resendT <= 0) {
      clearInterval(startResend._i);
      if (S.ui.auth === 'verify') renderKeeping();
    }
  }, 1000);
}
/* The email comes from the form, or from the screen before when there is no form. */
A.resend = async () => {
  const email = $('#v-email')?.value.trim() ?? S.ui.af.email;
  if (!EMAIL_RE.test(email)) return showErrors({ email: BAD_EMAIL });
  S.ui.af.email = email;
  if (!(await send('resend-btn', () => sendVerification({ email, back: afterVerifying() })))) return;
  Object.assign(S.ui, { errors: {}, linkFailed: false });
  startResend();
  render();
  toast(`Verification email sent to ${email}`);
};

A.doForgot = async () => {
  const email = $('#f-email')?.value.trim() ?? S.ui.af.email;
  if (!EMAIL_RE.test(email)) return showErrors({ email: 'Enter the email you use to sign in' });
  S.ui.af.email = email;
  const again = S.ui.auth === 'forgot-sent';
  if (!(await send('forgot-btn', () => requestReset({ email, back: '/reset' })))) return;
  openScreen('forgot-sent');
  if (again) toast(`Reset link sent to ${email}`);
};
A.doReset = async () => {
  const password = $('#r-pw').value;
  const e = {};
  const weak = passwordProblem(password);
  if (weak) e.pw = weak;
  if (password !== $('#r-pw2').value) e.pw2 = "Passwords don't match";
  if (Object.keys(e).length) return showErrors(e);
  const token = new URLSearchParams(location.search).get('token');
  const ok = await send('reset-btn', () =>
    resetPassword({ token, password }).catch(err => {
      if (err.code !== 'INVALID_TOKEN') throw err;
      S.ui.linkFailed = true;
      render();
    }),
  );
  if (!ok || S.ui.linkFailed) return;
  // The server ended every session, including the one in this browser.
  clearSession();
  live.watch(null);
  S.ui.providers ??= await loadProviders();
  openScreen('reset-done');
};

A.signOut = async () => {
  Object.assign(S.ui, { pop: null, palette: null, drawer: null, modals: [] });
  render();
  const late = unsaved() && !(await flushAll());
  if (late || uploads.busy)
    return confirmDlg({
      title: late ? "Some changes aren't saved yet" : 'Files are still uploading',
      body: `If you sign out now, they'll be lost.${late ? ' Check your connection to keep them.' : ''}`,
      ok: 'Sign out anyway',
      danger: true,
      icon: 'log-out',
      run: leave,
    });
  await leave();
};
async function leave() {
  try {
    await flushPrefs();
    await signOut();
  } catch (err) {
    toast(`You're still signed in. ${err.message}`, { kind: 'err' });
    return;
  }
  clearSession();
  live.watch(null);
  setAuth('login');
  await start();
}
