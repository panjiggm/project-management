/* =====================================================================
   ACTIONS: who may open a project, and asking to be let in
   ===================================================================== */
import { D, S, canInviteTo, mem, proj } from '../core/store.js';
import { render } from '../shell/render.js';
import { ask, catchUp } from '../sync/save.js';
import { mutate, toast, undoToast } from '../ui/toast.js';
import { levelFor, openModal } from '../overlays/modals.js';
import { A, EMAIL_RE, IN, curProjectId, newId } from './actions.js';

const CAN = { view: 'view', comment: 'comment on', edit: 'edit', full: 'manage' };
const dialog = () => S.ui.modals.at(-1);

A.requestAccess = async el => {
  const p = proj(el.dataset.id);
  if (!p) return;
  S.ui.asked.add(p.id);
  const { done } = mutate(() => {}, { type: 'project.requestAccess', payload: { id: p.id } });
  if ((await done).ok) return toast(`Access requested. ${mem(p.lead)?.name ?? 'The project lead'} can let you in.`);
  S.ui.asked.delete(p.id);
  render();
};

A.share = el => {
  S.ui.pop = null;
  openModal({ type: 'share', id: el.dataset.id || curProjectId(), q: '', level: 'edit', err: '' });
};
IN.shareQ = el => {
  Object.assign(dialog(), { q: el.value, err: '' });
  render();
};
IN.shareLevel = el => {
  dialog().level = el.value;
  render();
};
const fail = (m, why) => {
  m.err = why;
  render();
};

const join = (p, id, perm) => {
  if (!p.members.includes(id)) p.members.push(id);
  p.perms[id] = perm;
};
async function add(m, person) {
  const p = proj(m.id);
  const perm = levelFor(person.role, m.level);
  Object.assign(m, { q: '', err: '' });
  const { done } = mutate(() => join(p, person.id, perm), { type: 'project.addMember', payload: { id: p.id, member: person.id, perm } });
  if ((await done).ok) toast(`${person.name} can now ${CAN[perm]} ${p.name}`);
}
A.shareAdd = el => {
  const person = mem(el.dataset.mid);
  if (person) add(dialog(), person);
};
let inviting = false;
A.shareInvite = async () => {
  const m = dialog();
  const p = proj(m.id);
  const wanted = m.q.trim().toLowerCase();
  if (!wanted) return fail(m, 'Enter a name or an email address');
  const byEmail = D().members.filter(x => x.email.toLowerCase() === wanted);
  const known = byEmail.length ? byEmail : D().members.filter(x => x.name.toLowerCase() === wanted);
  const outside = known.filter(x => !p.members.includes(x.id));
  // Also when the other one is in the project already, because that may be who they mean.
  if (outside.length && known.length > 1) return fail(m, 'More than one person has that name. Pick one from the list.');
  if (outside.length) return add(m, outside[0]);
  if (known.length) return fail(m, `${known[0].name} is already in this project.`);
  if (!EMAIL_RE.test(wanted)) return fail(m, 'No one here has that name. Enter an email address to invite someone new.');
  if (!canInviteTo(p)) return fail(m, 'Only admins can invite new people here.');
  if (inviting) return;
  inviting = true;
  try {
    // The id stays the same when it is sent again, so nobody is invited twice.
    const id = ((m.ids ??= {})[wanted] ??= newId());
    const { unsent } = await ask('member.invite', { people: [{ id, email: wanted }], role: 'guest', project: p.id, perm: levelFor('Guest', m.level) });
    Object.assign(m, { q: '', err: '' });
    render();
    if (unsent) toast(`Invited, but the email to ${wanted} couldn't be sent. An admin can copy their link from the Members page.`, { kind: 'err', ms: 10_000 });
    else toast(`Invitation sent to ${wanted}`);
    await catchUp();
  } catch (err) {
    if (S.ui.modals.includes(m)) fail(m, err.message);
    else toast(err.message, { kind: 'err' });
  } finally {
    inviting = false;
  }
};

/* Sends a change after which some people can't open the project any more. Answers how many tasks lost their assignee, or null when it failed. */
async function release(change, command) {
  const { ok, reply } = await mutate(change, command).done;
  return ok ? (reply.released ?? 0) : null;
}
const lost = n => (n ? ` ${n} ${n === 1 ? 'task has' : 'tasks have'} no assignee now, and Undo won't change that.` : '');

IN.sharePerm = async el => {
  const p = proj(el.dataset.id);
  const { id: member, name } = mem(el.dataset.mid);
  const { id } = p;
  if (el.value !== 'remove') {
    const perm = el.value;
    const { done } = mutate(() => join(p, member, perm), { type: 'project.setPerm', payload: { id, member, perm } });
    if ((await done).ok) toast(`${name} can now ${CAN[perm]} ${p.name}`);
    return;
  }
  const perm = p.perms[member];
  const n = await release(
    () => {
      p.members = p.members.filter(x => x !== member);
      delete p.perms[member];
    },
    { type: 'project.removeMember', payload: { id, member } },
  );
  if (n === null) return;
  undoToast(`Removed ${name}.${lost(n)}`, () => proj(id) && join(proj(id), member, perm), { type: 'project.addMember', payload: { id, member, perm } });
};
IN.shareAccess = async el => {
  const p = proj(el.dataset.id);
  const { id, access: before } = p;
  const access = el.value;
  const set = to => () => proj(id) && (proj(id).access = to);
  const n = await release(set(access), { type: 'project.setAccess', payload: { id, access } });
  if (n === null) return;
  const text = access === 'private' ? `Only people in the project can open ${p.name} now.` : `Everyone in ${D().ws.name} can open ${p.name} now.`;
  undoToast(text + lost(n), set(before), { type: 'project.setAccess', payload: { id, access: before } });
};
