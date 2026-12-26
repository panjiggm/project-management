/* ---------- saving long text while it is being typed ----------
   A description or note is saved a second after the last key, and at once before anything else happens. */
import { LIMITS } from '../../shared/limits.js';
import { textHash } from '../../shared/text-hash.js';
import { D } from '../core/store.js';
import { $ } from '../core/utils.js';
import { complain, sendTo } from './save.js';

const KINDS = {
  task: { type: 'task.update', field: 'desc', find: (data, id) => data.tasks.find(t => t.id === id) },
  subtask: { type: 'subtask.update', field: 'note', find: (data, id) => data.tasks.flatMap(t => t.subtasks).find(s => s.id === id) },
};
const PAUSE = 1000;
export const TOO_LONG = 'This description is too long to save. Shorten it to keep your changes.';
const waiting = new Map(); // id => { kind, value, base, slug, timer, tooLong }. base: the text on the server, as far as we know

export function typed(kind, id, value) {
  const before = waiting.get(id);
  clearTimeout(before?.timer);
  const tooLong = value.length > LIMITS[KINDS[kind].field];
  const base = before ? before.base : KINDS[kind].find(D(), id)?.[KINDS[kind].field];
  waiting.set(id, { kind, value, base, tooLong, slug: D().ws.url, timer: tooLong ? null : setTimeout(send, PAUSE, id) });
  keepTyped(D());
  showTooLong(id);
  if (tooLong && !before?.tooLong) complain(TOO_LONG);
}
function send(id) {
  const { kind, value, base, slug, timer } = waiting.get(id);
  clearTimeout(timer);
  waiting.delete(id);
  sendTo(slug, { type: KINDS[kind].type, payload: { id, patch: { [KINDS[kind].field]: value }, ...(kind === 'task' && { base: textHash(base ?? '') }) } });
}
export function flushText() {
  for (const [id, { tooLong }] of [...waiting]) if (!tooLong) send(id);
}
export const dirtyText = id => waiting.has(id);
export const tooLongText = id => Boolean(waiting.get(id)?.tooLong);
/* Typing doesn't draw the page again, so the notice under the editor is switched here. */
function showTooLong(id) {
  const notice = $('#d-desc-long');
  if (notice?.dataset.id === id) notice.hidden = !tooLongText(id);
}
export const anyText = () => waiting.size > 0;
/* Of one thing, or of everything. */
export function forgetText(only) {
  for (const id of only ? [only] : [...waiting.keys()]) {
    clearTimeout(waiting.get(id)?.timer);
    waiting.delete(id);
  }
}
/* Remembers what the server made of a description, so that it isn't taken for a change by someone else later. */
export function notedText(changes) {
  for (const { entity, id, op, data } of changes) if (entity === 'task' && op === 'put' && waiting.has(id)) waiting.get(id).base = data.desc;
}
/* The description that changed elsewhere while it is being edited here: { id, by }, or null.
   before: the descriptions from before the changes, by task id. */
export function editedElsewhere(before, changes) {
  const open = document.activeElement?.dataset?.rte;
  const change = changes.find(({ entity, id, op, data }) => {
    if (entity !== 'task' || op !== 'put' || (id !== open && !waiting.has(id))) return false;
    return data.desc !== (waiting.has(id) ? waiting.get(id).base : before.get(id));
  });
  notedText(changes);
  return change ? { id: change.id, by: change.by } : null;
}
/* Puts text that wasn't sent yet back into data that came from the server. */
export function keepTyped(data) {
  for (const [id, { kind, value, slug }] of waiting) {
    const item = data.ws.url === slug && KINDS[kind].find(data, id);
    if (item) item[KINDS[kind].field] = value;
  }
}
