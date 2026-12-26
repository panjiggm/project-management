/* =====================================================================
   ACTIONS · INPUT HANDLERS · DRAG & DROP · KEYBOARD · INIT
   ===================================================================== */
import { $, $$, TODAY, addD, dOff, esc, fmtDate, iso, parse, uid } from '../core/utils.js';
import { PR, PSTAT } from '../core/constants.js';
import {
  D,
  S,
  allTasks,
  assignable,
  canCreateProject,
  canEditTask,
  canSee,
  editableProjects,
  may,
  mem,
  proj,
  projectFromKey,
  save,
  task,
  tasksOf,
  visibleProjects,
} from '../core/store.js';
import { fileType, fsize } from '../ui/helpers.js';
import { effectiveDark } from '../core/theme.js';
import { mutate, refuse, toast, undoToast } from '../ui/toast.js';
import { retryNow } from '../sync/save.js';
import { TOO_LONG, flushText, typed } from '../sync/text.js';
import { autosize, focusKey, fxSet, go, render } from '../shell/render.js';
import { linkTo, pushAddress, replaceAddress } from '../shell/address.js';
import { start } from '../shell/boot.js';
import { viewOf } from '../shell/view-engine.js';
import { LIMITS, withSuffix } from '../../shared/limits.js';
import { makeKey } from '../../shared/project-key.js';
import { TEMPLATES } from '../../shared/templates.js';
import { closeModal, openModal } from '../overlays/modals.js';
import { closePop, openPop, tgt } from '../overlays/popovers.js';
import { strengthMeter } from '../pages/settings.js';

export const A = {},
  IN = {},
  KEY = {},
  DBL = {},
  BLUR = {};

export const newId = () => crypto.randomUUID();

/* The part of a patch that is different from what something has now. */
export const change = (item, patch) => Object.fromEntries(Object.entries(patch).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(item[k])));

/* ---------- task mutations ---------- */
/* One command holds a limited number of tasks, so a longer list becomes several. */
export function chunked(items, make) {
  const commands = [];
  for (let i = 0; i < items.length; i += LIMITS.batch) commands.push(make(items.slice(i, i + LIMITS.batch)));
  return commands;
}
const onTasks = (type, ids) => chunked(ids, ids => ({ type, payload: { ids } }));

/* Shows a new task at the end of its column. It has no number until the server has answered. */
export function addTask(values, command) {
  const t = {
    id: newId(),
    key: proj(values.project).key,
    oldKeys: [],
    title: '',
    status: 'todo',
    prevStatus: null,
    assignee: null,
    priority: 'none',
    due: null,
    start: null,
    labels: [],
    subtasks: [],
    attachments: [],
    deps: [],
    desc: '',
    estimate: null,
    created: Date.now(),
    updated: Date.now(),
    completedAt: null,
    order: Math.max(0, ...D().tasks.map(t => t.order)) + 1,
    fav: false,
    recur: null,
    archived: false,
    archivedAt: null,
    ...values,
  };
  fxSet({ added: t.id });
  mutate(() => D().tasks.push(t), command(t));
  return t;
}
export const createTask = ({ subtasks = [], ...values }) =>
  addTask({ ...values, subtasks: subtasks.map(({ id, title }) => ({ id, title, done: false, note: '', assignee: null, due: null })) }, ({ id }) => ({
    type: 'task.create',
    payload: { id, ...values, ...(subtasks.length && { subtasks: subtasks.map(({ id, title }) => ({ id, title })) }) },
  }));

function setFields(t, patch) {
  if (patch.status === 'done') {
    Object.assign(t, { completedAt: Date.now(), prevStatus: t.status });
    fxSet({ done: t.id });
  } else if (patch.status) t.completedAt = null;
  if (patch.project) t.key = proj(patch.project).key;
  Object.assign(t, patch, { updated: Date.now() });
}
function without(item, field) {
  const rest = { ...item };
  delete rest[field];
  return rest;
}
/* Changes fields of tasks: [{ id, patch }]. Only what is different is sent, and only what this person may change.
   Answers with a promise of the tasks the server added: the next one of every repeating task that was completed. */
export function updateTasks(items) {
  const known = new Set(D().tasks.map(t => t.id));
  const changed = items
    .filter(({ id }) => known.has(id))
    .map(({ id, patch }) => ({ id, patch: change(task(id), patch) }))
    .filter(({ patch }) => Object.keys(patch).length)
    .filter(({ id, patch }) => canEditTask(task(id)) && (!patch.project || may(proj(patch.project), 'edit')));
  if (!changed.length && items.some(({ id }) => known.has(id) && !canEditTask(task(id)))) refuse();
  const moved = changed.filter(({ patch }) => patch.project);
  const updated = changed.map(({ id, patch }) => ({ id, patch: without(patch, 'project') })).filter(({ patch }) => Object.keys(patch).length);
  const { done } = mutate(
    () => changed.forEach(({ id, patch }) => setFields(task(id), patch)),
    [
      ...moved.map(({ id, patch }) => ({ type: 'task.move', payload: { id, project: patch.project } })),
      ...(updated.length === 1 ? [{ type: 'task.update', payload: updated[0] }] : chunked(updated, items => ({ type: 'task.bulkUpdate', payload: { items } }))),
    ],
  );
  return done.then(({ changes }) => changes.filter(c => c.entity === 'task' && c.op === 'put' && !known.has(c.id)).map(c => c.data));
}
export async function updateTask(id, patch) {
  if (id === '__form') {
    const f = Object.assign(S.ui.form, patch);
    if (!assignable(proj(f.project)).some(m => m.id === f.assignee)) f.assignee = null;
    return render();
  }
  sayNext(await updateTasks([{ id, patch }]));
}
const sayNext = tasks => tasks.forEach(t => toast(`Next “${t.title}” scheduled for ${fmtDate(t.due)}`, { kind: 'info' }));
/* A message whose Undo gives tasks their old status back. The next repeating ones, which came with the change, go away again. */
function undoStatus(msg, before, added) {
  let next = [];
  added.then(tasks => (next = tasks.map(t => t.id)));
  const items = before.map(({ id, status }) => ({ id, patch: { status } }));
  undoToast(msg, () => {
    for (const { id, patch } of items) if (task(id)) setFields(task(id), patch);
    D().tasks = D().tasks.filter(t => !next.includes(t.id));
  }, [
    ...(items.length === 1 ? [{ type: 'task.update', payload: items[0] }] : chunked(items, items => ({ type: 'task.bulkUpdate', payload: { items } }))),
    () => (next.length ? { type: 'task.delete', payload: { ids: next } } : null),
  ]);
}
export function confirmDlg(o) {
  S.ui.confirmText = '';
  openModal({ type: 'confirm', ...o });
}
export async function copy(text, msg = 'Link copied') {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
  } catch {
    toast("Copy isn't available here — " + text, { kind: 'info', ms: 6000 });
  }
}
export function loadingBtn(id, ms, fn) {
  const b = document.getElementById(id);
  if (b) {
    b.classList.add('is-loading');
    b.setAttribute('aria-busy', 'true');
  }
  setTimeout(fn, ms);
}
export function curProjectId() {
  if (S.ui.route === 'project') return S.ui.params.id;
  return null;
}

/* ---------- navigation ---------- */
A.go = el => {
  const r = el.dataset.r;
  const p = {};
  if (el.dataset.id) p.id = el.dataset.id;
  if (el.dataset.tab) p.tab = el.dataset.tab;
  else if (r === 'project') p.tab = S.prefs.defaultTab || 'board';
  if (el.dataset.sec) p.sec = el.dataset.sec;
  S.ui.palette = null;
  const tabOnly = r === 'project' && S.ui.route === 'project' && S.ui.params.id === p.id;
  go(r, p, { tab: tabOnly });
};
A.back = () => {
  if (history.state?.n) history.back();
  else go('home');
};
A.ownHome = () => {
  pushAddress('/');
  start();
};
A.reload = () => (S.ui.boot === 'error' ? start() : render());
A.openProject = el => go('project', { id: el.dataset.id, tab: S.prefs.defaultTab || 'board' });
A.set = el => {
  const k = el.dataset.k;
  let v = el.dataset.v;
  if (/Tab$|Cat$|Mode$|View$/.test(k)) fxSet({ tabs: true });
  if (k === 'inboxSel' && !v) v = null;
  S.ui[k] = v;
  if (k === 'membersTab' || k === 'searchCat') S.ui.pop = null;
  render();
};
A.toggleSide = () => {
  S.ui.collapsed = !S.ui.collapsed;
  save();
  render();
};
A.openMnav = () => {
  S.ui.mnav = true;
  render();
};
A.closeMnav = () => {
  S.ui.mnav = false;
  render();
};
A.toggleExpand = el => {
  S.ui.expanded[el.dataset.id] = !S.ui.expanded[el.dataset.id];
  render();
};
A.goTasks = el => {
  const f = el.dataset.f;
  const v = viewOf('tasks');
  v.mode = 'list';
  v.filters =
    f === 'open'
      ? [{ f: 'status', op: 'not', v: ['done'] }]
      : f === 'done'
        ? [
            { f: 'status', op: 'is', v: ['done'] },
            { f: 'updated', op: 'is', v: ['7'] },
          ]
        : f === 'overdue'
          ? [{ f: 'due', op: 'is', v: ['overdue'] }]
          : [];
  go('tasks');
};
A.goFilteredList = el => {
  const v = viewOf('p:' + el.dataset.id);
  v.filters = [{ f: 'status', op: 'is', v: [el.dataset.st] }];
  v.group = 'status';
  go('project', { id: el.dataset.id, tab: 'list' }, { tab: true });
};

/* ---------- theme ---------- */
A.setTheme = el => {
  S.prefs.theme = el.dataset.v;
  save();
  render();
};
A.toggleDark = () => {
  S.prefs.theme = effectiveDark() ? 'light' : 'dark';
  save();
  S.ui.palette = null;
  render();
  toast(effectiveDark() ? 'Dark mode on' : 'Light mode on', { kind: 'info', ms: 1800 });
};
A.setPref = el => {
  S.prefs[el.dataset.k] = el.dataset.v;
  save();
  render();
};

/* ---------- popovers ---------- */
A.pop = el => {
  const d = el.dataset;
  const p = S.ui.pop;
  if (p && p.type === d.pop && p.id === d.id && p.key === d.key && p.sid === d.sid && p.i == (d.i != null ? +d.i : undefined) && p.field === d.field) {
    closePop();
    return;
  }
  openPop(el);
};
A.ctxBtn = el => {
  const r = el.getBoundingClientRect();
  const d = el.dataset;
  const p = S.ui.pop;
  if (p && p.type === 'ctx' && p.id === d.id && p.ctx === d.ctx) {
    closePop();
    return;
  }
  S.ui.pop = { type: 'ctx', ctx: d.ctx, id: d.id, key: d.key, vid: d.vid, x: r.left, y: r.bottom + 4, top: r.top, w: r.width };
  render();
};
A.popPick = el => {
  const p = S.ui.pop;
  let v = el.dataset.v;
  if (p.type === 'subassignee' || (p.type === 'date' && p.field === 'subdue')) {
    const sub = task(p.id)?.subtasks.find(s => s.id === p.sid);
    if (!sub) return;
    S.ui.pop = null;
    updateSubtask(p.id, sub.id, { [p.type === 'subassignee' ? 'assignee' : 'due']: v || null });
    return;
  }
  if (p.type === 'pstatus') {
    S.ui.pop = null;
    updateProject(p.id, { status: v });
    toast(`${proj(p.id).name} marked ${PSTAT[v].name}`);
    return;
  }
  if (p.type === 'role') {
    const m = mem(p.id);
    mutate(() => {
      m.role = v;
    });
    S.ui.pop = null;
    render();
    toast(`${m.name} is now ${v === 'Admin' ? 'an' : 'a'} ${v}`);
    return;
  }
  const field = { status: 'status', priority: 'priority', assignee: 'assignee', project: 'project', recur: 'recur', estimate: 'estimate', date: p.field }[
    p.type
  ];
  if (!field) return;
  if (field === 'assignee' && !v) v = null;
  if (field === 'recur' && v === 'Does not repeat') v = null;
  if ((field === 'estimate' || field === 'due' || field === 'start') && !v) v = null;
  S.ui.pop = null;
  const patch = { [field]: v };
  if (field === 'due' && v && p.id !== '__form') {
    const t = task(p.id);
    if (t.start && t.start > v) patch.start = v;
  }
  updateTask(p.id, patch);
};
A.popToggleLabel = el => {
  const p = S.ui.pop;
  const t = tgt(p);
  const v = el.dataset.v;
  const labels = t.labels.includes(v) ? t.labels.filter(x => x !== v) : [...t.labels, v];
  updateTask(p.id, { labels });
};
A.popToggleDep = el => {
  const p = S.ui.pop;
  const t = task(p.id);
  const v = el.dataset.v;
  updateTask(p.id, { deps: t.deps.includes(v) ? t.deps.filter(x => x !== v) : [...t.deps, v] });
};
A.popMonth = el => {
  const p = S.ui.pop;
  const m = parse(p.m);
  p.m = iso(new Date(m.getFullYear(), m.getMonth() + +el.dataset.d, 1));
  render();
};
IN.popQ = el => {
  if (S.ui.pop) {
    S.ui.pop.q = el.value;
    render();
  }
};
export const ctxTo = type => () => {
  S.ui.pop = { ...S.ui.pop, type, q: '' };
  if (type === 'date') S.ui.pop.m = iso(TODAY);
  render();
};
A.ctxStatus = ctxTo('status');
A.ctxAssign = ctxTo('assignee');
A.ctxPrio = ctxTo('priority');
A.ctxMove = ctxTo('project');
A.ctxRole = ctxTo('role');

/* ---------- tasks ---------- */
A.openTask = el => {
  const id = el.dataset.id;
  if (!task(id)) return;
  if (!canSee(proj(task(id).project))) {
    toast("You don't have access to that task", { kind: 'err' });
    return;
  }
  flushText();
  if (!S.ui.drawer || !document.activeElement?.closest?.('.drawer')) S.ui.drawerOpener = el.isConnected ? focusKey(el) : S.ui.drawerOpener;
  S.ui.drawer = id;
  S.ui.drawerFull = S.prefs.openTasks === 'full' || (S.ui.drawerFull && S.ui.drawer === id);
  S.ui.pop = null;
  S.ui.palette = null;
  S.ui.modals = [];
  S.ui.mention = null;
  S.ui.subOpen = null;
  S.ui.drawerTab = S.ui.drawerTab || 'comments';
  render();
  const dr = $('.drawer');
  if (dr && !dr.contains(document.activeElement)) dr.focus({ preventScroll: true });
};
A.closeDrawer = () => {
  flushText();
  S.ui.drawer = null;
  S.ui.drawerFull = false;
  S.ui.subOpen = null;
  render();
};
A.skipToContent = () => {
  const c = $('#main-content');
  c?.focus();
};
A.projUp = el => A._projMove(el, -1);
A.projDown = el => A._projMove(el, 1);
A._projMove = (el, d) => {
  const vis = visibleProjects().map(p => p.id);
  const i = vis.indexOf(el.dataset.id);
  const j = i + d;
  if (j < 0 || j >= vis.length) return;
  const o = [...D().projOrder];
  const a = o.indexOf(vis[i]),
    b = o.indexOf(vis[j]);
  [o[a], o[b]] = [o[b], o[a]];
  S.ui.pop = null;
  orderProjects(o);
  toast(`Moved ${proj(el.dataset.id).name} ${d < 0 ? 'up' : 'down'}`, { ms: 1600 });
};
/* Puts the projects in the sidebar in this order. */
export const orderProjects = order => mutate(() => (D().projOrder = order), { type: 'project.reorder', payload: { order } });
A.toggleDrawerFull = () => {
  S.ui.drawerFull = !S.ui.drawerFull;
  render();
};
A.toggleDone = el => {
  const t = task(el.dataset.id);
  if (!t) return;
  S.ui.pop = null;
  if (t.status === 'done') return updateTask(t.id, { status: t.prevStatus && t.prevStatus !== 'done' ? t.prevStatus : 'todo' });
  const before = [{ id: t.id, status: t.status }];
  const added = updateTasks([{ id: t.id, patch: { status: 'done' } }]);
  undoStatus(`Completed “${t.title}”`, before, added);
  added.then(sayNext);
};
const setFavorite = (kind, item) => {
  const on = !item.fav;
  S.ui.pop = null;
  mutate(() => (item.fav = on), { type: 'favorite.set', payload: { kind, id: item.id, on } });
  return on;
};
A.toggleFavTask = el => toast(setFavorite('task', task(el.dataset.id)) ? 'Added to favorites' : 'Removed from favorites', { ms: 1800 });
A.toggleFavProj = el => {
  const p = proj(el.dataset.id);
  toast(setFavorite('project', p) ? `Added ${p.name} to favorites` : 'Removed from favorites', { ms: 1800 });
};
A.copyLink = el => {
  S.ui.pop = null;
  render();
  const d = el.dataset;
  if (task(d.id)?.key === proj(task(d.id)?.project)?.key) {
    toast('Still saving. Try again in a moment.', { kind: 'info' });
    return;
  }
  const file = D().files.find(f => f.id === d.fid);
  const pid = d.pid || file?.project || d.id;
  const path = task(d.id)
    ? linkTo('task', { key: task(d.id).key })
    : proj(pid)
      ? linkTo('project', { id: pid, tab: file ? 'files' : undefined })
      : linkTo('home');
  copy(location.origin + path);
};
A.copyText = el => copy(el.dataset.text, 'Copied to clipboard');
A.copyEmail = el => {
  S.ui.pop = null;
  render();
  copy(mem(el.dataset.id).email, 'Email copied');
};
A.dupTask = el => {
  const { id, ...t } = task(el.dataset.id);
  S.ui.pop = null;
  const { project, status, assignee, priority, due, start, labels, deps, desc, estimate, recur, completedAt, prevStatus } = t;
  const subtasks = t.subtasks.map(s => ({ ...s, id: newId() }));
  const copy = addTask(
    {
      ...{ project, status, assignee, priority, due, start, labels, deps, desc, estimate, recur, completedAt, prevStatus },
      title: withSuffix(t.title, ' (copy)', LIMITS.title),
      subtasks,
    },
    ({ id: newId }) => ({ type: 'task.duplicate', payload: { id, newId, subtaskIds: subtasks.map(s => s.id) } }),
  );
  toast('Task duplicated', { action: 'Open', onAction: () => A.openTask(taskEl(copy.id)) });
};
export const taskEl = id => ({ dataset: { id } });

/* What it takes to put tasks in the archive, or out of it: the change and its commands. */
export const archiving = (ids, on) => [
  () => ids.forEach(id => Object.assign(task(id) ?? {}, { archived: on, archivedAt: on ? Date.now() : null })),
  onTasks(on ? 'task.archive' : 'task.unarchive', ids),
];
A.archiveTask = el => {
  const t = task(el.dataset.id);
  S.ui.pop = null;
  if (S.ui.drawer === t.id) S.ui.drawer = null;
  mutate(...archiving([t.id], true));
  undoToast(`Archived “${t.title}”`, ...archiving([t.id], false));
};
/* Answers with what it takes to undo it. */
export function deleteTasks(ids) {
  const set = new Set(ids);
  const gone = D().tasks.filter(t => set.has(t.id));
  const waiting = D()
    .tasks.filter(t => t.deps.some(d => set.has(d)))
    .map(({ id, deps }) => ({ id, deps }));
  const known = gone.map(t => t.id);
  if (set.has(S.ui.drawer)) S.ui.drawer = null;
  ids.forEach(id => S.ui.sel.delete(id));
  mutate(
    () => {
      D().tasks = D().tasks.filter(t => !set.has(t.id));
      D().tasks.forEach(t => (t.deps = t.deps.filter(d => !set.has(d))));
    },
    onTasks('task.delete', known),
  );
  return [
    () => {
      D().tasks.push(...gone);
      for (const { id, deps } of waiting) if (task(id)) task(id).deps = deps;
    },
    onTasks('task.restore', known),
  ];
}
A.delTask = el => {
  const t = task(el.dataset.id);
  S.ui.pop = null;
  if (!t) return;
  const run = () => undoToast(`Deleted “${t.title}”`, ...deleteTasks([t.id]));
  if (S.prefs.confirmDel === false && !el.dataset.demo) return run();
  confirmDlg({
    title: 'Delete task?',
    body: `<b>${esc(t.title)}</b>${t.subtasks.length ? ` and its ${t.subtasks.length} subtask${t.subtasks.length === 1 ? '' : 's'}` : ''} will be deleted.`,
    ok: 'Delete task',
    danger: true,
    run,
  });
};
const plainText = html =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
A.editTask = el => {
  const t = task(el.dataset.id);
  if (!t) return;
  S.ui.form = {
    title: t.title,
    desc: plainText(t.desc),
    project: t.project,
    status: t.status,
    assignee: t.assignee,
    priority: t.priority,
    due: t.due,
    start: t.start,
    labels: [...t.labels],
    subtasks: t.subtasks.map(s => ({ ...s })),
    removed: [],
    files: [],
    recur: t.recur,
    more: false,
  };
  S.ui.errors = {};
  openModal({ type: 'task', edit: t.id, was: { ...S.ui.form } });
};
const noProject = () => refuse(canCreateProject() ? 'Create a project first' : "You can't add tasks to any project yet.");
A.newTask = el => {
  const d = el?.dataset || {};
  const wanted = d.project || curProjectId() || projectFromKey(S.ui.composer?.ctx) || (S.ui.drawer && task(S.ui.drawer)?.project);
  const open = editableProjects();
  const pid = (open.find(p => p.id === wanted) || open.find(p => p.status !== 'complete') || open[0])?.id;
  if (!pid) return noProject();
  S.ui.form = {
    title: '',
    desc: '',
    project: pid,
    status: 'todo',
    assignee: d.assignee || D().me,
    priority: 'medium',
    due: d.due || null,
    start: null,
    labels: [],
    subtasks: [],
    removed: [],
    files: [],
    recur: null,
    more: S.ui.form?.more || false,
  };
  S.ui.errors = {};
  openModal({ type: 'task' });
};
IN.form = el => {
  S.ui.form[el.dataset.f] = el.value;
  if (el.dataset.f === 'title' && S.ui.errors.title && el.value.trim()) {
    S.ui.errors.title = null;
    render();
  }
};
IN.formMore = el => {
  S.ui.form.more = el.checked;
};
IN.formFiles = el => {
  [...el.files].forEach(f => S.ui.form.files.push({ name: f.name, size: fsize(f.size), type: fileType(f.name) }));
  render();
};
KEY.formAddSub = el => {
  const v = el.value.trim();
  if (!v) return;
  S.ui.form.subtasks.push({ id: newId(), title: v, done: false, fresh: true });
  render();
  setTimeout(() => $('#f-sub')?.focus(), 0);
};
A.formRmSub = el => {
  S.ui.form.removed.push(...S.ui.form.subtasks.splice(+el.dataset.i, 1));
  render();
};
A.formRmFile = el => {
  S.ui.form.files.splice(+el.dataset.i, 1);
  render();
};
A.submitTask = () => {
  const m = S.ui.modals[S.ui.modals.length - 1];
  const f = S.ui.form;
  const title = ($('#f-title')?.value ?? f.title).trim();
  f.title = title;
  f.desc = $('#f-desc')?.value ?? f.desc;
  if (!title) {
    S.ui.errors.title = 'Give the task a name';
    render();
    $('#f-title')?.focus();
    return;
  }
  S.ui.errors = {};
  const files = f.files.map(x => ({ id: uid('a'), name: x.name, type: x.type, size: x.size, by: D().me, at: Date.now() }));
  const base = {
    title,
    project: f.project,
    status: f.status,
    assignee: f.assignee,
    priority: f.priority,
    due: f.due,
    start: f.start && f.due && f.start > f.due ? f.due : f.start,
    labels: f.labels,
    recur: f.recur,
  };
  const desc = f.desc ? `<p>${esc(f.desc)}</p>` : '';
  if (desc.length > LIMITS.desc) {
    toast(TOO_LONG, { kind: 'err' });
    return;
  }
  if (m.edit) {
    const t = task(m.edit);
    S.ui.modals.pop();
    if (!t) return render();
    // Only what was changed here: the rest may have changed elsewhere in the meantime.
    const patch = { ...change(m.was, base), ...(f.desc !== m.was.desc && { desc }) };
    const { start, due } = { ...t, ...patch };
    if (start && due && start > due) patch.start = due;
    updateTask(t.id, patch);
    for (const { id } of f.removed) if (t.subtasks.some(s => s.id === id)) removeSubtask(t.id, id);
    for (const { id, title, fresh } of f.subtasks) if (fresh) addSubtask(t.id, title, id);
    if (files.length) mutate(() => t.attachments.push(...files));
    toast('Changes saved');
    return;
  }
  const t = createTask({ ...base, desc, subtasks: f.subtasks });
  if (files.length)
    mutate(() => {
      t.attachments.push(...files);
      files.forEach(x => D().files.unshift({ ...x, project: t.project, task: t.id }));
    });
  if (f.more) {
    Object.assign(f, { title: '', desc: '', subtasks: [], removed: [], files: [] });
    render();
    setTimeout(() => $('#f-title')?.focus(), 0);
    toast(`Created “${title}”`, { ms: 2000 });
    return;
  }
  S.ui.modals.pop();
  render();
  toast(`Created “${title}” in ${proj(t.project).name}`, { action: 'Open', onAction: () => A.openTask(taskEl(t.id)) });
};

/* inline composer */
A.startComposer = el => {
  S.ui.composer = { ctx: el.dataset.ctx, group: el.dataset.group, gb: JSON.parse(el.dataset.gb || '{}') };
  S.ui.pop = null;
  render();
  setTimeout(() => $('#composer-in')?.focus(), 0);
};
A.cancelComposer = () => {
  S.ui.composer = null;
  render();
};
KEY.commitComposer = () => A.commitComposer();
A.commitComposer = () => {
  const c = S.ui.composer;
  const el = $('#composer-in');
  const v = el?.value.trim();
  if (!c) return;
  if (!v) {
    A.cancelComposer();
    return;
  }
  const f = { title: v, ...c.gb };
  f.project = f.project || projectFromKey(c.ctx) || curProjectId() || editableProjects()[0]?.id;
  if (!f.project) return noProject();
  if (proj(f.project) && !may(proj(f.project), 'edit')) return refuse();
  if (!proj(f.project)) {
    A.cancelComposer();
    toast('That project was deleted or you no longer have access to it.', { kind: 'info' });
    return;
  }
  if (c.ctx === 'mytasks') f.assignee = D().me;
  createTask(f);
  setTimeout(() => $('#composer-in')?.focus(), 0);
};
KEY.commitTitle = el => DBL._commitTitle(el);
DBL.editTitle = el => {
  const row = el.closest('[data-task-row]');
  if (!row) return;
  S.ui.drawer = null;
  S.ui.editCell = { id: row.dataset.taskRow, f: 'title' };
  render();
  const i = $('#edit-title');
  if (i) {
    i.focus();
    i.select();
  }
};
DBL._commitTitle = el => {
  const c = S.ui.editCell;
  if (!c) return;
  S.ui.editCell = null;
  const v = el.value.trim();
  if (v && v !== task(c.id).title) updateTask(c.id, { title: v });
  else render();
};
DBL.editCell = el => {
  S.ui.drawer = null;
  S.ui.editCell = { id: el.dataset.id || el.closest('[data-id]').dataset.id, f: el.dataset.f };
  render();
  const i = $('#edit-cell');
  if (i) {
    i.focus();
    i.select();
  }
};
A.editCell = el => DBL.editCell(el);
KEY.commitCell = el => {
  const c = S.ui.editCell;
  if (!c) return;
  S.ui.editCell = null;
  const v = el.value.trim();
  if (v) updateTask(c.id, { title: v });
  else render();
};
BLUR.commitCell = el => KEY.commitCell(el);
BLUR.commitTitle = el => DBL._commitTitle(el);
BLUR.commitDrawerTitle = el => {
  const t = task(el.dataset.id);
  const v = el.value.trim();
  if (t && v && v !== t.title) updateTask(t.id, { title: v });
};
KEY.blur = el => el.blur();

/* subtasks */
const subtaskOf = (taskId, id) => task(taskId)?.subtasks.find(s => s.id === id);
export function updateSubtask(taskId, id, patch) {
  mutate(
    () => {
      Object.assign(subtaskOf(taskId, id), patch);
      task(taskId).updated = Date.now();
    },
    { type: 'subtask.update', payload: { id, patch } },
  );
}
function addSubtask(taskId, title, id = newId()) {
  fxSet({ added: id });
  mutate(() => task(taskId).subtasks.push({ id, title, done: false, note: '', assignee: null, due: null }), {
    type: 'subtask.create',
    payload: { id, task: taskId, title },
  });
}
/* Answers with what it takes to undo it. */
function removeSubtask(taskId, id) {
  const { subtasks } = task(taskId);
  const at = subtasks.findIndex(s => s.id === id);
  const gone = subtasks[at];
  mutate(() => (task(taskId).subtasks = subtasks.filter(s => s !== gone)), { type: 'subtask.delete', payload: { id } });
  return [() => task(taskId)?.subtasks.splice(at, 0, gone), { type: 'subtask.restore', payload: { id } }];
}
A.toggleSub = el => {
  const { id, sid } = el.dataset;
  const s = subtaskOf(id, sid);
  if (!s.done) fxSet({ done: s.id });
  updateSubtask(id, sid, { done: !s.done });
};
A.rmSub = el => {
  const { id, sid } = el.dataset;
  const { title } = subtaskOf(id, sid);
  undoToast(`Deleted “${title}”`, ...removeSubtask(id, sid));
};
KEY.addSub = el => {
  const v = el.value.trim();
  if (!v) return;
  addSubtask(el.dataset.id, v);
  setTimeout(() => $('#d-sub')?.focus(), 0);
};
A.expandRow = el => {
  S.ui.openTasks[el.dataset.id] = !S.ui.openTasks[el.dataset.id];
  render();
};

/* attachments */
A.rmAttach = el => {
  const t = task(el.dataset.id);
  const f = t.attachments.find(a => a.id === el.dataset.aid);
  mutate(() => {
    t.attachments = t.attachments.filter(a => a.id !== el.dataset.aid);
  });
  toast(`Removed ${f.name}`);
};
A.filePreview = el => {
  const t = task(el.dataset.tid);
  const f = t.attachments.find(a => a.id === el.dataset.aid);
  openModal({ type: 'filePreview', file: f, tid: t.id });
};
A.previewFile = el => {
  const f = D().files.find(x => x.id === el.dataset.id);
  S.ui.pop = null;
  if (f) openModal({ type: 'filePreview', file: f, tid: f.task });
};
export function handleFiles(files, ctx) {
  if (!files || !files.length) return;
  S.ui.uploads = S.ui.uploads || [];
  [...files].forEach(file => {
    const up = { id: uid('u'), name: file.name, size: fsize(file.size), project: ctx.project, task: ctx.task, pct: 0 };
    S.ui.uploads.push(up);
    const iv = setInterval(() => {
      up.pct = Math.min(100, up.pct + 9 + Math.round(Math.random() * 22));
      const bar = document.getElementById('upbar-' + up.id),
        pc = document.getElementById('upct-' + up.id);
      if (bar) bar.style.setProperty('--p', up.pct / 100);
      if (pc) pc.textContent = up.pct + '%';
      if (up.pct >= 100) {
        clearInterval(iv);
        S.ui.uploads = S.ui.uploads.filter(x => x !== up);
        const rec = { id: uid('f'), name: up.name, type: fileType(up.name), size: up.size, by: D().me, at: Date.now() };
        D().files.unshift({ ...rec, project: up.project, task: up.task || null });
        if (up.task) {
          const t = task(up.task);
          t.attachments.push(rec);
        }
        save();
        render();
        toast(`Uploaded ${up.name}`);
      }
    }, 220);
  });
  render();
}
IN.uploadFiles = el => {
  handleFiles(el.files, { project: el.dataset.project, task: el.dataset.task });
  el.value = '';
};

/* comments */
IN.draft = el => {
  const id = el.dataset.id;
  S.ui.drafts[id] = el.value;
  const before = el.value.slice(0, el.selectionStart);
  const m = before.match(/(?:^|\s)@([A-Za-z]*)$/);
  const prev = JSON.stringify(S.ui.mention);
  S.ui.mention = m ? { tid: id, q: m[1] } : null;
  if (prev !== JSON.stringify(S.ui.mention)) render();
  if (el.dataset.autosize != null) autosize(el);
};
A.pickMention = el => {
  const id = el.dataset.id;
  const d = S.ui.drafts[id] || '';
  S.ui.drafts[id] = d.replace(/@([A-Za-z]*)$/, '@' + el.dataset.name + ' ');
  S.ui.mention = null;
  render();
  const ta = $('#d-cmt');
  if (ta) {
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
};
A.insertAt = el => {
  const id = el.dataset.id;
  const d = S.ui.drafts[id] || '';
  S.ui.drafts[id] = d + (d && !d.endsWith(' ') ? ' @' : '@');
  S.ui.mention = { tid: id, q: '' };
  render();
  const ta = $('#d-cmt');
  if (ta) {
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
};
KEY.postComment = el => A.postComment(el);
A.postComment = el => {
  const id = el.dataset.id;
  const txt = (S.ui.drafts[id] || '').trim();
  if (!txt) {
    $('#d-cmt, #inbox-reply')?.focus();
    return;
  }
  if (
    mutate(() => {
      D().comments.push({ id: uid('c'), task: id, by: D().me, at: Date.now(), text: txt, re: {} });
      S.ui.drafts[id] = '';
      S.ui.mention = null;
      S.ui.drawerTab = 'comments';
    })
  ) {
    if (S.ui.route === 'inbox') toast('Reply posted');
  }
};
A.delComment = el => {
  const c = D().comments.find(x => x.id === el.dataset.id);
  mutate(() => (D().comments = D().comments.filter(x => x !== c)));
  undoToast('Comment deleted', () => D().comments.push(c));
};
A.react = el => {
  const c = D().comments.find(x => x.id === el.dataset.id);
  const e = el.dataset.e;
  S.ui.pop = null;
  mutate(() => {
    c.re = c.re || {};
    const l = c.re[e] || [];
    c.re[e] = l.includes(D().me) ? l.filter(x => x !== D().me) : [...l, D().me];
  });
};

/* rich text description */
document.addEventListener('mousedown', e => {
  const b = e.target.closest('[data-cmd]');
  if (!b) return;
  e.preventDefault();
  const [cmd, arg] = b.dataset.cmd.split(':');
  if (cmd === 'createLink') {
    const s = String(getSelection());
    if (/^https?:\/\//.test(s)) document.execCommand('createLink', false, s);
    else toast('Select a URL starting with https:// to turn it into a link', { kind: 'info' });
  } else document.execCommand(cmd, false, arg ? `<${arg}>` : null);
  const ed = $('#d-desc');
  if (ed) typed('task', ed.dataset.rte, ed.innerHTML);
});
document.addEventListener('input', e => {
  const ed = e.target.closest?.('[data-rte]');
  if (ed && task(ed.dataset.rte)) typed('task', ed.dataset.rte, ed.innerHTML);
});
document.addEventListener('focusout', e => e.target.closest?.('[data-rte], #s-note') && flushText());

/* selection & bulk */
A.selRow = el => {
  const id = el.dataset.id;
  S.ui.sel.has(id) ? S.ui.sel.delete(id) : S.ui.sel.add(id);
  render();
};
A.selAll = el => {
  const ids = $$('[data-task-row]', el.closest('.tlist'))
    .map(r => r.dataset.taskRow)
    .filter(id => canEditTask(task(id)));
  const all = ids.every(i => S.ui.sel.has(i));
  ids.forEach(i => (all ? S.ui.sel.delete(i) : S.ui.sel.add(i)));
  render();
};
A.clearSel = () => {
  S.ui.sel.clear();
  render();
};
const changeable = () => [...S.ui.sel].filter(id => canEditTask(task(id)));
A.bulkSet = el => {
  const { f, v } = el.dataset;
  const ids = changeable();
  const left = S.ui.sel.size - ids.length;
  S.ui.pop = null;
  if (!ids.length) return refuse();
  updateTasks(ids.map(id => ({ id, patch: { [f]: v || null } })));
  const rest = left && `. You can't change the other ${left > 1 ? left : 'one'}.`;
  toast(`Updated ${ids.length} task${ids.length > 1 ? 's' : ''}${rest || ''}`);
};
A.bulkDelete = () => {
  const ids = changeable();
  if (!ids.length) return refuse();
  confirmDlg({
    title: `Delete ${ids.length} task${ids.length > 1 ? 's' : ''}?`,
    body: 'The selected tasks and their subtasks will be deleted.',
    ok: `Delete ${ids.length} task${ids.length > 1 ? 's' : ''}`,
    danger: true,
    run: () => undoToast(`Deleted ${ids.length} task${ids.length > 1 ? 's' : ''}`, ...deleteTasks(ids)),
  });
};

/* views: sort, group, filters, columns */
A.sortBy = el => {
  const v = viewOf(el.dataset.key);
  const f = el.dataset.f;
  if (S.ui.justResized) return;
  v.sort = v.sort.f === f ? { f, dir: -v.sort.dir } : { f, dir: 1 };
  save();
  render();
};
A.setSort = el => {
  const v = viewOf(el.dataset.key);
  v.sort = { f: el.dataset.v, dir: v.sort.dir || 1 };
  S.ui.pop = null;
  save();
  render();
};
A.setSortDir = el => {
  viewOf(el.dataset.key).sort.dir = +el.dataset.v;
  save();
  render();
};
A.setGroup = el => {
  viewOf(el.dataset.key).group = el.dataset.v;
  S.ui.pop = null;
  save();
  render();
};
A.toggleGroup = el => {
  const gk = el.dataset.gk;
  S.ui.collapsedGroups[gk] = el.getAttribute('aria-expanded') === 'true';
  render();
};
A.setViewMode = el => {
  viewOf(el.dataset.key).mode = el.dataset.v;
  save();
  render();
};
A.toggleCol2 = el => {
  const v = viewOf(el.dataset.key);
  const c = el.dataset.v;
  v.hidden = v.hidden.includes(c) ? v.hidden.filter(x => x !== c) : [...v.hidden, c];
  save();
  render();
};
A.resetCols = el => {
  viewOf(el.dataset.key).colW = {};
  S.ui.pop = null;
  save();
  render();
};
IN.viewQ = el => {
  viewOf(el.dataset.key).q = el.value;
  render();
};
A.addFilter = el => {
  const v = viewOf(el.dataset.key);
  v.filters.push({ f: el.dataset.f, op: 'is', v: [] });
  if (S.ui.pop?.type === 'filter') S.ui.pop.edit = v.filters.length - 1;
  else {
    const r = el.getBoundingClientRect();
    S.ui.pop = { type: 'filter', key: el.dataset.key, x: r.left, y: r.bottom + 4, edit: v.filters.length - 1 };
  }
  save();
  render();
};
A.fEdit = el => {
  const p = S.ui.pop;
  p.edit = p.edit === +el.dataset.i ? null : +el.dataset.i;
  render();
};
A.fToggleVal = el => {
  const f = viewOf(el.dataset.key).filters[+el.dataset.i];
  const x = el.dataset.v;
  f.v = f.v.includes(x) ? f.v.filter(y => y !== x) : [...f.v, x];
  save();
  render();
};
A.rmFilter = el => {
  const v = viewOf(el.dataset.key);
  v.filters.splice(+el.dataset.i, 1);
  if (S.ui.pop && S.ui.pop.type === 'fvals') S.ui.pop = null;
  if (S.ui.pop?.type === 'filter') S.ui.pop.edit = null;
  save();
  render();
};
A.clearFilters = el => {
  const v = viewOf(el.dataset.key);
  v.filters = [];
  v.q = '';
  S.ui.pop = null;
  save();
  render();
};
IN.fField = el => {
  const f = viewOf(el.dataset.key).filters[+el.dataset.i];
  f.f = el.value;
  f.v = [];
  S.ui.pop.edit = +el.dataset.i;
  save();
  render();
};
IN.fOp = el => {
  viewOf(el.dataset.key).filters[+el.dataset.i].op = el.value;
  save();
  render();
};
A.saveView = el => {
  const k = 'p:' + el.dataset.id;
  openModal({ type: 'saveView', pid: el.dataset.id, nf: viewOf(k).filters.length });
};
A.saveViewSubmit = () => {
  const m = S.ui.modals[S.ui.modals.length - 1];
  const name = $('#sv-name').value.trim() || 'Untitled view';
  const type = $('#sv-type').value;
  const sv = { id: newId(), project: m.pid, name, type, filters: structuredClone(viewOf('p:' + m.pid).filters) };
  S.ui.modals.pop();
  mutate(() => D().savedViews.push(sv), { type: 'view.create', payload: structuredClone(sv) });
  go('project', { id: m.pid, tab: 'v:' + sv.id }, { tab: true });
  toast(`Saved view “${name}”`);
};
A.renameView = el => {
  const { id, name } = savedView(el.dataset.id);
  S.ui.pop = null;
  openModal({
    type: 'prompt',
    title: 'Rename view',
    label: 'View name',
    value: name,
    max: LIMITS.name,
    run: name => {
      if (name && savedView(id)) mutate(() => (savedView(id).name = name), { type: 'view.rename', payload: { id, name } });
    },
  });
};
A.delView = el => {
  const v = savedView(el.dataset.id);
  S.ui.pop = null;
  mutate(() => (D().savedViews = D().savedViews.filter(x => x !== v)), { type: 'view.delete', payload: { id: v.id } });
  if (S.ui.params.tab === 'v:' + v.id) go('project', { id: v.project, tab: 'list' }, { tab: true });
  toast(`Deleted view “${v.name}”`);
};
const savedView = id => D().savedViews.find(v => v.id === id);

/* board column menu */
A.toggleCol = el => {
  delete S.ui.collapsedCols[el.dataset.ck];
  render();
};
A.colCollapse = el => {
  S.ui.collapsedCols[S.ui.pop.key + ':' + el.dataset.id] = true;
  S.ui.pop = null;
  render();
};
A.colAdd = el => {
  const key = S.ui.pop.key;
  const pid = projectFromKey(key);
  S.ui.pop = null;
  A.startComposer({ dataset: { ctx: key, group: el.dataset.id, gb: JSON.stringify({ status: el.dataset.id, ...(pid ? { project: pid } : {}) }) } });
};
/* The tasks in a column that this person may change. */
export function colTasks(key, st) {
  const pid = projectFromKey(key);
  return (pid ? tasksOf(pid) : allTasks()).filter(t => t.status === st && canEditTask(t));
}
A.colDoneAll = el => {
  const ts = colTasks(S.ui.pop.key, el.dataset.id);
  S.ui.pop = null;
  if (!ts.length) {
    render();
    return;
  }
  const before = ts.map(({ id, status }) => ({ id, status }));
  const added = updateTasks(ts.map(({ id }) => ({ id, patch: { status: 'done' } })));
  undoStatus(`Marked ${ts.length} task${ts.length > 1 ? 's' : ''} as done`, before, added);
};
A.colArchive = () => {
  const ids = colTasks(S.ui.pop.key, 'done').map(t => t.id);
  S.ui.pop = null;
  if (!ids.length) {
    render();
    return;
  }
  mutate(...archiving(ids, true));
  undoToast(`Archived ${ids.length} completed task${ids.length > 1 ? 's' : ''}`, ...archiving(ids, false));
};
A.colSortPrio = el => {
  const ts = colTasks(S.ui.pop.key, el.dataset.id).sort((a, b) => PR[b.priority].w - PR[a.priority].w || a.order - b.order);
  const first = Math.min(...ts.map(t => t.order));
  S.ui.pop = null;
  // Just before the first card, so that no new place is still taken by a card that moves later.
  updateTasks(ts.map(({ id }, i) => ({ id, patch: { order: first - (ts.length - i) * 0.001 } })));
};

/* calendar & timeline */
A.calNav = el => {
  const d = +el.dataset.d;
  const cur = parse(S.ui.calDate);
  S.ui.calDate = d === 0 ? iso(TODAY) : S.ui.calMode === 'month' ? iso(new Date(cur.getFullYear(), cur.getMonth() + d, 1)) : iso(addD(cur, d * 7));
  render();
};
A.tlToday = () => {
  const r = $('#tl-right');
  if (r) r.scrollTo({ left: Math.max(0, +$('.tl').dataset.tlToday - 160), behavior: 'smooth' });
};
IN.tlGroup = el => {
  S.ui.tlGroup = el.value;
  render();
};

/* projects */
IN.projQ = el => {
  S.ui.projQ = el.value;
  render();
};
IN.projStatus = el => {
  S.ui.projStatus = el.value;
  render();
};
IN.projSort = el => {
  S.ui.projSort = el.value;
  render();
};
A.clearProjFilters = () => {
  S.ui.projQ = '';
  S.ui.projStatus = 'all';
  render();
};
A.newProject = () => {
  S.ui.pform = { name: '', desc: '', icon: 'folder', color: 'indigo', lead: D().me, due: dOff(30), tmpl: 'blank' };
  S.ui.errors = {};
  S.ui.pop = null;
  openModal({ type: 'project' });
};
A.editProject = el => {
  const p = proj(el.dataset.id);
  S.ui.pop = null;
  S.ui.pform = { name: p.name, desc: p.desc, icon: p.icon, color: p.color, lead: p.lead, due: p.due, tmpl: 'blank' };
  S.ui.errors = {};
  openModal({ type: 'project', edit: p.id, was: { ...S.ui.pform } });
};
IN.pform = el => {
  S.ui.pform[el.dataset.f] = el.value;
  if (el.dataset.f === 'name' && S.ui.errors.pname && el.value.trim()) {
    S.ui.errors.pname = null;
    render();
  }
};
A.pformSet = el => {
  S.ui.pform[el.dataset.f] = el.dataset.v;
  if (el.dataset.f === 'tmpl') {
    const t = TEMPLATES.find(x => x.id === el.dataset.v);
    if (t && S.ui.pform.icon === 'folder') S.ui.pform.icon = t.icon === 'file' ? 'folder' : t.icon;
  }
  render();
};
/* Shows a new project with a key that is probably right. The server's answer brings the final one, and the starter tasks. */
function addProject(values, command) {
  const p = {
    id: newId(),
    key: makeKey(
      values.name,
      D().projects.map(x => x.key),
    ),
    status: 'planning',
    team: '',
    start: dOff(0),
    fav: false,
    members: [...new Set([D().me, values.lead])],
    milestones: [],
    archived: false,
    archivedAt: null,
    access: 'workspace',
    perm: 'full',
    updatedAt: Date.now(),
    ...values,
  };
  const { done } = mutate(() => {
    D().projects.push(p);
    D().projOrder = [p.id, ...D().projOrder];
  }, command(p));
  done.then(({ changes }) => {
    const saved = changes.find(c => c.id === p.id)?.data;
    const shown = D() && proj(p.id);
    if (!saved || !shown) return;
    shown.key = saved.key;
    if (S.ui.route === 'project' && S.ui.params.id === p.id) replaceAddress(linkTo('project', S.ui.params));
  });
  return { project: p, done };
}
export function createProject({ name, desc, icon, color, lead, due, tmpl }) {
  return addProject({ name, desc, icon, color, lead, due: due || dOff(30) }, ({ id, start, due }) => ({
    type: 'project.create',
    payload: { id, name, desc, icon, color, lead, start, due, template: tmpl },
  }));
}
export function updateProject(id, values) {
  const p = proj(id);
  const patch = change(p, values);
  if (!Object.keys(patch).length) return render();
  mutate(
    () => {
      Object.assign(p, patch, { updatedAt: Date.now() });
      if (!p.members.includes(p.lead)) p.members.push(p.lead);
    },
    { type: 'project.update', payload: { id, patch } },
  );
}
A.submitProject = () => {
  const m = S.ui.modals[S.ui.modals.length - 1];
  const f = S.ui.pform;
  f.name = ($('#p-name')?.value || '').trim();
  f.desc = $('#p-desc')?.value || '';
  if (!f.name) {
    S.ui.errors.pname = 'Give the project a name';
    render();
    $('#p-name')?.focus();
    return;
  }
  S.ui.modals.pop();
  if (m.edit) {
    const { name, desc, icon, color, lead, due } = f;
    updateProject(m.edit, change(m.was, { name, desc, icon, color, lead, ...(due && { due }) }));
    toast('Project updated');
    return;
  }
  const { project: p } = createProject(f);
  const starters = TEMPLATES.find(t => t.id === f.tmpl).tasks.length;
  go('project', { id: p.id, tab: f.tmpl === 'blank' ? 'overview' : S.prefs.defaultTab || 'board' });
  toast(`Created ${p.name}${starters ? ` with ${starters} starter tasks` : ''}`);
};
A.dupProject = el => {
  const { id, name, desc, icon, color, lead, due } = proj(el.dataset.id);
  S.ui.pop = null;
  const { project: copy } = addProject({ name: withSuffix(name, ' copy', LIMITS.name), desc, icon, color, lead, due }, p => ({
    type: 'project.duplicate',
    payload: { id, newId: p.id, start: p.start },
  }));
  toast(`Duplicated ${name}`, { action: 'Open', onAction: () => proj(copy.id) && go('project', { id: copy.id }) });
};
const archive = (id, on) => [
  () => Object.assign(proj(id) ?? {}, { archived: on, archivedAt: on ? Date.now() : null }),
  { type: on ? 'project.archive' : 'project.unarchive', payload: { id } },
];
const leaveProject = id => S.ui.route === 'project' && S.ui.params.id === id && go('projects');
A.archiveProject = el => {
  const p = proj(el.dataset.id);
  S.ui.pop = null;
  confirmDlg({
    title: `Archive ${p.name}?`,
    body: 'The project will be hidden from the sidebar and project lists. Its tasks are kept, and you can restore it from Archive.',
    ok: 'Archive project',
    icon: 'archive',
    run: () => {
      leaveProject(p.id);
      mutate(...archive(p.id, true));
      undoToast(`Archived ${p.name}`, ...archive(p.id, false));
    },
  });
};
A.restoreProject = el => {
  mutate(...archive(el.dataset.id, false));
  toast(`Restored ${proj(el.dataset.id).name}`);
};
A.delProject = el => {
  const p = proj(el.dataset.id);
  S.ui.pop = null;
  const n = tasksOf(p.id).length;
  confirmDlg({
    title: `Delete ${p.name}?`,
    body: `This deletes the project and its <b>${n} task${n === 1 ? '' : 's'}</b> for everyone.`,
    ok: 'Delete project',
    danger: true,
    typeName: p.name,
    run: () => {
      leaveProject(p.id);
      const { projOrder } = D();
      const of = list => list.filter(x => x.project === p.id);
      const not = list => list.filter(x => x.project !== p.id);
      const [tasks, views] = [of(D().tasks), of(D().savedViews)];
      const inside = new Set(tasks.map(t => t.id));
      const waiting = not(D().tasks).filter(t => t.deps.some(d => inside.has(d)));
      const deps = new Map(waiting.map(t => [t.id, t.deps]));
      const data = { id: p.id };
      mutate(
        () => {
          D().tasks = not(D().tasks);
          for (const id of deps.keys()) task(id).deps = task(id).deps.filter(d => !inside.has(d));
          D().savedViews = not(D().savedViews);
          D().projects = D().projects.filter(x => x.id !== p.id);
          D().projOrder = projOrder.filter(id => id !== p.id);
        },
        { type: 'project.delete', payload: data },
      );
      undoToast(
        `Deleted ${p.name}`,
        () => {
          D().tasks.push(...tasks);
          for (const [id, list] of deps) if (task(id)) task(id).deps = list;
          D().savedViews.push(...views);
          D().projects.push(p);
          D().projOrder = projOrder;
        },
        { type: 'project.restore', payload: data },
      );
    },
  });
};
A.requestAccess = el => {
  const p = proj(el.dataset.id);
  toast(`Access requested. We'll notify you when ${mem(p?.lead)?.name || 'the owner'} responds.`);
};

/* sharing & invites */
A.share = el => {
  const id = el.dataset.id || curProjectId();
  S.ui.shareQ = '';
  S.ui.pop = null;
  openModal({ type: 'share', id });
};
IN.shareQ = el => {
  S.ui.shareQ = el.value;
  render();
};
A.shareAdd = el => {
  const p = proj(el.dataset.id);
  const m = mem(el.dataset.mid);
  mutate(() => {
    p.members.push(m.id);
  });
  S.ui.shareQ = '';
  render();
  toast(`${m.name} can now edit ${p.name}`);
};
A.shareInvite = () => {
  const m = S.ui.modals[S.ui.modals.length - 1];
  const p = proj(m.id);
  const v = ($('#share-in')?.value || '').trim();
  const perm = $('#share-perm')?.value;
  if (!v) {
    $('#share-in')?.focus();
    return;
  }
  const ex = D().members.find(x => x.email.toLowerCase() === v.toLowerCase() || x.name.toLowerCase() === v.toLowerCase());
  if (ex) {
    if (!p.members.includes(ex.id))
      mutate(() => {
        p.members.push(ex.id);
        p.perms = p.perms || {};
        p.perms[ex.id] = perm;
      });
    S.ui.shareQ = '';
    render();
    toast(`Shared with ${ex.name}`);
    return;
  }
  if (!/^\S+@\S+\.\S+$/.test(v)) {
    toast('Enter a valid email address, like name@company.com', { kind: 'err' });
    return;
  }
  const nm = v
    .split('@')[0]
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
  mutate(() => {
    const id = uid('m');
    D().members.push({ id, name: nm, email: v, role: 'Guest', team: p.team, title: 'Guest', c: '#6B7280', status: 'invited', lastSeen: null, tz: '—' });
    p.members.push(id);
    p.perms = p.perms || {};
    p.perms[id] = perm;
  });
  S.ui.shareQ = '';
  render();
  toast(`Invitation sent to ${v}`);
};
IN.sharePerm = el => {
  const p = proj(el.dataset.id);
  const mid = el.dataset.mid;
  if (el.value === '__remove') {
    mutate(() => (p.members = p.members.filter(x => x !== mid)));
    undoToast(`Removed ${mem(mid).name}`, () => p.members.push(mid));
  } else {
    mutate(() => {
      p.perms = p.perms || {};
      p.perms[mid] = el.value;
    });
    toast(`${mem(mid).name}: ${el.value}`, { ms: 1800 });
  }
};
IN.shareAccess = el => {
  const p = proj(el.dataset.id);
  mutate(() => {
    p.access = el.value;
  });
};
A.invite = () => {
  S.ui.inviteDraft = '';
  S.ui.errors = {};
  S.ui.pop = null;
  openModal({ type: 'invite' });
};
A.submitInvite = () => {
  const raw = $('#inv-emails').value;
  S.ui.inviteDraft = raw;
  const role = $('#inv-role').value;
  const team = $('#inv-team').value;
  const list = raw
    .split(/[\s,;]+/)
    .map(s => s.trim())
    .filter(Boolean);
  const bad = list.filter(e => !/^\S+@\S+\.\S+$/.test(e));
  if (!list.length) {
    S.ui.errors.invite = 'Enter at least one email address';
    render();
    return;
  }
  if (bad.length) {
    S.ui.errors.invite = `${bad[0]} isn't a valid email address`;
    render();
    return;
  }
  loadingBtn('inv-submit', 600, () => {
    if (
      !mutate(() =>
        list.forEach(e => {
          if (!D().members.some(m => m.email === e))
            D().members.push({
              id: uid('m'),
              name: e
                .split('@')[0]
                .replace(/[._-]+/g, ' ')
                .replace(/\b\w/g, c => c.toUpperCase()),
              email: e,
              role,
              team,
              title: role,
              c: '#6B7280',
              status: 'invited',
              lastSeen: null,
              tz: '—',
            });
        }),
      )
    )
      return;
    S.ui.modals.pop();
    S.ui.errors = {};
    render();
    toast(`${list.length} invitation${list.length > 1 ? 's' : ''} sent`);
  });
};
A.copyInviteLink = () => copy(`${location.origin}/join/${D().ws.url}-7f3k2`, 'Invite link copied');
A.resendInvite = el => {
  S.ui.pop = null;
  render();
  toast(`Invite resent to ${mem(el.dataset.id).email}`);
};
A.viewProfile = el => go('member', { id: el.dataset.id });
A.assignToMember = el => {
  S.ui.pop = null;
  A.newTask({ dataset: { assignee: el.dataset.id } });
};
A.removeMember = el => {
  const m = mem(el.dataset.id);
  S.ui.pop = null;
  const n = allTasks().filter(t => t.assignee === m.id && t.status !== 'done').length;
  confirmDlg({
    title: `Remove ${m.name}?`,
    body: `${esc(m.name)} will lose access to ${esc(D().ws.name)} immediately.${n ? ` Their <b>${n} open task${n > 1 ? 's' : ''}</b> will become unassigned.` : ''}`,
    ok: 'Remove member',
    danger: true,
    icon: 'user-minus',
    run: () => {
      const theirs = D().tasks.filter(t => t.assignee === m.id);
      const projects = D().projects.filter(p => p.members.includes(m.id));
      mutate(() => {
        D().members = D().members.filter(x => x !== m);
        theirs.forEach(t => (t.assignee = null));
        projects.forEach(p => (p.members = p.members.filter(x => x !== m.id)));
      });
      if (S.ui.route === 'member') go('members');
      undoToast(`Removed ${m.name}`, () => {
        D().members.push(m);
        theirs.forEach(t => (t.assignee = m.id));
        projects.forEach(p => p.members.push(m.id));
      });
    },
  });
};
IN.memQ = el => {
  S.ui.memQ = el.value;
  render();
};
IN.actWho = el => {
  S.ui.actWho = el.value;
  render();
};

/* files */
IN.fileQ = el => {
  S.ui.fileQ = el.value;
  render();
};
IN.fileType = el => {
  S.ui.fileType = el.value;
  render();
};
IN.fileSort = el => {
  S.ui.fileSort = el.value;
  render();
};
A.renameFile = el => {
  const f = D().files.find(x => x.id === el.dataset.id);
  S.ui.pop = null;
  openModal({
    type: 'prompt',
    title: 'Rename file',
    label: 'File name',
    value: f.name,
    run: v => {
      if (v)
        mutate(() => {
          f.name = v;
          f.type = fileType(v);
        });
    },
  });
};
A.dupFile = el => {
  const f = D().files.find(x => x.id === el.dataset.id);
  S.ui.pop = null;
  mutate(() => {
    const i = D().files.indexOf(f);
    D().files.splice(i + 1, 0, { ...f, id: uid('f'), name: f.name.replace(/(\.[^.]+)$/, ' copy$1'), at: Date.now(), by: D().me });
  });
  toast('File duplicated');
};
A.delFile = el => {
  const f = D().files.find(x => x.id === el.dataset.id);
  S.ui.pop = null;
  confirmDlg({
    title: 'Delete file?',
    body: `<b>${esc(f.name)}</b> will be removed from the project${f.task ? ' and its task' : ''}.`,
    ok: 'Delete file',
    danger: true,
    run: () => {
      const t = f.task && task(f.task);
      const attachments = t?.attachments;
      mutate(() => {
        D().files = D().files.filter(x => x !== f);
        if (t) t.attachments = attachments.filter(a => a.name !== f.name);
      });
      undoToast(`Deleted ${f.name}`, () => {
        D().files.unshift(f);
        if (t) t.attachments = attachments;
      });
    },
  });
};

/* inbox & notifications */
A.selNotif = el => {
  const n = D().notifs.find(x => x.id === el.dataset.id);
  n.read = true;
  S.ui.inboxSel = n.id;
  save();
  render();
};
A.toggleRead = el => {
  const n = D().notifs.find(x => x.id === el.dataset.id);
  n.read = !n.read;
  save();
  render();
};
A.markAllRead = () => {
  const n = D().notifs.filter(x => !x.read).length;
  D().notifs.forEach(x => (x.read = true));
  save();
  render();
  if (n) toast("You're all caught up.");
};
A.toggleUnreadOnly = () => {
  S.ui.inboxUnread = !S.ui.inboxUnread;
  render();
};
A.openNotif = el => {
  const n = D().notifs.find(x => x.id === el.dataset.id);
  n.read = true;
  save();
  if (n.task) A.openTask({ dataset: { id: n.task } });
  else if (n.project) go('project', { id: n.project, tab: 'overview' });
};

/* search & palette */
A.openPalette = () => {
  S.ui.palOpener = focusKey(document.activeElement);
  S.ui.palette = { q: '', mode: 'cmd', scope: 'all', hl: 0 };
  S.ui.pop = null;
  render();
};
A.openSearch = () => {
  S.ui.palOpener = focusKey(document.activeElement);
  S.ui.palette = { q: '', mode: 'search', scope: 'all', hl: 0 };
  S.ui.pop = null;
  S.ui.mnav = false;
  render();
};
A.closePalette = () => {
  S.ui.palette = null;
  render();
};
A.palScope = el => {
  S.ui.palette.scope = el.dataset.v;
  S.ui.palette.hl = 0;
  render();
  $('#pal-in')?.focus();
};
IN.palQ = el => {
  S.ui.palette.q = el.value;
  S.ui.palette.hl = 0;
  render();
};
A.palRun = el => {
  const it = S.ui.palette?._flat?.[+el.dataset.i];
  if (!it) return;
  S.ui.palette = null;
  render();
  it.run();
};
IN.searchQ = el => {
  S.ui.searchQ = el.value;
  render();
};
A.setSearch = el => {
  S.ui.searchQ = el.dataset.q;
  render();
  $('#search-page-q')?.focus();
};

/* workspace, account, prototype controls */
A.switchWs = async el => {
  const w = D().workspaces.find(x => x.id === el.dataset.v);
  Object.assign(S.ui, { pop: null, drawer: null });
  pushAddress('/' + w.url);
  if ((await start()) !== 'ready') return;
  toast(`Switched to ${w.name}`);
};
A.shortcuts = () => {
  S.ui.pop = null;
  S.ui.palette = null;
  openModal({ type: 'shortcuts' });
};
A.retrySaving = retryNow;
A.toastInfo = el => toast(el.dataset.msg, { kind: 'info' });
A.demoToast = el => {
  const v = el.dataset.v;
  if (v === 'err') toast("Your changes couldn't be saved.", { kind: 'err', action: 'Try again', onAction: () => toast('Saved') });
  else if (v === 'retry') {
    toast('Retrying…', { kind: 'info', ms: 1200 });
    setTimeout(() => toast('Loaded successfully'), 1300);
  } else toast('Moved “Create homepage wireframes” to Review', { action: 'Undo', onAction: () => toast('Undone', { kind: 'info' }) });
};
A.demoConfirm = () =>
  confirmDlg({
    title: 'Archive Marketing Website?',
    body: 'The project will be hidden from the sidebar. You can restore it any time.',
    ok: 'Archive project',
    icon: 'archive',
    run: () => toast('This was a preview — nothing was archived', { kind: 'info' }),
  });
A.demoLoad = el => {
  el.classList.add('is-loading');
  setTimeout(() => {
    el.classList.remove('is-loading');
    toast('Loaded');
  }, 1400);
};
A.reloadPage = () => {
  S.ui.loading = true;
  render();
  setTimeout(() => {
    S.ui.loading = false;
    render();
  }, 1400);
};

/* modals */
A.closeModal = () => closeModal();
A.closeModalBg = (el, e) => {
  if (e.target === el) closeModal();
};
A.confirmOk = () => {
  const m = S.ui.modals[S.ui.modals.length - 1];
  if (m.typeName && S.ui.confirmText !== m.typeName) return;
  S.ui.modals.pop();
  S.ui.confirmText = '';
  render();
  m.run && m.run();
};
IN.confirmText = el => {
  S.ui.confirmText = el.value;
  const m = S.ui.modals[S.ui.modals.length - 1];
  const b = $('.modal:last-of-type [data-a="confirmOk"]') || $$('[data-a="confirmOk"]').pop();
  if (b) b.disabled = el.value !== m.typeName;
};
A.promptSubmit = () => {
  const m = S.ui.modals[S.ui.modals.length - 1];
  const v = $('#prompt-in').value.trim();
  S.ui.modals.pop();
  render();
  m.run(v);
};
IN.noop = () => {};

/* settings */
IN.prefToggle = el => {
  S.prefs[el.dataset.k] = el.checked;
  save();
};
IN.npToggle = el => {
  D().notifPrefs[el.dataset.k] = el.checked;
  save();
  toast('Notification preferences saved', { ms: 1500 });
};
IN.prefSel = el => {
  const k = el.dataset.k;
  S.prefs[k] = k === 'weekStart' ? +el.value : el.value;
  save();
  render();
  toast('Preference saved', { ms: 1500 });
};
A.wsColor = el => {
  D().ws.c = el.dataset.v;
  save();
  render();
};
A.saveWorkspace = () => {
  const n = $('#ws-name').value.trim();
  const u = $('#ws-url')
    .value.trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-');
  if (!n) {
    toast("Workspace name can't be empty", { kind: 'err' });
    return;
  }
  loadingBtn('ws-save', 600, () => {
    if (
      mutate(() => {
        const old = D().ws.name;
        D().ws.name = n;
        D().ws.url = u || D().ws.url;
        const w = D().workspaces.find(x => x.name === old);
        if (w) w.name = n;
      })
    )
      toast('Workspace settings saved');
  });
};
A.delWorkspace = () =>
  confirmDlg({
    title: `Delete ${D().ws.name}?`,
    body: 'Every project, task, file, and comment in this workspace will be permanently deleted for all members.',
    ok: 'Delete workspace',
    danger: true,
    typeName: D().ws.name,
    run: () => toast("Workspaces can't be deleted yet", { kind: 'info' }),
  });
IN.pwStrength = el => {
  S.ui.pwNew = el.value;
  const m = el.parentElement.querySelector('.row .strength')?.parentElement;
  const tmp = document.createElement('div');
  tmp.innerHTML = strengthMeter(el.value);
  if (m) m.replaceWith(tmp.firstElementChild || document.createTextNode(''));
  else if (tmp.firstElementChild) el.after(tmp.firstElementChild);
};
A.setup2fa = () => {
  S.ui.tfaSetup = true;
  S.ui.errors = {};
  render();
};
A.cancel2fa = () => {
  S.ui.tfaSetup = false;
  render();
};
A.verify2fa = () => {
  const v = $('#tfa-code').value.trim();
  if (!/^\d{6}$/.test(v)) {
    S.ui.errors.tfa = 'Enter the 6-digit code from your app';
    render();
    return;
  }
  S.ui.errors = {};
  mutate(() => {
    D().tfa = true;
    S.ui.tfaSetup = false;
  });
  toast('Two-factor authentication enabled');
};
A.disable2fa = () =>
  confirmDlg({
    title: 'Turn off two-factor authentication?',
    body: 'Your account will be protected by your password only.',
    ok: 'Turn off',
    danger: true,
    icon: 'shield-off',
    run: () => {
      mutate(() => {
        D().tfa = false;
      });
      toast('Two-factor authentication turned off');
    },
  });
A.changePlan = el => {
  const v = el.dataset.v;
  const price = { Free: 0, Team: 12, Business: 24 }[v];
  confirmDlg({
    title: `${v === 'Free' ? 'Downgrade' : 'Upgrade'} to ${v}?`,
    body: `${D().members.length} members × $${price}/month = <b>$${D().members.length * price}/month</b>, prorated from today and billed to Visa ending 4242.`,
    ok: v === 'Free' ? 'Downgrade' : `Upgrade to ${v}`,
    icon: 'gem',
    run: () => {
      mutate(() => {
        D().plan = v;
      });
      toast(`You're now on the ${v} plan`);
    },
  });
};

export const EMAIL_RE = /^\S+@\S+\.\S+$/;
