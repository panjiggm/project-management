/* =====================================================================
   ACTIONS: people of the workspace, their roles, and the workspace itself
   ===================================================================== */
import { $, esc } from '../core/utils.js';
import { D, S, me, mem, proj } from '../core/store.js';
import { pushAddress } from '../shell/address.js';
import { start } from '../shell/boot.js';
import { go, render } from '../shell/render.js';
import { api } from '../sync/api.js';
import { ask, catchUp } from '../sync/save.js';
import { copy, mutate, toast } from '../ui/toast.js';
import { openModal } from '../overlays/modals.js';
import { A, EMAIL_RE, IN, confirmDlg, newId } from './actions.js';
import { send, showErrors } from './auth.js';

const oops = err => toast(err.message, { kind: 'err' });
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/* ---------- inviting ---------- */
A.invite = () => {
  S.ui.inviteDraft = '';
  S.ui.errors = {};
  S.ui.pop = null;
  openModal({ type: 'invite', ids: {} });
};
/* The addresses in a text, each one once. */
export const addressesIn = text => [
  ...new Set(
    text
      .toLowerCase()
      .split(/[\s,;]+/)
      .filter(Boolean),
  ),
];
let inviting = false;
A.submitInvite = async () => {
  if (inviting) return;
  const m = S.ui.modals.at(-1);
  const fail = message => {
    S.ui.errors.invite = message;
    render();
  };
  S.ui.inviteDraft = $('#inv-emails').value;
  const role = $('#inv-role').value.toLowerCase();
  const team = role !== 'guest' && $('#inv-team')?.value;
  const emails = addressesIn(S.ui.inviteDraft);
  const bad = emails.find(e => !EMAIL_RE.test(e));
  if (!emails.length) return fail('Enter at least one email address');
  if (bad) return fail(`${bad} isn't a valid email address`);
  inviting = true;
  const button = document.getElementById('inv-submit');
  button?.classList.add('is-loading');
  try {
    // The ids stay the same when it is sent again, so nobody is invited twice.
    const people = emails.map(email => ({ id: (m.ids[email] ??= newId()), email }));
    const { unsent = [] } = await ask('member.invite', { role, people, ...(team && { team }) });
    S.ui.modals = S.ui.modals.filter(x => x !== m);
    S.ui.errors = {};
    render();
    if (unsent.length)
      toast(`Invited, but the email to ${unsent.join(', ')} couldn't be sent. Copy their link from the Members page.`, { kind: 'err', ms: 10_000 });
    else toast(`${plural(emails.length, 'invitation')} sent`);
    await catchUp();
  } catch (err) {
    if (S.ui.modals.includes(m)) fail(err.message);
    else oops(err);
  } finally {
    inviting = false;
    button?.classList.remove('is-loading');
  }
};
A.resendInvite = async el => {
  const { id, email } = mem(el.dataset.id);
  S.ui.pop = null;
  render();
  try {
    const { unsent } = await ask('member.resendInvite', { id });
    if (unsent) toast(`The email to ${email} couldn't be sent. Copy their link instead.`, { kind: 'err' });
    else toast(`Invitation sent to ${email}`);
    await catchUp();
  } catch (err) {
    oops(err);
  }
};
A.copyInviteLink = async el => {
  S.ui.pop = null;
  render();
  try {
    const { url } = await api(`/api/w/${D().ws.url}/invites/${el.dataset.id}/link`, { method: 'POST', body: {} });
    await copy(url, 'Link copied. The link in the earlier email no longer works.');
    await catchUp();
  } catch (err) {
    oops(err);
  }
};

/* ---------- roles, and leaving ---------- */
A.setRole = el => {
  const { id, v } = el.dataset;
  const m = mem(id);
  S.ui.pop = null;
  if (m.role === v) return render();
  const run = async () => {
    const { done } = mutate(() => (m.role = v), { type: 'member.setRole', payload: { id, role: v.toLowerCase() } });
    if ((await done).ok) toast(`${m.name} is now ${v === 'Admin' ? 'an' : 'a'} ${v}`);
  };
  if (v !== 'Guest') return run();
  const lost = D().tasks.filter(t => t.assignee === id && t.status !== 'done' && !proj(t.project)?.members?.includes(id)).length;
  confirmDlg({
    title: `Make ${m.name} a guest?`,
    body: [
      `${esc(m.name)} will only see the projects they're in, and can view and comment there, but not edit.`,
      lost && `Their <b>${plural(lost, 'open task')}</b> in other projects will have no assignee.`,
      'If you change their role back later, they get back their team and what they could do in those projects.',
    ]
      .filter(Boolean)
      .join(' '),
    ok: 'Make guest',
    icon: 'user',
    run,
  });
};
const listed = names =>
  names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more projects` : names.join(', ').replace(/, ([^,]*)$/, ' and $1');
A.removeMember = el => {
  const m = mem(el.dataset.id);
  S.ui.pop = null;
  const invited = m.status === 'invited';
  const open = D().tasks.filter(t => t.assignee === m.id && t.status !== 'done').length;
  const leads = D()
    .projects.filter(p => p.lead === m.id)
    .map(p => `<b>${esc(p.name)}</b>`);
  const run = async () => {
    const { done } = mutate(() => {}, { type: 'member.remove', payload: { id: m.id } });
    if (!(await done).ok) return;
    toast(invited ? 'Invitation cancelled' : `Removed ${m.name}`);
    if (S.ui.route === 'member' && S.ui.params.id === m.id) go('members');
  };
  if (invited)
    return confirmDlg({
      title: `Cancel the invitation for ${m.email}?`,
      body: `The link in the email stops working.${open ? ` Their <b>${plural(open, 'open task')}</b> will have no assignee.` : ''} You can invite them again later.`,
      ok: 'Cancel invitation',
      cancel: 'Keep it',
      danger: true,
      icon: 'user-minus',
      run,
    });
  confirmDlg({
    title: `Remove ${m.name}?`,
    body: [
      `${esc(m.name)} will lose access to ${esc(D().ws.name)} right away.`,
      open && `Their <b>${plural(open, 'open task')}</b> will have no assignee.`,
      leads.length && `You'll become the lead of ${listed(leads)}.`,
      "This can't be undone.",
    ]
      .filter(Boolean)
      .join(' '),
    ok: 'Remove member',
    danger: true,
    icon: 'user-minus',
    run,
  });
};
A.viewProfile = el => go('member', { id: el.dataset.id });
A.assignToMember = el => {
  S.ui.pop = null;
  A.newTask({ dataset: { assignee: el.dataset.id } });
};
IN.memQ = el => {
  S.ui.memQ = el.value;
  render();
};
A.myColor = el => mutate(() => (me().c = el.dataset.v), { type: 'member.updateProfile', payload: { patch: { color: el.dataset.v } } });

/* ---------- the workspace ---------- */
const setWorkspace = (values, patch) =>
  mutate(
    () => {
      for (const w of [D().ws, ...D().workspaces.filter(w => w.id === D().ws.id)]) Object.assign(w, values);
    },
    { type: 'workspace.update', payload: { patch } },
  );
A.wsColor = el => setWorkspace({ c: el.dataset.v }, { color: el.dataset.v });
IN.wsToggle = el => setWorkspace({ [el.dataset.k]: el.checked }, { [el.dataset.k]: el.checked });
A.saveWorkspace = async () => {
  const name = $('#ws-name').value.trim();
  if (!name) return showErrors({ ws: 'Name your workspace' });
  const saved = await send('ws-save', async () => {
    await ask('workspace.update', { patch: { name } });
    await catchUp();
  });
  for (const w of [D().ws, ...D().workspaces.filter(w => w.id === D().ws.id)]) if (saved) w.name = name;
  if (!saved) return;
  S.ui.errors = {};
  render();
  toast('Workspace settings saved');
};
A.delWorkspace = () => {
  const { name } = D().ws;
  confirmDlg({
    title: `Delete ${name}?`,
    body: "Every project, task and comment in this workspace will be deleted for everyone. This can't be undone.",
    ok: 'Delete workspace',
    danger: true,
    typeName: name,
    run: async () => {
      try {
        await ask('workspace.delete', { name });
      } catch (err) {
        return oops(err);
      }
      pushAddress('/');
      await start();
      toast(`Deleted ${name}`);
    },
  });
};
