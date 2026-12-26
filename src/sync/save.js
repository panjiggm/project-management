/* ---------- saving changes ---------- */
import { D, S } from '../core/store.js';
import { ApiFailure, api } from './api.js';
import { applyChanges } from './changes.js';
import { contentsOf } from './data.js';
import { createQueue } from './queue.js';
import { anyText, flushText, forgetText, keepTyped, notedText } from './text.js';

/* What the page does about it. show: draw the new data. complain(message): a change was refused. expired: sign in again.
   replaced({ id, by, desc }): the description that was just saved replaced one by someone else, which was never shown here.
   changed(changes, before): something from elsewhere is in S.data now. "before" has the descriptions of tasks and projects by id. */
const nothing = { show() {}, complain() {}, expired() {}, replaced() {}, changed() {} };
let page = nothing;
export const onSaving = handlers => {
  page = { ...nothing, ...handlers };
};
export const complain = message => page.complain(message);

let owner = null; // whose changes are waiting
let seen = 0; // every change up to this number is in S.data
let newest = 0; // the highest number we know of
let mine = 0; // the highest number of a change made here
let check = false; // ask the server, even if nothing is known to be missing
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
  onIdle({ slug, seq, own, changes, reload }) {
    if (!isOpen(slug)) return;
    // Someone else's change may have come in between, so only the very next number counts as seen.
    for (const n of own) if (n === seen + 1) seen = n;
    newest = Math.max(newest, seq);
    mine = Math.max(mine, ...own);
    if (applyChanges(D(), changes) || reload) outdated = true;
    notedText(changes);
    keepTyped(D());
    if (!outdated) page.show();
    update();
  },
});

/* Brings S.data up to date: with what changed since "seen", or with everything when that isn't enough.
   Our own changes go first. While they wait nothing is asked or shown, and the queue comes back here when it is empty. */
let updating = false;
async function update() {
  if (updating) return;
  updating = true;
  try {
    while (S.data && !queue.size && (check || outdated || newest > seen)) {
      const [data, all, known, ownBefore] = [S.data, outdated, newest, mine];
      check = false;
      let fresh;
      try {
        fresh = await api(`/api/w/${data.ws.url}/${all ? 'bootstrap' : `changes?since=${seen}`}`);
      } catch (err) {
        if (S.data !== data) continue;
        if ([401, 403, 404].includes(err.status)) return page.expired();
        if (outdated || newest > seen) await pause(5000);
        continue;
      }
      if (S.data !== data) continue;
      // This answer may be from before a change that was made here in the meantime.
      if (queue.size || (mine > ownBefore && fresh.seq < mine)) {
        check = true;
        continue;
      }
      // The server has the last word, so a wrong number can't keep us asking.
      if (newest === known) newest = fresh.seq;
      const before = new Map([...data.tasks, ...data.projects].map(x => [x.id, x.desc]));
      if (all) {
        Object.assign(data, contentsOf(fresh));
        outdated = false;
      } else if (applyChanges(data, fresh.changes)) {
        outdated = true;
        continue;
      }
      seen = fresh.seq;
      if (!all && !fresh.changes.length) continue;
      // First, because keepTyped() puts what is being typed over what came from the server.
      page.changed(all ? [] : fresh.changes, before);
      keepTyped(data);
      page.show();
    }
  } finally {
    updating = false;
  }
}

/* There is a change with this number in the open workspace, or in "slug". */
export function heard(seq, slug) {
  if (slug && !isOpen(slug)) return;
  newest = Math.max(newest, seq);
  return update();
}
/* Asks whether there is something new, for when a message may have been missed. */
export function catchUp() {
  check = true;
  return update();
}

/* Called when S.data was filled from the server. */
export function opened(seq) {
  seen = newest = mine = seq;
  outdated = check = false;
}
/* Waiting changes belong to one person. When that person signs in again they are sent after all. */
export function takeOver(userId) {
  if (owner !== userId) {
    forgetText();
    S.ui.drafts = {};
    queue.clear();
  }
  owner = userId;
  if (userId) queue.resume();
}

/* Puts a change in the queue, or a list of them. Resolves with { ok, changes, reply } once the server has answered.
   What was typed before goes first, because this change may use it. */
export function sendQuietly(commands) {
  flushText();
  return sendTo(D().ws.url, commands);
}
export async function sendTo(slug, commands) {
  const results = await Promise.all([commands].flat().map(command => queue.push(slug, command)));
  for (const { reply } of results) if (reply?.replaced && isOpen(slug)) page.replaced(reply.replaced);
  return { ok: results.every(r => r.ok), changes: results.flatMap(r => r.changes), reply: Object.assign({}, ...results.map(r => r.reply)) };
}

/* Sends one command now, for a dialog that shows what went wrong. Resolves with the answer, or rejects with an ApiFailure.
   Trying again after no answer sends the same command, which the server carries out only once. */
let unanswered = null;
export async function ask(type, payload) {
  const slug = D().ws.url;
  if (!(await flushAll())) throw new ApiFailure(0, 'OFFLINE', "We couldn't reach the server. Check your connection and try again.");
  const key = JSON.stringify([slug, type, payload]);
  const id = unanswered?.key === key ? unanswered.id : crypto.randomUUID();
  try {
    const reply = await api(`/api/w/${slug}/commands`, { method: 'POST', body: { id, type, payload } });
    unanswered = null;
    return reply;
  } catch (err) {
    unanswered = err.status === 0 || err.status >= 500 ? { key, id } : null;
    throw err;
  }
}

/* Is the change with this number in S.data? Also true when another workspace is open, where it will never be. */
export const isUpTo = (seq, slug) => !isOpen(slug) || seen >= seq;
/* Resolves when nothing is waiting to be saved, however long that takes. */
export async function settled() {
  flushText();
  while (queue.size) await pause(100);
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
