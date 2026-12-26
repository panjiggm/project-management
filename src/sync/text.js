/* ---------- saving long text while it is being typed ----------
   A description or note is saved a second after the last key, and at once before anything else happens. */
import { LIMITS } from '../../shared/limits.js';
import { D } from '../core/store.js';
import { $ } from '../core/utils.js';
import { complain, sendTo } from './save.js';

const KINDS = {
  task: { type: 'task.update', field: 'desc', find: (data, id) => data.tasks.find(t => t.id === id) },
  subtask: { type: 'subtask.update', field: 'note', find: (data, id) => data.tasks.flatMap(t => t.subtasks).find(s => s.id === id) },
};
const PAUSE = 1000;
export const TOO_LONG = 'This description is too long to save. Shorten it to keep your changes.';
const waiting = new Map(); // id => { kind, value, slug, timer, tooLong }

export function typed(kind, id, value) {
  const before = waiting.get(id);
  clearTimeout(before?.timer);
  const tooLong = value.length > LIMITS[KINDS[kind].field];
  waiting.set(id, { kind, value, tooLong, slug: D().ws.url, timer: tooLong ? null : setTimeout(send, PAUSE, id) });
  keepTyped(D());
  showTooLong(id);
  if (tooLong && !before?.tooLong) complain(TOO_LONG);
}
function send(id) {
  const { kind, value, slug, timer } = waiting.get(id);
  clearTimeout(timer);
  waiting.delete(id);
  sendTo(slug, { type: KINDS[kind].type, payload: { id, patch: { [KINDS[kind].field]: value } } });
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
export function forgetText() {
  for (const { timer } of waiting.values()) clearTimeout(timer);
  waiting.clear();
}
/* Puts text that wasn't sent yet back into data that came from the server. */
export function keepTyped(data) {
  for (const [id, { kind, value, slug }] of waiting) {
    const item = data.ws.url === slug && KINDS[kind].find(data, id);
    if (item) item[KINDS[kind].field] = value;
  }
}
