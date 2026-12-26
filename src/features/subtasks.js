/* ---------- subtask detail view (inside the task drawer) ---------- */
import { LIMITS } from '../../shared/limits.js';
import { esc, relDate } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { canEditTask, mem } from '../core/store.js';
import { av, picker, tick } from '../ui/helpers.js';

export function subtaskHtml(t, s) {
  const i = t.subtasks.indexOf(s);
  const can = canEditTask(t);
  const struck = s.done ? 'text-decoration:line-through;color:var(--text-3)' : '';
  return `<div class="subview">
    <button class="pillbtn" data-a="closeSub" style="margin:-4px 0 14px -7px;font-size:12.5px;color:var(--text-2)">${ic('arrow-left', 14)}<span class="trunc" style="max-width:420px">${esc(t.title)}</span></button>
    <div class="row" style="gap:10px;align-items:flex-start">
      <span style="display:inline-flex;margin-top:9px">${tick(can, s.done, 'toggleSub', { id: t.id, sid: s.id }, s.done ? 'Mark subtask not done' : 'Mark subtask done', 'round')}</span>
      ${can ? `<textarea class="ttl-edit" id="s-title" maxlength="${LIMITS.title}" rows="1" data-autosize data-blur="commitSubTitle" data-key-enter="blur" data-id="${t.id}" data-sid="${s.id}" aria-label="Subtask title" style="${struck}">${esc(s.title)}</textarea>` : `<div class="ttl-edit ro" style="${struck}">${esc(s.title)}</div>`}
    </div>
    <div class="faint" style="font-size:12px;margin:4px 0 0 26px">Subtask ${i + 1} of ${t.subtasks.length} · ${s.done ? 'Done' : 'Open'}</div>
    <dl class="kv" style="margin-top:16px">
      <dt>${ic('user', 14)}Assignee</dt><dd>${picker(can, { pop: 'subassignee', id: t.id, sid: s.id }, `${av(s.assignee, 'sm', false)}<span>${s.assignee ? esc(mem(s.assignee)?.name) : 'Unassigned'}</span>`, { cls: s.assignee ? '' : 'empty' })}</dd>
      <dt>${ic('calendar', 14)}Due date</dt><dd>${picker(can, { pop: 'date', field: 'subdue', id: t.id, sid: s.id }, `${ic('calendar', 13)}<span class="num">${s.due ? relDate(s.due) : can ? 'Set date' : 'No date'}</span>`, { cls: s.due ? '' : 'empty' })}</dd>
      <dt>${ic('folder', 14)}Parent</dt><dd><button class="pillbtn" data-a="closeSub"><span class="mono faint" style="font-size:11px">${t.key}</span>${esc(t.title)}</button></dd>
    </dl>
    <div class="dsec"><div class="dsec-h"><h3 id="s-note-l">Notes</h3></div>
      ${can ? `<textarea class="textarea" id="s-note" maxlength="${LIMITS.note}" data-in="subNote" data-id="${t.id}" data-sid="${s.id}" rows="4" placeholder="Add details, links, or acceptance criteria…" aria-labelledby="s-note-l">${esc(s.note || '')}</textarea>` : `<div style="white-space:pre-wrap" class="${s.note ? '' : 'faint'}">${esc(s.note || 'No notes.')}</div>`}</div>
    <div class="dsec row" style="gap:6px;flex-wrap:wrap">
      ${can ? `<button class="btn btn-secondary btn-sm" data-a="promoteSub" data-id="${t.id}" data-sid="${s.id}">${ic('arrow-up-right', 13)}Convert to task</button>` : ''}
      <span class="sp"></span>
      <button class="btn btn-sm btn-ghost" data-a="subNav" data-id="${t.id}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Previous subtask">${ic('chevron-left', 14)}Previous</button>
      <button class="btn btn-sm btn-ghost" data-a="subNav" data-id="${t.id}" data-d="1" ${i === t.subtasks.length - 1 ? 'disabled' : ''} aria-label="Next subtask">Next${ic('chevron-right', 14)}</button>
      ${can ? `<button class="btn btn-sm btn-danger-ghost" data-a="rmSub" data-id="${t.id}" data-sid="${s.id}">${ic('trash-2', 13)}Delete</button>` : ''}
    </div>
  </div>`;
}
