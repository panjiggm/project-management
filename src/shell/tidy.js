/* ---------- when data changes underneath the page ----------
   Another tab, device or person can delete what is open, selected or about to be clicked. */
import { D, S, mem, proj, task } from '../core/store.js';
import { editedElsewhere, forgetText } from '../sync/text.js';
import { toast } from '../ui/toast.js';
import { render } from './render.js';

const removed = new Set();
/* Drawing can wait while someone types, so buttons of something deleted may still be on the page. */
export const isGone = id => removed.has(id) && !task(id) && !proj(id);

/* changes: what is new in S.data. before: the descriptions from before it, by task id. */
export function onElsewhere(changes, before) {
  const u = S.ui;
  for (const c of changes) if (c.op === 'delete') removed.add(c.id);
  for (const id of before.keys()) if (!task(id)) removed.add(id);
  for (const id of u.sel) if (!task(id)) u.sel.delete(id);

  const edited = editedElsewhere(before, changes);
  if (edited) {
    const what =
      edited.by === D().me
        ? 'This description was changed in another tab or device.'
        : `${mem(edited.by)?.name ?? 'Someone'} changed this description while you were editing it.`;
    toast(`${what} Yours replaces it if you keep typing.`, { kind: 'info', ms: 8000 });
  }

  const open = u.drawer && task(u.drawer);
  if (u.subOpen && !open?.subtasks.some(s => s.id === u.subOpen.sid)) u.subOpen = null;
  if (!u.drawer || open) return;
  forgetText(u.drawer);
  u.drawer = null;
  toast('That task was deleted or you no longer have access to it.', { kind: 'info' });
  // Not when it is convenient: until then someone could go on typing into a task that is gone.
  render();
}
