/* ---------- toasts ---------- */
import { $, esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { S, save } from '../core/store.js';
import { render } from '../shell/render.js';
import { sendQuietly } from '../sync/save.js';

export function toast(msg, opt = {}) {
  const host = $('#toasts');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  const icon = opt.kind === 'err' ? ic('circle-alert', 15, 'bad') : opt.kind === 'info' ? ic('info', 15) : ic('circle-check', 15, 'ok');
  el.innerHTML = `${icon}<span class="grow">${esc(msg)}</span>${opt.action ? `<button class="ta">${esc(opt.action)}</button>` : ''}<button class="ibtn ibtn-xs" aria-label="Dismiss" style="color:inherit;opacity:.6">${ic('x', 13)}</button>`;
  const kill = () => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 160);
  };
  if (opt.action)
    el.querySelector('.ta').onclick = () => {
      opt.onAction?.();
      kill();
    };
  el.querySelector('.ibtn').onclick = kill;
  host.appendChild(el);
  setTimeout(kill, opt.ms || 4200);
}
export async function copy(text, msg = 'Link copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    toast("Copy isn't available here — " + text, { kind: 'info', ms: 6000 });
  }
}
/* Why nothing happened. */
export const refuse = (why = 'You can view this project, but not change it.') => toast(why, { kind: 'info' });
/* Changes S.data, shows it at once, and saves it with one or more commands (see src/sync/queue.js).
   "done" resolves with { ok, changes } when the server has answered. */
export function mutate(fn, commands = []) {
  fn();
  const done = sendQuietly(commands);
  save();
  render();
  return { done };
}
/* A message with an Undo button, which is a change of its own. It only works in the workspace where it appeared. */
export function undoToast(msg, fn, commands) {
  const ws = S.data.ws.id;
  toast(msg, { action: 'Undo', onAction: () => S.data?.ws.id === ws && mutate(fn, commands) });
}
