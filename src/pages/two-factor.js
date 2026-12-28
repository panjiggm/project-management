/* ---------- two-factor sign-in: the settings page, and the code after a password ----------
   S.ui.tfa is null, or what someone is doing. It holds the key and the recovery codes, so it goes when the page does.
   step: 'password' (why: 'on', 'codes' or 'off'), 'scan' (key, qr, codes) or 'codes' (codes).
   On the sign-in screen it is 'signin' (recovery: whether they use a recovery code). */
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { S } from '../core/store.js';
import { authShell, ferr, formError, icls } from './auth.js';
import { srow } from './settings.js';

const WHY = {
  on: ['Set up two-factor authentication', 'Continue', 'btn-primary'],
  codes: ['Get new recovery codes', 'Continue', 'btn-primary', 'The codes you have now will stop working.'],
  off: ['Turn off two-factor authentication', 'Turn off', 'btn-danger', 'Your account will be protected by your password only.'],
};
/* In groups of four, so it can be typed over. */
const inGroups = key => key.match(/.{1,4}/g).join(' ');

/* data-in keeps the value in S.ui.tfa, so drawing the page again doesn't lose it. */
export const codeField = (label, cls = '') =>
  `<div class="field"><label class="label" for="tfa-code">${label}</label><input class="input mono tfa-code ${cls} ${icls('code')}" id="tfa-code" data-in="tfaCode" value="${esc(S.ui.tfa.code ?? '')}" inputmode="numeric" maxlength="7" autocomplete="one-time-code" aria-invalid="${!!S.ui.errors.code}" aria-describedby="code-err">${ferr('code')}</div>`;

export function twoFactorHtml() {
  const t = S.ui.tfa;
  if (!t) return S.twoFactor ? onHtml() : offHtml();
  return { password: passwordHtml, scan: scanHtml, codes: codesHtml }[t.step](t);
}

const offHtml = () =>
  `<div class="panel" style="padding:18px"><div class="row" style="gap:14px;align-items:flex-start"><span class="ftype" style="--c:var(--amber);width:36px;height:36px">${ic('shield-alert', 18)}</span><div class="grow"><b>Two-factor authentication is off</b><p class="muted" style="margin:4px 0 12px;font-size:13px">Protect your account with a code from an authenticator app in addition to your password.</p><button class="btn btn-primary" data-a="tfaAsk" data-v="on">Set up two-factor authentication</button></div></div></div>`;

const onHtml = () =>
  `<div class="alert ok" style="margin-bottom:14px">${ic('shield-check', 16)}<div><b>Two-factor authentication is on</b><div class="muted">You enter a code from your authenticator app whenever you sign in with your password.</div></div></div>` +
  srow(
    'Recovery codes',
    'For when you lose your phone. Each code works once.',
    '<button class="btn btn-secondary btn-sm" data-a="tfaAsk" data-v="codes">Get new recovery codes</button>',
  ) +
  srow(
    'Turn off two-factor authentication',
    'Your account will be protected by your password only.',
    '<button class="btn btn-danger-ghost btn-sm" data-a="tfaAsk" data-v="off">Turn off</button>',
  );

const cancel = '<button type="button" class="btn btn-ghost" data-a="tfaCancel">Cancel</button>';

function passwordHtml({ why }) {
  const [title, button, cls, note] = WHY[why];
  return `<form class="panel col" data-submit="tfaPassword" style="padding:18px;gap:14px" novalidate><div><b>${title}</b>${note ? `<div class="muted" style="font-size:13px">${note}</div>` : ''}</div>${formError()}
    <div class="field" style="max-width:320px"><label class="label" for="tfa-pw">Password</label><input type="password" class="input ${icls('pwCur')}" id="tfa-pw" autocomplete="current-password" aria-invalid="${!!S.ui.errors.pwCur}" aria-describedby="pwCur-err">${ferr('pwCur')}</div>
    <div class="row"><button class="btn ${cls}" data-a="tfaPassword" id="tfa-go">${button}</button>${cancel}</div></form>`;
}

const scanHtml = ({ key, qr }) =>
  `<form class="panel tfa-scan" data-submit="tfaVerify" novalidate>${qr ? `<div class="qr" role="img" aria-label="QR code">${qr}</div>` : ''}
    <div class="grow col" style="gap:14px;min-width:220px">${formError()}<div><b>1. ${qr ? 'Scan the QR code' : 'Add this key'}</b><div class="muted" style="font-size:13px">Use an authenticator app, such as Google Authenticator, 1Password or Authy.${qr ? ' On this phone? Enter this key there instead:' : ''}</div>
      <div class="mono tfa-key">${inGroups(key)}</div><button type="button" class="btn btn-secondary btn-sm" data-a="tfaCopyKey">${ic('copy', 13)}Copy key</button></div>
    ${codeField('2. Enter the 6-digit code')}
    <div class="row"><button class="btn btn-primary" data-a="tfaVerify" id="tfa-verify">Turn on</button>${cancel}</div></div></form>`;

const codesHtml = ({ codes }) =>
  `<div class="panel col" style="padding:18px;gap:14px"><div><b>Save your recovery codes</b><p class="muted" style="margin:4px 0 0;font-size:13px">Use one to sign in when you don't have your phone. Each code works once. You won't see them again, so keep them somewhere safe.</p></div>
    <div class="codes mono">${codes.map(c => `<span>${esc(c)}</span>`).join('')}</div>
    <div class="row" style="flex-wrap:wrap"><button class="btn btn-secondary" data-a="tfaCopyCodes">${ic('copy', 14)}Copy</button><button class="btn btn-secondary" data-a="tfaSaveCodes">${ic('download', 14)}Download</button><span class="sp"></span><button class="btn btn-primary" data-a="tfaDone">I saved these codes</button></div></div>`;

/* After the right password. It has no address of its own, because it only makes sense right after signing in. */
export function renderCode() {
  const { recovery } = S.ui.tfa;
  const field = recovery
    ? `<div class="field"><label class="label" for="tfa-rec">Recovery code</label><input class="input input-lg mono ${icls('code')}" id="tfa-rec" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" aria-invalid="${!!S.ui.errors.code}" aria-describedby="code-err">${ferr('code')}</div>`
    : codeField('6-digit code', 'input-lg');
  return authShell(`<form class="auth-card${S.ui.fx.auth ? ' fx-auth' : ''}" data-submit="${recovery ? 'tfaRecover' : 'tfaVerify'}" novalidate>
    <div style="display:flex;justify-content:center"><span class="ftype" style="--c:var(--accent);width:44px;height:44px;border-radius:11px">${ic('shield-check', 20)}</span></div><h1>Enter your code</h1><p class="sub">${recovery ? 'Use one of the recovery codes you saved. Each one works once.' : 'Open your authenticator app and enter the code it shows.'}</p>${formError()}
    ${field}
    <button class="btn btn-primary btn-lg btn-block" data-a="${recovery ? 'tfaRecover' : 'tfaVerify'}" id="tfa-verify">Sign in</button>
    <p class="auth-foot"><button type="button" class="link" data-a="tfaOther">${recovery ? 'Use your authenticator app' : 'Use a recovery code'}</button></p>
    <p class="auth-foot"><button type="button" class="link row" style="display:inline-flex;gap:6px" data-a="auth" data-v="login">${ic('arrow-left', 14)}Back to sign in</button></p></form>`);
}
