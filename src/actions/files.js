/* =====================================================================
   ACTIONS: files and attachments
   ===================================================================== */
import { cleanName } from '../../shared/files.js';
import { LIMITS } from '../../shared/limits.js';
import { esc } from '../core/utils.js';
import { D, S, proj, task } from '../core/store.js';
import { api } from '../sync/api.js';
import { heard } from '../sync/save.js';
import { TOO_BIG, sendFiles, uploads } from '../sync/uploads.js';
import { closeModal, openModal } from '../overlays/modals.js';
import { render } from '../shell/render.js';
import { mutate, toast, undoToast } from '../ui/toast.js';
import { isShown } from '../views/files.js';
import { A, IN, confirmDlg, newId } from './actions.js';

const find = id => D().files.find(f => f.id === id);
const fileOf = el => find(el.dataset.id);

/* ---------- sending ---------- */
IN.uploadFiles = el => {
  sendFiles(el.files, el.dataset);
  el.value = ''; // so that the same file can be chosen again
};
A.retryUpload = el => uploads.retry(el.dataset.id);
A.cancelUpload = el => uploads.cancel(el.dataset.id);

/* An upload that failed says so in its row. Someone who went to another page hears it once. */
const told = new WeakSet();
export function tellFailed() {
  const news = uploads.list().filter(u => u.state === 'failed' && !told.has(u));
  for (const u of uploads.list()) if (u.state === 'failed') told.add(u);
  const missed = news.filter(u => !isShown(u));
  if (missed.length > 1) toast(`${missed.length} files weren't uploaded.`, { kind: 'err' });
  else if (missed.length) toast(`${missed[0].name} wasn't uploaded. ${missed[0].error}`, { kind: 'err', ms: 8000 });
}

/* In the dialog of a task they wait until it is saved. */
export function addToForm(files) {
  for (const file of files) {
    if (file.size > LIMITS.file) toast(`${cleanName(file.name)} is too big. ${TOO_BIG}`, { kind: 'err' });
    else S.ui.form.files.push(file);
  }
  render();
}
IN.formFiles = el => {
  addToForm(el.files);
  el.value = '';
};
A.formRmFile = el => {
  S.ui.form.files.splice(+el.dataset.i, 1);
  render();
};

/* ---------- files that are there ---------- */
A.previewFile = el => {
  if (fileOf(el)) openModal({ type: 'filePreview', id: el.dataset.id });
};
/* The link does the work. The menu closes after that, because drawing the page takes the link away. */
A.downloadFile = () => {
  setTimeout(() => {
    S.ui.pop = null;
    render();
  });
};
A.openFileTask = el => {
  closeModal();
  A.openTask(el);
};
/* Changes one field here and on the server. The file may be gone by the time someone clicks Undo. */
function change(id, field, value, command) {
  return [() => find(id) && (find(id)[field] = value), command(value)];
}
A.renameFile = el => {
  const f = fileOf(el);
  if (!f) return;
  const { id, name: was } = f;
  const rename = name => change(id, 'name', name, name => ({ type: 'file.rename', payload: { id, name } }));
  openModal({
    type: 'prompt',
    title: 'Rename file',
    label: 'File name',
    value: was,
    max: LIMITS.fileName,
    run(typed) {
      const name = cleanName(typed);
      if (!name || name === find(id)?.name || !find(id)) return;
      mutate(...rename(name));
      undoToast(`Renamed to ${name}`, ...rename(was));
    },
  });
};
/* Only takes it off the task: the project keeps the file. */
A.detachFile = el => {
  const f = fileOf(el);
  if (!f) return;
  const { id, task: was } = f;
  const attach = to => change(id, 'task', to, task => ({ type: 'file.setTask', payload: { id, task } }));
  mutate(...attach(null));
  undoToast(`Removed ${f.name} from the task. It is still in Files.`, ...attach(was));
};
/* The ids of copies that got no answer. Asking again uses the same id, so the server never makes two, unless the first
   one turned up in the meantime: then it is a new copy they want. */
const unanswered = new Map();
A.dupFile = async el => {
  const slug = D().ws.url;
  const key = `${slug}/${el.dataset.id}`;
  const before = unanswered.get(key);
  const id = before && !find(before) ? before : newId();
  unanswered.delete(key);
  S.ui.pop = null;
  render();
  try {
    const { seq } = await api(`/api/w/${slug}/files/${el.dataset.id}/copy`, { method: 'POST', body: { id } });
    heard(seq, slug);
    toast('File duplicated');
  } catch (err) {
    if (err.status === 0 || err.status >= 500) unanswered.set(key, id);
    toast(err.message, { kind: 'err' });
  }
};
A.delFile = el => {
  const f = fileOf(el);
  if (!f) return;
  const { id } = f;
  confirmDlg({
    title: 'Delete file?',
    body: `<b>${esc(f.name)}</b> will be removed from ${esc(proj(f.project)?.name)}${task(f.task) ? ' and its task' : ''}.`,
    ok: 'Delete file',
    danger: true,
    run() {
      const now = find(id);
      if (!now) return;
      mutate(() => (D().files = D().files.filter(x => x !== now)), { type: 'file.delete', payload: { id } });
      undoToast(`Deleted ${now.name}`, () => D().files.push(now), { type: 'file.restore', payload: { id } });
    },
  });
};
