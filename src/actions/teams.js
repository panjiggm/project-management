/* =====================================================================
   ACTIONS · TEAMS: create, edit, delete
   ===================================================================== */
import { $ } from '../core/utils.js';
import { PCOLORS } from '../core/constants.js';
import { D, S, mem, team, teamsList } from '../core/store.js';
import { mutate, toast } from '../ui/toast.js';
import { go, render } from '../shell/render.js';
import { openModal } from '../overlays/modals.js';
import { A, IN, change, confirmDlg, newId } from './actions.js';

A.newTeam = () => {
  S.ui.pop = null;
  S.ui.errors = {};
  S.ui.tform = { name: '', desc: '', icon: 'users', color: 'teal', members: [] };
  openModal({ type: 'team' });
};
A.editTeam = el => {
  const t = team(el.dataset.id);
  if (!t) return;
  S.ui.pop = null;
  S.ui.errors = {};
  const { name, desc, icon, color } = t;
  const members = D()
    .members.filter(m => m.team === t.id)
    .map(m => m.id)
    .sort();
  S.ui.tform = { name, desc, icon, color, members };
  openModal({ type: 'team', edit: t.id, was: { ...S.ui.tform } });
};
IN.tform = el => {
  S.ui.tform[el.dataset.f] = el.value;
  if (el.dataset.f === 'name' && S.ui.errors.tname && el.value.trim()) {
    S.ui.errors.tname = null;
    render();
  }
};
A.tformSet = el => {
  S.ui.tform[el.dataset.f] = el.dataset.v;
  render();
};
A.tformMember = el => {
  const l = S.ui.tform.members;
  const id = el.dataset.id;
  S.ui.tform.members = l.includes(id) ? l.filter(x => x !== id) : [...l, id];
  render();
};
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase();
A.submitTeam = () => {
  const m = S.ui.modals.at(-1);
  const f = S.ui.tform;
  f.name = $('#tm-name').value.trim();
  f.desc = $('#tm-desc').value.trim();
  const taken = teamsList().some(t => sameName(t.name, f.name) && t.id !== m.edit);
  const problem = !f.name ? 'Give the team a name' : taken ? 'There is already a team with that name.' : null;
  if (problem) {
    S.ui.errors.tname = problem;
    render();
    $('#tm-name')?.focus();
    return;
  }
  S.ui.modals.pop();
  f.members.sort();
  const { name, desc, icon, color, members } = f;
  const patch = m.edit ? change(m.was, { name, desc, icon, color, members }) : { name, desc, icon, color, members };
  if (!Object.keys(patch).length) return render();
  const id = m.edit ?? newId();
  mutate(
    () => {
      if (!m.edit) teamsList().push({ id });
      const { members: people, ...looks } = patch;
      const t = Object.assign(team(id), looks);
      t.c = PCOLORS[t.color];
      if (!people) return;
      for (const x of D().members) if (x.team === id) x.team = '';
      for (const x of people) if (mem(x)) mem(x).team = id;
    },
    m.edit ? { type: 'team.update', payload: { id, patch } } : { type: 'team.create', payload: { id, ...patch } },
  );
  if (!m.edit) go('team', { id });
  toast(m.edit ? `Saved ${name}` : `Created ${name}`);
};
const count = (n, one) => `<b>${n} ${one}${n === 1 ? '' : 's'}</b>`;
A.delTeam = el => {
  const t = team(el.dataset.id);
  if (!t) return;
  const [people, projects] = [D().members, D().projects].map(list => list.filter(x => x.team === t.id));
  const left = [people.length && count(people.length, 'member'), projects.length && count(projects.length, 'project')].filter(Boolean);
  S.ui.modals.pop();
  confirmDlg({
    title: `Delete ${t.name}?`,
    body: `${left.length ? `${left.join(' and ')} will have no team. ` : ''}People and projects are not deleted. This can't be undone.`,
    ok: 'Delete team',
    danger: true,
    icon: 'users',
    run: async () => {
      const { done } = mutate(
        () => {
          D().teams = teamsList().filter(x => x.id !== t.id);
          for (const x of [...D().members, ...D().projects]) if (x.team === t.id) x.team = '';
        },
        { type: 'team.delete', payload: { id: t.id } },
      );
      if (S.ui.route === 'team') go('teams');
      if ((await done).ok) toast(`Deleted ${t.name}`);
    },
  });
};
