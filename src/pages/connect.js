/* ---------------- AN APP THAT ASKS FOR ACCESS ----------------
   S.ui.connect is { search, name, to } (see src/sync/connections.js), with busy: true from the moment someone answers
   until that fails or the browser leaves, or { expired: true }. */
import { APP_NAME } from '../../shared/app-name.js';
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { S } from '../core/store.js';
import { authShell, formError } from './auth.js';

const card = inner => authShell(`<div class="auth-card${S.ui.fx.auth ? ' fx-auth' : ''}">${inner}</div>`);
/* The app chose its name. A very long one would push the rest of the page out of view. */
const short = name => ([...name].length > 60 ? `${[...name].slice(0, 60).join('')}…` : name);
const can = text => `<li class="row" style="gap:8px;align-items:flex-start">${ic('check', 16)}<span>${text}</span></li>`;

export function renderConnect() {
  const { expired, name, to, busy } = S.ui.connect;
  if (expired)
    return card(`<div style="display:flex;justify-content:center"><span class="ftype" style="--c:var(--amber);width:44px;height:44px;border-radius:11px">${ic('unlink', 20)}</span></div>
    <h1 id="connect-expired" tabindex="-1" style="outline:0">This request has expired</h1><p class="sub">Go back to the app and connect again.</p>`);

  const button = (kind, action, label) =>
    `<button class="btn btn-${kind} btn-lg grow" data-a="${action}" id="${action}" ${busy ? 'disabled' : ''}>${label}</button>`;
  return card(`<h1 style="overflow-wrap:anywhere">Connect ${esc(short(name))} to ${APP_NAME}?</h1>
    <div class="row" style="justify-content:center;flex-wrap:wrap"><span class="muted" style="overflow-wrap:anywhere">Signed in as <b style="color:var(--text)">${esc(S.email)}</b></span><button class="link" data-a="connectOther" ${busy ? 'disabled' : ''}>Use another</button></div>
    ${formError()}
    <div class="panel col" style="padding:16px;gap:10px"><b>It will be able to:</b>
      <ul class="col" style="gap:8px;margin:0;padding:0;list-style:none">${can('See the projects and tasks you can open')}${can('Create, change and archive them as you')}</ul>
      <span class="muted">It can't delete anything or manage people.</span></div>
    <p class="muted" style="margin:0;text-align:center;overflow-wrap:anywhere">You'll be sent to <b style="color:var(--text)">${esc(to)}</b></p>
    <div class="row">${button('secondary', 'connectCancel', 'Cancel')}${button('primary', 'connectAllow', 'Allow')}</div>`);
}
