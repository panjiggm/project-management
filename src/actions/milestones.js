/* =====================================================================
   ACTIONS: milestones of a project
   ===================================================================== */
import { $ } from '../core/utils.js';
import { S, proj } from '../core/store.js';
import { openModal } from '../overlays/modals.js';
import { render } from '../shell/render.js';
import { mutate, toast, undoToast } from '../ui/toast.js';
import { A, change, newId } from './actions.js';

const find = (project, id) => proj(project)?.milestones.find(m => m.id === id);
const add = (project, { id, name, date }) => [
  () => proj(project)?.milestones.push({ id, name, date }),
  { type: 'milestone.create', payload: { id, project, name, date } },
];

/* Opens the dialog for a new milestone, or for the one in data-id. */
A.milestone = el => {
  const { project, id } = el.dataset;
  const { name = '', date = '' } = find(project, id) ?? {};
  S.ui.errors = {};
  openModal({ type: 'milestone', project, id, name, date, was: { name, date } });
};
A.saveMilestone = () => {
  const m = S.ui.modals.at(-1);
  Object.assign(m, { name: $('#ms-name').value.trim(), date: $('#ms-date').value });
  const { project, id, name, date } = m;
  S.ui.errors = { ...(!name && { msName: 'Name the milestone' }), ...(!date && { msDate: 'Pick a date' }) };
  if (!name || !date) {
    render();
    $(name ? '#ms-date' : '#ms-name')?.focus();
    return;
  }
  S.ui.modals.pop();
  if (!id) {
    mutate(...add(project, { id: newId(), name, date }));
    toast(`Added “${name}”`);
    return;
  }
  // Only what was changed here: the rest may have changed elsewhere in the meantime.
  const patch = change(m.was, { name, date });
  if (!Object.keys(patch).length || !find(project, id)) return render();
  mutate(() => Object.assign(find(project, id), patch), { type: 'milestone.update', payload: { id, patch } });
};
A.delMilestone = () => {
  const { project, id } = S.ui.modals.pop();
  const was = find(project, id);
  if (!was) return render();
  mutate(() => (proj(project).milestones = proj(project).milestones.filter(m => m.id !== id)), { type: 'milestone.delete', payload: { id } });
  undoToast(`Deleted “${was.name}”`, ...add(project, was));
};
