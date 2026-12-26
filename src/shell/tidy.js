/* ---------- when data changes underneath the page ----------
   Another tab, device or person can delete what is open, selected or about to be clicked. */
import { LOST_FILE } from '../core/constants.js';
import { D, S, assignable, canSee, editableProjects, may, mem, proj, task, team } from '../core/store.js';
import { editedElsewhere, forgetText } from '../sync/text.js';
import { rescueDrafts } from '../ui/drafts.js';
import { mutate, toast } from '../ui/toast.js';
import { keepFields } from './idle.js';
import { render } from './render.js';

const removed = new Set();
const milestone = id => D().projects.some(p => p.milestones.some(m => m.id === id));
const exists = id =>
  Boolean(
    task(id) || proj(id) || D().savedViews.some(v => v.id === id) || milestone(id) || D().comments.some(c => c.id === id) || D().files.some(f => f.id === id),
  );
/* Drawing can wait while someone types, so buttons of something deleted may still be on the page. */
export const isGone = id => removed.has(id) && !exists(id);

/* What a dialog is about, when that is gone: 'task', 'project', 'file', 'team' or 'milestone'. */
function goneFrom(m) {
  if (m.type === 'task') {
    if (m.edit) return !task(m.edit) && 'task';
    return !may(proj(S.ui.form.project), 'edit') && !editableProjects().length && 'project';
  }
  if (m.type === 'filePreview') return !D().files.some(f => f.id === m.id) && 'file';
  if (m.type === 'team') return m.edit && !team(m.edit) && 'team';
  const project = { project: m.edit, milestone: m.project, saveView: m.pid, share: m.id }[m.type];
  if (project && !canSee(proj(project))) return 'project';
  return m.type === 'milestone' && m.id && !milestone(m.id) && 'milestone';
}
/* Closes everything about things that are gone. Answers with what kinds of things those were. */
function close() {
  const u = S.ui;
  const kinds = [];
  const p = u.pop;
  if (p && (isGone(p.id) || proj(p.id)?.locked)) {
    const kind = p.type === 'emoji' ? 'comment' : 'task';
    kinds.push(p.type === 'pstatus' || p.ctx === 'project' ? 'project' : p.type === 'ctx' && p.ctx !== 'task' ? 'item' : kind);
    u.pop = null;
  } else if (p?.sid && !task(p.id)?.subtasks.some(s => s.id === p.sid)) {
    kinds.push('subtask');
    u.pop = null;
  }
  if (u.editCell && !task(u.editCell.id)) {
    kinds.push('task');
    u.editCell = null;
  }
  u.modals = u.modals.filter(m => {
    const kind = goneFrom(m);
    if (kind) kinds.push(kind);
    return !kind;
  });
  const open = u.drawer && task(u.drawer);
  if (u.subOpen && !open?.subtasks.some(s => s.id === u.subOpen.sid)) u.subOpen = null;
  if (u.drawer && !open) {
    kinds.push('task');
    forgetText(u.drawer);
    u.drawer = null;
  }
  return kinds;
}
/* The project chosen in the dialog of a task is gone, but the task isn't. */
function moveForm() {
  const m = S.ui.modals.find(m => m.type === 'task');
  if (!m) return;
  const from = proj(S.ui.form.project);
  if (may(from, 'edit')) return;
  if (m.edit) {
    S.ui.form.project = m.was.project = task(m.edit).project;
    return;
  }
  const [{ id, name }] = editableProjects();
  const why = !from ? 'That project was deleted.' : from.locked ? 'You no longer have access to that project.' : 'You can no longer add tasks to that project.';
  const f = S.ui.form;
  f.project = id;
  if (f.assignee && !assignable(proj(id)).some(m => m.id === f.assignee)) f.assignee = null;
  toast(`${why} Your new task goes to “${name}” now.`, {
    kind: 'info',
    ms: 8000,
  });
}
const LOST = {
  task: 'That task was deleted or you no longer have access to it.',
  project: 'That project was deleted or you no longer have access to it.',
  file: LOST_FILE,
  milestone: 'That milestone was deleted.',
  team: 'That team was deleted.',
};

/* changes: what is new in S.data. before: the descriptions of tasks and projects from before it, by id. */
export function onElsewhere(changes, before) {
  for (const c of changes) {
    if (c.op === 'delete') removed.add(c.id);
    // Let in, so they may ask again if it ever closes.
    if (c.entity === 'project' && !c.data?.locked) S.ui.asked.delete(c.id);
  }
  for (const id of before.keys()) if (!exists(id)) removed.add(id);
  for (const id of S.ui.sel) if (!task(id)) S.ui.sel.delete(id);

  const edited = editedElsewhere(before, changes);
  if (edited) {
    const what =
      edited.by === D().me
        ? 'This description was changed in another tab or device.'
        : `${mem(edited.by)?.name ?? 'Someone'} changed this description while you were editing it.`;
    toast(`${what} Yours replaces it if you keep typing.`, { kind: 'info', ms: 8000 });
  }

  const kinds = close();
  moveForm();
  if (rescueDrafts()) kinds.push('comment');
  if (!kinds.length) return;
  const message = LOST[kinds.find(kind => LOST[kind])];
  if (message) toast(message, { kind: 'info' });
  // Not when it is convenient: until then someone could go on typing into something that is gone.
  keepFields(render);
}

/* Our description was saved over one that never showed here. */
export function onReplaced({ id, by, desc }) {
  if (!task(id)) return;
  toast(`${mem(by)?.name ?? 'Someone'} changed this description while you were away. Your version replaced theirs.`, {
    kind: 'info',
    ms: 15_000,
    action: 'Use theirs',
    onAction() {
      if (!S.data || !task(id)) return;
      forgetText(id);
      mutate(() => (task(id).desc = desc), { type: 'task.update', payload: { id, patch: { desc } } });
    },
  });
}
