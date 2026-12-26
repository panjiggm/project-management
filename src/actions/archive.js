/* =====================================================================
   ACTIONS · ARCHIVE: restore and purge
   ===================================================================== */
import { esc } from '../core/utils.js';
import { task } from '../core/store.js';
import { mutate, toast } from '../ui/toast.js';
import { A, archiving, confirmDlg, deleteTasks, taskEl } from './actions.js';

A.restoreTask = el => {
  const { id, title } = task(el.dataset.id);
  mutate(...archiving([id], false));
  toast(`Restored “${title}”`, { action: 'Open', onAction: () => A.openTask(taskEl(id)) });
};
A.purgeTask = el => {
  const t = task(el.dataset.id);
  confirmDlg({
    title: 'Delete task permanently?',
    body: `<b>${esc(t.title)}</b>, its subtasks, comments, and attachments will be deleted for everyone. This can't be undone.`,
    ok: 'Delete permanently',
    danger: true,
    run: () => {
      deleteTasks([t.id]);
      toast(`Deleted “${t.title}”`);
    },
  });
};
