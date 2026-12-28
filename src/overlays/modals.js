/* ---------------- MODALS ---------------- */
import { routeReady } from '../core/features.js';
import { $$, MOD, ago, esc, fmtDate } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { PCOLORS, PICONS } from '../core/constants.js';
import { D, S, canSee, may, mem, offered, pColor, proj, task, teamsList } from '../core/store.js';
import { FT, av, fileIcon, filePrev, fileType, fileUrl, fsize, lbl, prPill, stPill } from '../ui/helpers.js';
import { focusKey, render } from '../shell/render.js';
import { cleanName, previewType } from '../../shared/files.js';
import { LIMITS } from '../../shared/limits.js';
import { LEVELS } from '../../shared/perms.js';
import { TEMPLATES } from '../../shared/templates.js';
import { teamModal } from '../features/teams.js';

export function openModal(m) {
  S.ui.modalOpeners = S.ui.modalOpeners || [];
  S.ui.modalOpeners[S.ui.modals.length] = S.ui.popOpener && S.ui.pop ? S.ui.popOpener : focusKey(document.activeElement);
  S.ui.modals.push(m);
  S.ui.pop = null;
  render();
  setTimeout(() => {
    const all = $$('.modal');
    const last = all[all.length - 1];
    const af = last?.querySelector('[autofocus]');
    (af || last?.querySelector('input,textarea,button'))?.focus();
  }, 30);
}
export function closeModal() {
  S.ui.modals.pop();
  S.ui.pop = null;
  render();
}
export function modalHtml(m) {
  const H = (title, sub = '') =>
    `<div class="modal-h"><div><h2 id="mt-${m.type}">${title}</h2>${sub ? `<div class="muted" style="font-size:12.5px;margin-top:2px">${sub}</div>` : ''}</div><button class="ibtn ibtn-sm" data-a="closeModal" aria-label="Close">${ic('x', 16)}</button></div>`;
  const wrap = (cls, inner) => `<div class="modal ${cls}" role="dialog" aria-modal="true" aria-labelledby="mt-${m.type}">${inner}</div>`;
  switch (m.type) {
    case 'task':
      return wrap('', taskModal(m, H));
    case 'project':
      return wrap('', projectModal(m, H));
    case 'share':
      return wrap('', shareModal(m, H));
    case 'invite':
      return wrap('', inviteModal(m, H));
    case 'confirm':
      return wrap('sm', confirmModal(m, H));
    case 'prompt':
      return wrap(
        'sm',
        `${H(esc(m.title))}<form class="modal-b" data-submit="promptSubmit"><div class="field"><label class="label" for="prompt-in">${esc(m.label)}</label><input class="input" id="prompt-in" value="${esc(m.value || '')}" ${m.max ? `maxlength="${m.max}"` : ''} autofocus></div></form><div class="modal-f"><span class="sp"></span><button class="btn btn-secondary" data-a="closeModal">Cancel</button><button class="btn btn-primary" data-a="promptSubmit">${esc(m.ok || 'Save')}</button></div>`,
      );
    case 'shortcuts':
      return wrap('lg', shortcutsModal(H));
    case 'team':
      return wrap('', teamModal(m, H));
    case 'filePreview':
      return wrap('lg', filePreviewModal(m, H));
    case 'milestone':
      return wrap('sm', milestoneModal(m, H));
    case 'saveView':
      return wrap(
        'sm',
        `${H('Save view', 'Save the current filters as a tab on this project.')}<form class="modal-b" data-submit="saveViewSubmit"><div class="field"><label class="label" for="sv-name">View name</label><input class="input" id="sv-name" maxlength="${LIMITS.name}" placeholder="e.g. Design review queue" autofocus></div><div class="field"><label class="label" for="sv-type">Layout</label><select class="select" id="sv-type"><option value="list">List</option><option value="board">Board</option><option value="table">Table</option></select></div>${m.nf ? `<div class="hint">${m.nf} filter${m.nf > 1 ? 's' : ''} will be saved with this view.</div>` : '<div class="alert info">' + ic('info', 14) + '<span>No filters are active — the view will show all tasks. You can add filters after saving.</span></div>'}</form><div class="modal-f"><span class="sp"></span><button class="btn btn-secondary" data-a="closeModal">Cancel</button><button class="btn btn-primary" data-a="saveViewSubmit">Save view</button></div>`,
      );
  }
  return '';
}
function milestoneModal(m, H) {
  const { msName, msDate } = S.ui.errors;
  const field = (id, label, error, attrs) =>
    `<div class="field"><label class="label" for="${id}">${label}</label><input class="input ${error ? 'is-error' : ''}" id="${id}" ${attrs} aria-invalid="${!!error}" aria-describedby="${id}-err">${error ? `<span class="err" id="${id}-err">${ic('circle-alert', 12)}${error}</span>` : ''}</div>`;
  return `${H(m.id ? 'Edit milestone' : 'New milestone')}<form class="modal-b" data-submit="saveMilestone" novalidate>
    ${field('ms-name', 'Name', msName, `value="${esc(m.name)}" maxlength="${LIMITS.name}" placeholder="e.g. Public beta" autofocus`)}
    ${field('ms-date', 'Date', msDate, `type="date" value="${esc(m.date)}"`)}
  </form><div class="modal-f">${m.id ? '<button class="btn btn-danger-ghost" data-a="delMilestone">Delete</button>' : ''}<span class="sp"></span><button class="btn btn-secondary" data-a="closeModal">Cancel</button><button class="btn btn-primary" data-a="saveMilestone">${m.id ? 'Save changes' : 'Add milestone'}</button></div>`;
}
export function formChip(pop, html, label) {
  return `<button class="pillbtn bordered" data-a="pop" data-pop="${pop}" data-id="__form" ${pop === 'date' ? `data-field="${label}"` : ''} aria-label="${esc(label)}">${html}</button>`;
}
export function taskModal(m, H) {
  const f = S.ui.form;
  const p = proj(f.project);
  const err = S.ui.errors.title;
  return `${H(m.edit ? 'Edit task' : 'New task', m.edit ? `<span class="mono">${task(m.edit)?.key}</span>` : '')}
  <form class="modal-b" data-submit="submitTask" style="gap:12px">
    <div class="field"><label class="sr" for="f-title">Task name</label><input class="input input-lg ${err ? 'is-error' : ''}" id="f-title" maxlength="${LIMITS.title}" data-in="form" data-f="title" value="${esc(f.title)}" placeholder="Task name" autofocus aria-invalid="${!!err}" aria-describedby="f-title-err" style="font-size:15px;font-weight:500">${err ? `<span class="err" id="f-title-err">${ic('circle-alert', 12)}${err}</span>` : ''}</div>
    <div class="field"><label class="sr" for="f-desc">Description</label><textarea class="textarea" id="f-desc" data-in="form" data-f="desc" placeholder="Add a description… (optional)" rows="3">${esc(f.desc)}</textarea></div>
    <div class="row" style="flex-wrap:wrap;gap:6px">
      ${formChip('project', `<span class="pdot" style="--c:${pColor(p)}"></span>${esc(p?.name || 'Project')}`, 'Project')}
      ${formChip('status', stPill(f.status), 'Status')}
      ${formChip('assignee', `${av(f.assignee, 'sm', false)}${esc(mem(f.assignee)?.name || 'Assignee')}`, 'Assignee')}
      ${formChip('priority', prPill(f.priority), 'Priority')}
      ${formChip('date', `${ic('calendar', 13)}${f.due ? 'Due ' + fmtDate(f.due) : 'Due date'}`, 'due')}
      ${formChip('date', `${ic('calendar-arrow-up', 13)}${f.start ? 'Starts ' + fmtDate(f.start) : 'Start date'}`, 'start')}
      ${formChip('labels', f.labels.length ? f.labels.map(lbl).join('') : `${ic('tag', 13)}Labels`, 'Labels')}
      ${formChip('recur', `${ic('repeat', 13)}${f.recur || 'Repeat'}`, 'Repeat')}
    </div>
    <div class="field"><span class="label">Subtasks</span>
      ${f.subtasks.map((s, i) => `<div class="subt" style="padding:0 4px">${ic('circle', 13)}<span class="s">${esc(s.title)}</span><button type="button" class="ibtn ibtn-xs x" style="opacity:1" data-a="formRmSub" data-i="${i}" aria-label="Remove">${ic('x', 12)}</button></div>`).join('')}
      <div class="inwrap">${ic('plus', 14)}<input class="input" id="f-sub" maxlength="${LIMITS.title}" data-key-enter="formAddSub" placeholder="Add a subtask and press Enter"></div></div>
    <div class="field"><span class="label">Attachments</span>
      ${f.files.length ? `<div class="col" style="gap:4px">${f.files.map((x, i) => `<div class="upl" style="padding:6px 10px">${fileIcon(cleanName(x.name), 12)}<span class="grow trunc">${esc(cleanName(x.name))}</span><span class="faint" style="font-size:11.5px">${fsize(x.size)}</span><button type="button" class="ibtn ibtn-xs" data-a="formRmFile" data-i="${i}" aria-label="Remove ${esc(cleanName(x.name))}">${ic('x', 12)}</button></div>`).join('')}</div>` : ''}
      <label class="dropzone" data-dropzone-form="1" style="padding:10px">${ic('paperclip', 14)}<span>Attach files</span><input type="file" multiple hidden data-in="formFiles"></label></div>
  </form>
  <div class="modal-f">${m.edit ? '' : `<label class="row" style="gap:8px;font-size:12.5px;color:var(--text-2);cursor:pointer"><input type="checkbox" class="toggle" id="f-more" data-in="formMore" ${f.more ? 'checked' : ''}>Create more</label>`}<span class="sp"></span>
    <span class="faint hide-m" style="font-size:11.5px"><kbd>${MOD}</kbd> <kbd>↵</kbd></span>
    <button class="btn btn-secondary" data-a="closeModal">Cancel</button><button class="btn btn-primary" data-a="submitTask" id="f-submit">${m.edit ? 'Save changes' : 'Create task'}</button></div>`;
}
export function projectModal(m, H) {
  const f = S.ui.pform;
  const err = S.ui.errors.pname;
  return `${H(m.edit ? 'Project settings' : 'New project', m.edit ? '' : 'Projects hold the tasks for one body of work.')}
  <form class="modal-b" data-submit="submitProject">
    <div class="row" style="gap:10px;align-items:flex-start">
      <button type="button" class="picon lg" style="--c:${PCOLORS[f.color]};cursor:default;flex-shrink:0;margin-top:22px" aria-hidden="true" tabindex="-1">${ic(f.icon, 18)}</button>
      <div class="field grow"><label class="label" for="p-name">Project name</label><input class="input ${err ? 'is-error' : ''}" id="p-name" maxlength="${LIMITS.name}" data-in="pform" data-f="name" value="${esc(f.name)}" placeholder="e.g. Website Redesign" autofocus aria-invalid="${!!err}">${err ? `<span class="err">${ic('circle-alert', 12)}${err}</span>` : ''}</div>
    </div>
    <div class="field"><label class="label" for="p-desc">Description</label><textarea class="textarea" id="p-desc" maxlength="${LIMITS.projectDesc}" data-in="pform" data-f="desc" rows="2" placeholder="What is this project about?">${esc(f.desc)}</textarea></div>
    <div class="row" style="gap:16px;align-items:flex-start;flex-wrap:wrap">
      <div class="field" style="flex:1;min-width:220px"><span class="label">Icon</span><div class="iconpick" role="radiogroup" aria-label="Icon">${PICONS.map(i => `<button type="button" role="radio" aria-checked="${f.icon === i}" class="${f.icon === i ? 'on' : ''}" data-a="pformSet" data-f="icon" data-v="${i}" aria-label="${i}">${ic(i, 15)}</button>`).join('')}</div></div>
      <div class="field"><span class="label">Color</span><div class="swatches" role="radiogroup" aria-label="Color" style="max-width:140px">${Object.entries(
        PCOLORS,
      )
        .map(
          ([k, v]) =>
            `<button type="button" role="radio" aria-checked="${f.color === k}" class="sw ${f.color === k ? 'on' : ''}" style="--c:${v};width:22px;height:22px" data-a="pformSet" data-f="color" data-v="${k}" aria-label="${k}">${f.color === k ? ic('check', 12) : ''}</button>`,
        )
        .join('')}</div></div>
    </div>
    <div class="row" style="gap:12px;flex-wrap:wrap">
      ${
        offered('teams')
          ? `<div class="field" style="flex:1;min-width:150px"><label class="label" for="p-team">Team</label><select class="select" id="p-team" data-in="pform" data-f="team"><option value="" ${f.team ? '' : 'selected'}>No team</option>${teamsList()
              .map(t => `<option value="${t.id}" ${f.team === t.id ? 'selected' : ''}>${esc(t.name)}</option>`)
              .join('')}</select></div>`
          : ''
      }
      <div class="field" style="flex:1;min-width:150px"><label class="label" for="p-lead">Lead</label><select class="select" id="p-lead" data-in="pform" data-f="lead">${D()
        .members.filter(x => x.status === 'active')
        .map(x => `<option value="${x.id}" ${f.lead === x.id ? 'selected' : ''}>${esc(x.name)}</option>`)
        .join('')}</select></div>
      <div class="field" style="flex:1;min-width:150px"><label class="label" for="p-due">Target date</label><input type="date" class="input" id="p-due" data-in="pform" data-f="due" value="${f.due || ''}"></div>
    </div>
    ${m.edit ? '' : `<div class="field"><span class="label">Template</span><div class="tmpls" role="radiogroup">${TEMPLATES.map(t => `<button type="button" role="radio" aria-checked="${f.tmpl === t.id}" class="opt ${f.tmpl === t.id ? 'on' : ''}" data-a="pformSet" data-f="tmpl" data-v="${t.id}" style="padding:10px">${ic(t.icon, 16)}<b style="font-size:12.5px">${t.name}</b><span>${t.tasks.length ? t.tasks.length + ' starter tasks' : t.desc}</span></button>`).join('')}</div></div>`}
  </form>
  <div class="modal-f"><span class="sp"></span><button class="btn btn-secondary" data-a="closeModal">Cancel</button><button class="btn btn-primary" data-a="submitProject">${m.edit ? 'Save changes' : 'Create project'}</button></div>`;
}
const LEVEL_NAMES = { view: 'Can view', comment: 'Can comment', edit: 'Can edit', full: 'Full access' };
/* A guest can comment at most. */
const levelsFor = role => (role === 'Guest' ? LEVELS.slice(0, 2) : LEVELS);
export const levelFor = (role, wanted) => (levelsFor(role).includes(wanted) ? wanted : 'comment');
const levelOptions = (levels, now) => levels.map(l => `<option value="${l}" ${l === now ? 'selected' : ''}>${LEVEL_NAMES[l]}</option>`).join('');

/* Someone who can't manage the project sees who is in it, and no more. */
export function shareModal(m, H) {
  const p = proj(m.id);
  if (!canSee(p)) return H('Share');
  const can = may(p, 'full');
  const q = m.q.trim().toLowerCase();
  const found = q ? D().members.filter(x => !p.members.includes(x.id) && (x.name.toLowerCase().includes(q) || x.email.toLowerCase().includes(q))) : [];
  const guestLevel = LEVEL_NAMES[levelFor('Guest', m.level)].toLowerCase();
  const people = [...p.members].sort((a, b) => (b === p.lead) - (a === p.lead));
  const add = `<form class="row" style="gap:6px;align-items:flex-start" data-submit="shareInvite"><div class="grow"><label class="sr" for="share-in">Add people</label><input class="input ${m.err ? 'is-error' : ''}" id="share-in" placeholder="Add people by name or email" value="${esc(m.q)}" data-in="shareQ" autocomplete="off" aria-describedby="share-err" autofocus>${m.err ? `<span class="err" id="share-err" role="alert">${ic('circle-alert', 12)}${esc(m.err)}</span>` : ''}</div>
      <select class="select" id="share-perm" style="width:132px" data-in="shareLevel" aria-label="Permission">${levelOptions(LEVELS, m.level)}</select>
      <button class="btn btn-primary" data-a="shareInvite" type="button">Invite</button></form>
    ${
      q && (!m.err || found.length)
        ? `<div class="panel" style="padding:4px">${
            found
              .map(
                x =>
                  `<button class="mi" data-a="shareAdd" data-mid="${x.id}">${av(x.id, 'sm', false)}${esc(x.name)}<span class="r">${x.role === 'Guest' ? `Guest · ${guestLevel} · ${esc(x.email)}` : esc(x.email)}</span></button>`,
              )
              .join('') ||
            `<div class="mi faint" style="cursor:default;height:auto;white-space:normal">${q.includes('@') ? `Invite ${esc(q)} as a guest who ${guestLevel}. They only see this project.` : 'No one else here has that name. Enter an email address to invite someone new.'}</div>`
          }</div>`
        : ''
    }`;
  const personRow = id => {
    const x = mem(id);
    if (!x) return '';
    const perm = id === p.lead ? 'full' : p.perms?.[id];
    const about = [x.email, id === p.lead && 'Project lead', x.role === 'Guest' && 'Guest', x.status === 'invited' && 'Invited'].filter(Boolean).join(' · ');
    const level =
      can && id !== p.lead && id !== D().me
        ? `<select class="select" style="width:auto;height:26px;font-size:12px;border-color:transparent;background-color:transparent" data-in="sharePerm" data-id="${p.id}" data-mid="${id}" aria-label="Permission for ${esc(x.name)}">${levelOptions(levelsFor(x.role), perm)}<option value="remove">Remove from project</option></select>`
        : `<span class="muted" style="font-size:12.5px;padding-right:8px">${LEVEL_NAMES[perm] ?? ''}</span>`;
    return `<div class="row" style="min-height:44px">${av(id, 'md', false)}<div class="grow" style="min-width:0"><div class="trunc" style="font-weight:500;font-size:13px">${esc(x.name)}${id === D().me ? ' <span class="faint" style="font-weight:400">(you)</span>' : ''}</div><div class="faint trunc" style="font-size:11.5px">${esc(about)}</div></div>${level}</div>`;
  };
  const open = p.access !== 'private';
  const everyone = `Everyone in ${esc(D().ws.name)}`;
  const access = can
    ? `<select class="select" style="height:28px;width:auto;border-color:transparent;padding-left:4px;font-weight:500" data-in="shareAccess" data-id="${p.id}" aria-label="General access"><option value="private" ${open ? '' : 'selected'}>Only people in the project</option><option value="workspace" ${open ? 'selected' : ''}>${everyone}</option></select>`
    : `<div style="font-weight:500;padding-left:4px">${open ? everyone : 'Only people in the project'}</div>`;
  return `${H(`${can ? 'Share' : 'People in'} “${esc(p.name)}”`)}
  <div class="modal-b">
    ${can ? add : ''}
    <div><div class="eyebrow" style="margin-bottom:4px">People in the project</div>${people.map(personRow).join('')}</div>
    <div style="border-top:1px solid var(--divider);padding-top:12px"><div class="eyebrow" style="margin-bottom:8px">General access</div>
      <div class="row" style="gap:10px"><span class="ftype" style="--c:var(--text-2)">${ic(open ? 'building-2' : 'lock', 14)}</span><div class="grow">${access}<div class="faint" style="font-size:11.5px;padding-left:4px">${open ? 'Members can view and comment. Admins can manage the project. Guests have to be added.' : 'Only the people listed above can open this project.'}</div></div></div></div>
  </div>
  <div class="modal-f"><button class="btn btn-secondary" data-a="copyLink" data-pid="${p.id}">${ic('link', 14)}Copy link</button><span class="sp"></span><button class="btn btn-primary" data-a="closeModal">Done</button></div>`;
}
export function inviteModal(m, H) {
  const err = S.ui.errors.invite;
  return `${H('Invite to ' + esc(D().ws.name), 'Invited people get an email with a link to join.')}
  <form class="modal-b" data-submit="submitInvite">
    <div class="field"><label class="label" for="inv-emails">Email addresses</label><textarea class="textarea ${err ? 'is-error' : ''}" id="inv-emails" placeholder="name@company.com, another@company.com" rows="3" autofocus>${esc(S.ui.inviteDraft || '')}</textarea>${err ? `<span class="err">${ic('circle-alert', 12)}${esc(err)}</span>` : '<span class="hint">Separate multiple addresses with commas.</span>'}</div>
    <div class="row" style="gap:12px"><div class="field grow"><label class="label" for="inv-role">Role</label><select class="select" id="inv-role">${['Member', 'Admin', 'Guest'].map(r => `<option>${r}</option>`).join('')}</select></div>
    ${
      teamsList().length
        ? `<div class="field grow"><label class="label" for="inv-team">Team</label><select class="select" id="inv-team"><option value="">No team</option>${teamsList()
            .map(t => `<option value="${t.id}">${esc(t.name)}</option>`)
            .join('')}</select></div>`
        : ''
    }</div>
    <div class="alert info">${ic('info', 14)}<span><b>Guests</b> only see projects they're added to. They can comment there, and aren't in a team.</span></div>
  </form>
  <div class="modal-f"><span class="sp"></span><button class="btn btn-secondary" data-a="closeModal">Cancel</button><button class="btn btn-primary" data-a="submitInvite" id="inv-submit">Send invites</button></div>`;
}
export function confirmModal(m) {
  const needs = m.typeName;
  const ok = !needs || (S.ui.confirmText || '') === needs;
  return `<div class="modal-b" style="padding-top:18px;gap:10px">
    <div class="row" style="gap:12px;align-items:flex-start"><span class="ftype" style="--c:${m.danger ? 'var(--red)' : 'var(--amber)'};width:34px;height:34px;border-radius:9px">${ic(m.icon || (m.danger ? 'trash-2' : 'archive'), 17)}</span>
    <div class="grow"><h2 id="mt-confirm" style="font-size:15px;font-weight:600;margin:4px 0 6px;overflow-wrap:anywhere">${esc(m.title)}</h2><p class="muted" style="margin:0;font-size:13px;line-height:1.55">${m.body}</p></div></div>
    ${needs ? `<div class="field" style="margin-top:6px"><label class="label" for="confirm-in" style="font-weight:400;color:var(--text-2)">Type <b style="color:var(--text);font-weight:600">${esc(needs)}</b> to confirm</label><input class="input" id="confirm-in" data-in="confirmText" autocomplete="off" autofocus value="${esc(S.ui.confirmText || '')}"></div>` : ''}
  </div>
  <div class="modal-f"><span class="sp"></span><button class="btn btn-secondary" data-a="closeModal" ${needs ? '' : 'autofocus'}>${esc(m.cancel || 'Cancel')}</button><button class="btn ${m.danger ? 'btn-danger' : 'btn-primary'}" data-a="confirmOk" ${ok ? '' : 'disabled'}>${esc(m.ok)}</button></div>`;
}
/* The third value is the page, or the part of a page, that a shortcut needs. */
const SHORTCUTS = [
  [
    'General',
    [
      ['Command menu', [MOD, 'K']],
      ['Search', ['/'], 'search'],
      ['Keyboard shortcuts', ['?']],
      ['Toggle sidebar', ['[']],
      ['Toggle dark mode', [MOD, 'Shift', 'L']],
      ['Close panel or dialog', ['Esc']],
    ],
  ],
  [
    'Create',
    [
      ['New task', ['N'], 'tasks'],
      ['New project', ['P'], 'projects'],
      ['Submit form', [MOD, '↵'], 'tasks'],
      ['Send comment', [MOD, '↵']],
    ],
  ],
  [
    'Navigate',
    [
      ['Go to Home', ['G', 'H']],
      ['Go to My Tasks', ['G', 'T'], 'mytasks'],
      ['Go to Projects', ['G', 'P'], 'projects'],
      ['Go to Inbox', ['G', 'I'], 'inbox'],
      ['Go to Calendar', ['G', 'C'], 'calendar'],
      ['Go to Settings', ['G', 'S']],
    ],
  ],
  [
    'Command menu',
    [
      ['Move selection', ['↑', '↓']],
      ['Run command', ['↵']],
      ['Search mode', ['Tab'], 'search'],
    ],
  ],
];
export const readyShortcuts = () =>
  SHORTCUTS.map(([group, list]) => [group, list.filter(([, , needs]) => !needs || routeReady(needs))]).filter(([, list]) => list.length);
export function shortcutsModal(H) {
  return `${H('Keyboard shortcuts')}<div class="modal-b" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:22px">${readyShortcuts()
    .map(
      ([g, list]) =>
        `<div><div class="eyebrow" style="margin-bottom:6px">${g}</div>${list.map(([n, k]) => `<div class="row" style="height:30px;font-size:13px;border-bottom:1px solid var(--divider)"><span class="grow">${n}</span>${k.map((x, i) => `${i && k[0] === 'G' ? '<span class="faint" style="font-size:11px">then</span>' : ''}<kbd>${x}</kbd>`).join('')}</div>`).join('')}</div>`,
    )
    .join('')}</div>`;
}
/* id: of the file. When it is gone, the dialog closes (src/shell/tidy.js). */
export function filePreviewModal({ id }, H) {
  const f = D().files.find(f => f.id === id);
  if (!f) return H('File');
  const on = task(f.task);
  const link = (label, icon, href, more, cls = 'btn-secondary') => `<a class="btn ${cls}" href="${href}" ${more}>${ic(icon, 14)}${label}</a>`;
  return `${H(esc(f.name), `${FT[fileType(f.name)].n} · ${fsize(f.size)} · Uploaded by ${esc(mem(f.by)?.name ?? 'someone')} ${ago(f.at)}`)}
  <div class="modal-b"><div style="border:1px solid var(--border);border-radius:var(--r-lg);overflow:hidden">${filePrev(f, { full: true })}</div>
  ${on ? `<div class="row faint" style="font-size:12.5px">${ic('link', 13)}Attached to <button class="link" data-a="openFileTask" data-id="${on.id}">${esc(on.title)}</button></div>` : ''}</div>
  <div class="modal-f"><button class="btn btn-secondary" data-a="copyLink" data-id="${f.id}">${ic('link', 14)}Copy link</button><span class="sp"></span>
    ${previewType(f.name) === 'application/pdf' ? link('Open in new tab', 'external-link', fileUrl(f), 'target="_blank" rel="noopener"') : ''}
    ${link('Download', 'download', fileUrl(f, { download: true }), 'download', 'btn-primary')}</div>`;
}
