/* ---------- saving changes ---------- */
import { D, S } from '../core/store.js';
import { api } from './api.js';
import { applyChanges } from './changes.js';
import { contentsOf } from './data.js';
import { createQueue } from './queue.js';
import { anyText, flushText, forgetText, keepTyped } from './text.js';

/* What the page does about it. show: draw the new data. complain(message): a change was refused. expired: sign in again. */
let page = { show() {}, complain() {}, expired() {} };
export const onSaving = handlers => {
  page = handlers;
};
export const complain = message => page.complain(message);

let owner = null; // whose changes are waiting
let seen = 0; // the number of the newest change in S.data
let outdated = false; // S.data shows something that isn't on the server

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const isOpen = slug => D()?.ws.url === slug;

const queue = createQueue({
  send: (slug, command) => api(`/api/w/${slug}/commands`, { method: 'POST', body: command }),
  wait: pause,
  onState(state) {
    if (S.ui.saving === state) return;
    S.ui.saving = state;
    page.show();
  },
  onRejected: message => page.complain(message),
  onExpired: () => page.expired(),
  onIdle({ slug, seq, changes, reload }) {
    if (!isOpen(slug)) return;
    seen = Math.max(seen, seq);
    if (applyChanges(D(), changes) || reload) outdated = true;
    keepTyped(D());
    if (outdated) return loadAgain(slug);
    page.show();
  },
});

/* Replaces the data with what the server has. An answer from before a newer change is thrown away. */
let loading = false;
async function loadAgain(slug) {
  if (loading) return;
  loading = true;
  try {
    while (outdated && isOpen(slug)) {
      // The rest of the queue ends in onIdle, which comes back here.
      if (queue.size) return;
      let fresh;
      try {
        fresh = await api(`/api/w/${slug}/bootstrap`);
      } catch (err) {
        if (err.status === 401) return page.expired();
        await pause(5000);
        continue;
      }
      if (queue.size || !isOpen(slug) || fresh.seq < seen) continue;
      Object.assign(S.data, contentsOf(fresh));
      keepTyped(D());
      opened(fresh.seq);
      page.show();
    }
  } finally {
    loading = false;
  }
}

/* Called when S.data was filled from the server. */
export function opened(seq) {
  seen = seq;
  outdated = false;
}
/* Waiting changes belong to one person. When that person signs in again they are sent after all. */
export function takeOver(userId) {
  if (owner !== userId) {
    forgetText();
    queue.clear();
  }
  owner = userId;
  if (userId) queue.resume();
}

/* Puts a change in the queue, or a list of them. Resolves with { ok, changes } once the server has answered.
   What was typed before goes first, because this change may use it. */
export function sendQuietly(commands) {
  flushText();
  return sendTo(D().ws.url, commands);
}
export async function sendTo(slug, commands) {
  const results = await Promise.all([commands].flat().map(command => queue.push(slug, command)));
  return { ok: results.every(r => r.ok), changes: results.flatMap(r => r.changes) };
}

export const retryNow = () => queue.retryNow();
export const unsaved = () => queue.size > 0 || anyText();
/* Waits until everything is saved. Answers false when that takes too long. */
export async function flushAll(ms = 5000) {
  flushText();
  retryNow();
  const end = Date.now() + ms;
  while (queue.size && Date.now() < end) await pause(10);
  return !unsaved();
}
