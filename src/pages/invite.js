/* ---------------- AN INVITATION ---------------- */
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { S } from '../core/store.js';
import { authShell, formError } from './auth.js';

const card = inner => authShell(`<div class="auth-card${S.ui.fx.auth ? ' fx-auth' : ''}">${inner}</div>`);
const button = (kind, attrs, label) => `<button class="btn btn-${kind} btn-lg btn-block" ${attrs}>${label}</button>`;
const signIn = kind => button(kind, 'data-a="auth" data-v="login"', 'Sign in');
/* Someone without a workspace is asked to make one. */
const leave = kind => button(kind, 'data-a="leaveInvite"', S.data ? 'Go to Home' : 'Create your own workspace');

export function renderInvite() {
  const { failed, workspace: w, email } = S.ui.invite;
  if (failed)
    return card(`<div style="display:flex;justify-content:center"><span class="ftype" style="--c:var(--amber);width:44px;height:44px;border-radius:11px">${ic('unlink', 20)}</span></div>
    <h1>This invitation doesn't work</h1><p class="sub">This invitation has expired or was already used. Ask for a new one.${S.email ? '' : ' Already joined? Sign in to open the workspace.'}</p>${S.email ? leave('primary') : signIn('primary')}`);

  const top = `<div style="display:flex;justify-content:center"><span class="ws-logo" style="background:${esc(w.color)};width:44px;height:44px;border-radius:11px;font-size:19px">${esc(w.name.trim()[0]?.toUpperCase() ?? '')}</span></div><h1>Join ${esc(w.name)}</h1>`;
  if (!S.email)
    return card(
      `${top}<p class="sub">This invitation is for <b style="color:var(--text)">${esc(email)}</b>.</p>${button('primary', 'data-a="auth" data-v="signup"', 'Create account')}${signIn('secondary')}`,
    );
  if (S.email.toLowerCase() !== email.toLowerCase())
    return card(
      `${top}<p class="sub">This invitation is for ${esc(email)}. You're signed in as ${esc(S.email)}.</p>${button('primary', 'data-a="signOut"', 'Switch account')}${leave('secondary')}`,
    );
  return card(
    `${top}<p class="sub">You're signed in as <b style="color:var(--text)">${esc(S.email)}</b>.</p>${formError()}${button('primary', 'data-a="joinWorkspace" id="join-btn"', 'Join workspace')}`,
  );
}
