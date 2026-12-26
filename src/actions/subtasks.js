/* =====================================================================
   ACTIONS · SUBTASKS: open, navigate, rename, notes, promote
   ===================================================================== */
import { $, esc } from '../core/utils.js';
import { S, task } from '../core/store.js';
import { toast } from '../ui/toast.js';
import { typed } from '../sync/text.js';
import { render } from '../shell/render.js';
import { A, BLUR, IN, addTask, taskEl, updateSubtask } from './actions.js';

export const subOf = (t, sid) => t && t.subtasks.find(s => s.id === sid);
A.openSub = el => {
  S.ui.subOpen = { tid: el.dataset.id, sid: el.dataset.sid };
  S.ui.pop = null;
  render();
  setTimeout(() => $('#s-title')?.focus(), 0);
};
A.closeSub = () => {
  S.ui.lastSub = S.ui.subOpen?.sid;
  S.ui.subOpen = null;
  render();
};
export const _rmSub = A.rmSub;
A.rmSub = el => {
  if (S.ui.subOpen?.sid === el.dataset.sid) {
    S.ui.subOpen = null;
  }
  _rmSub(el);
};
A.subNav = el => {
  const t = task(el.dataset.id);
  const i = t.subtasks.findIndex(s => s.id === S.ui.subOpen?.sid) + +el.dataset.d;
  if (t.subtasks[i]) {
    S.ui.subOpen = { tid: t.id, sid: t.subtasks[i].id };
    render();
  }
};
BLUR.commitSubTitle = el => {
  const t = task(el.dataset.id);
  const s = subOf(t, el.dataset.sid);
  const v = el.value.trim();
  if (s && v && v !== s.title) updateSubtask(t.id, s.id, { title: v });
};
IN.subNote = el => {
  if (subOf(task(el.dataset.id), el.dataset.sid)) typed('subtask', el.dataset.sid, el.value);
};
A.promoteSub = el => {
  const parent = task(el.dataset.id);
  const s = subOf(parent, el.dataset.sid);
  if (!s) return;
  S.ui.subOpen = null;
  parent.subtasks = parent.subtasks.filter(x => x !== s);
  const t = addTask(
    {
      title: s.title,
      project: parent.project,
      status: s.done ? 'done' : 'todo',
      completedAt: s.done ? Date.now() : null,
      assignee: s.assignee ?? parent.assignee,
      priority: parent.priority,
      due: s.due,
      labels: [...parent.labels],
      desc: s.note ? `<p>${esc(s.note)}</p>` : '',
    },
    ({ id: newId }) => ({ type: 'subtask.promote', payload: { id: s.id, newId } }),
  );
  toast(`Converted “${s.title}” to a task`, { action: 'Open', onAction: () => A.openTask(taskEl(t.id)) });
};
