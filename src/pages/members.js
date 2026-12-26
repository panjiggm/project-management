/* ---------- MEMBERS / PROFILE / TEAMS ---------- */
import { esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { partReady } from '../core/features.js';
import { ROLES } from '../core/constants.js';
import { D, S, TM, allTasks, canAddTo, canSee, isAdmin, isOver, me, progressOf, team, teamsList, visibleProjects } from '../core/store.js';
import { av, avStack, empty, lastSeenHtml, pIcon, pStatus, picker, progBar } from '../ui/helpers.js';
import { sortTasks } from '../shell/view-engine.js';
import { actHtml, miniRow } from '../components/task-list.js';
import { page404 } from './errors.js';

export const inviteBtn = label => (isAdmin() ? `<button class="btn btn-primary" data-a="invite">${ic('user-plus', 14)}${label}</button>` : '');
/* Someone's role, with a menu to change it. A guest doesn't get to know the roles of others. */
export function roleHtml(m) {
  if (isAdmin() && m.role !== 'Owner' && m.id !== D().me)
    return picker(true, { pop: 'role', id: m.id }, `${m.role}${ic('chevron-down', 12)}`, { cls: 'bordered' });
  return `<span class="pillbtn ro">${m.role === 'Owner' ? ic('crown', 13) : ''}${m.role ?? '—'}</span>`;
}
export function statusHtml(m) {
  if (m.status === 'active') return '<span class="badge green"><span class="dot"></span>Active</span>';
  return m.inviteExpiresAt < Date.now()
    ? '<span class="badge gray"><span class="dot"></span>Invite expired</span>'
    : '<span class="badge amber"><span class="dot"></span>Invited</span>';
}
export function pageMembers() {
  const u = S.ui;
  const q = (u.memQ || '').toLowerCase();
  const role = u.memRole || 'all';
  const ms = D().members.filter(m => (role === 'all' || m.role === role) && (!q || m.name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)));
  const guest = me().role === 'Guest';
  const pending = D().members.filter(m => m.status === 'invited').length;
  const tab = u.membersTab;
  return `<div class="page wide" style="max-width:1200px">
    <div class="ph"><div><h1>Members</h1><p>${D().members.length} ${D().members.length === 1 ? 'person' : 'people'} in ${guest ? 'your projects' : esc(D().ws.name)}${pending ? ` · ${pending} pending` : ''}</p></div><div class="acts">${inviteBtn('Invite member')}</div></div>
    <div class="tabs" style="margin-bottom:14px">${[
      ['members', 'Members'],
      ...(partReady('teams') && !guest ? [['teams', 'Teams']] : []),
      ['roles', 'Roles & permissions'],
    ]
      .map(([k, n]) => `<button class="tab ${tab === k ? 'on' : ''}" data-a="set" data-k="membersTab" data-v="${k}">${n}</button>`)
      .join('')}</div>
    ${
      tab === 'teams'
        ? `<div class="row" style="margin-bottom:12px"><span class="muted" style="font-size:13px">${plural(teamsList().length, 'team')}</span><span class="sp"></span>${newTeamBtn('btn-secondary btn-sm')}</div>${teamsGrid()}`
        : tab === 'roles'
          ? permsTable()
          : `
    <div class="row" style="margin-bottom:12px;gap:8px;flex-wrap:wrap"><div class="inwrap">${ic('search', 13)}<input class="input search-sm" id="mem-q" data-in="memQ" placeholder="Search by name or email" value="${esc(u.memQ || '')}" aria-label="Search members"></div>
      <div class="seg">${['all', ...ROLES].map(r => `<button class="${role === r ? 'on' : ''}" data-a="set" data-k="memRole" data-v="${r}">${r === 'all' ? 'All' : r}</button>`).join('')}</div></div>
    <div class="panel" style="overflow-x:auto">${
      ms.length
        ? `<table class="perm-t" style="min-width:880px"><thead><tr><th style="padding-left:14px">Member</th><th style="text-align:left">Role</th>${partReady('teams') && !guest ? '<th style="text-align:left">Team</th>' : ''}<th>Active projects</th><th>Tasks</th><th style="text-align:left">Last active</th><th style="text-align:left">Status</th><th></th></tr></thead><tbody>
    ${ms
      .map(m => {
        const ap = visibleProjects().filter(p => p.members.includes(m.id) && p.status !== 'complete').length;
        const ot = allTasks().filter(t => t.assignee === m.id && t.status !== 'done').length;
        return `<tr data-ctx="member" data-id="${m.id}"><td style="padding-left:14px"><button class="row" data-a="go" data-r="member" data-id="${m.id}" style="gap:10px;text-align:left">${av(m.id, 'md', false)}<span class="col"><b style="font-weight:500">${esc(m.name)}${m.id === D().me ? ' <span class="faint" style="font-weight:400">(you)</span>' : ''}</b><span class="faint" style="font-size:12px">${esc(m.email)}</span></span></button></td>
      <td style="text-align:left">${roleHtml(m)}</td>
      ${partReady('teams') && !guest ? `<td style="text-align:left">${m.team ? `<span class="row">${ic(TM[m.team].icon, 13)}${esc(TM[m.team].name)}</span>` : '<span class="faint">No team</span>'}</td>` : ''}<td class="num">${ap}</td><td class="num">${ot}</td>
      <td style="text-align:left" class="muted">${guest ? '—' : lastSeenHtml(m)}</td>
      <td style="text-align:left">${statusHtml(m)}</td>
      <td><button class="ibtn ibtn-sm" data-a="ctxBtn" data-ctx="member" data-id="${m.id}" aria-label="Member options">${ic('ellipsis', 14)}</button></td></tr>`;
      })
      .join('')}
    </tbody></table>`
        : empty('search-x', 'No results found', 'No members match that search.', '', 'sm')
    }</div>`
    }
  </div>`;
}
/* What each role may do, in the order of ROLES. The server has the same rules in worker/access.js. */
export const roleRights = ({ permCreate, permGuests }) =>
  [
    ['openShared', 'See and comment on projects open to the workspace', 1, 1, 1, 0],
    ['manageShared', 'Edit and manage those projects without being added', 1, 1, 0, 0],
    ['openPrivate', 'Open private projects without being added', 0, 0, 0, 0],
    ['commentAdded', "Comment in projects they're added to", 1, 1, 1, 1],
    ['editAdded', 'Get permission to edit or manage a project', 1, 1, 1, 0],
    ['create', 'Create projects', 1, 1, permCreate, 0],
    ['guests', 'Invite guests to a project they manage', 1, 1, permGuests, 0],
    ['admin', 'Manage members, roles, teams and workspace settings', 1, 1, 0, 0],
    ['remove', 'Delete the workspace', 1, 0, 0, 0],
  ].map(([id, name, ...may]) => ({ id, name, may: may.map(Boolean) }));
export function permsTable() {
  const yes = `<span style="color:var(--green);display:inline-flex" role="img" aria-label="Allowed">${ic('check', 15)}</span>`;
  const no = `<span class="faint" style="display:inline-flex" role="img" aria-label="Not allowed">${ic('minus', 15)}</span>`;
  return `<div class="panel" style="overflow-x:auto"><table class="perm-t" style="min-width:560px"><thead><tr><th style="padding-left:14px">Permission</th>${ROLES.map(r => `<th>${r}</th>`).join('')}</tr></thead><tbody>${roleRights(
    D().ws,
  )
    .map(r => `<tr><td style="padding-left:14px">${r.name}</td>${r.may.map(v => `<td>${v ? yes : no}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
}
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
export const newTeamBtn = cls => (isAdmin() ? `<button class="btn ${cls}" data-a="newTeam">${ic('plus', 14)}New team</button>` : '');
export function teamsGrid() {
  if (!teamsList().length) {
    const why = isAdmin() ? 'Create a team to group people and projects.' : 'An admin can create teams to group people and projects.';
    return `<div class="panel">${empty('users', 'No teams yet', why, newTeamBtn('btn-primary btn-sm'))}</div>`;
  }
  return `<div class="pgrid">${teamsList()
    .map(t => {
      const ms = D().members.filter(m => m.team === t.id);
      const ps = visibleProjects().filter(p => p.team === t.id);
      return `<div class="pcard" data-a="go" data-r="team" data-id="${t.id}" role="link" tabindex="0"><div class="row"><span class="picon" style="--c:${t.c}">${ic(t.icon, 15)}</span><b style="font-weight:600;font-size:14px">${esc(t.name)}</b></div><div class="desc">${esc(t.desc)}</div><div class="foot"><span class="row" style="gap:4px">${ic('users', 12)}${plural(ms.length, 'member')}</span><span class="row" style="gap:4px">${ic('folder', 12)}${plural(ps.length, 'project')}</span><span class="sp"></span>${avStack(
        ms.map(m => m.id),
        4,
      )}</div></div>`;
    })
    .join('')}</div>`;
}
export function pageTeams() {
  const button = teamsList().length ? newTeamBtn('btn-primary') : '';
  return `<div class="page"><div class="ph"><div><h1>Teams</h1><p>Groups of people who work on projects together.</p></div><div class="acts">${button}</div></div>${teamsGrid()}</div>`;
}
export function pageTeam() {
  const t = team(S.ui.params.id);
  if (!t) return page404();
  const ms = D().members.filter(m => m.team === t.id);
  const ps = visibleProjects().filter(p => p.team === t.id);
  const ts = allTasks().filter(x => ms.some(m => m.id === x.assignee) && x.status !== 'done');
  return `<div class="page">
    <div class="ph"><div class="row" style="gap:12px"><span class="picon lg" style="--c:${t.c}">${ic(t.icon, 18)}</span><div><h1>${esc(t.name)}</h1><p style="margin:2px 0 0">${esc(t.desc)}</p></div></div><div class="acts">${isAdmin() ? `<button class="btn btn-secondary" data-a="editTeam" data-id="${t.id}">${ic('pencil', 14)}Edit team</button>` : ''}</div></div>
    <div class="grid2"><div class="stack">
      <section class="panel"><div class="panel-h"><h2>Projects</h2><span class="faint">${ps.length}</span></div>${ps.map(p => `<div class="mini" data-a="go" data-r="project" data-id="${p.id}">${pIcon(p, '', 14)}<span class="tt">${esc(p.name)}</span>${pStatus(p.status)}<span class="row" style="width:120px">${progBar(progressOf(p.id))}</span></div>`).join('') || '<div class="panel-b faint">No projects</div>'}</section>
      <section class="panel"><div class="panel-h"><h2>Open tasks</h2><span class="faint">${ts.length}</span></div>${sortTasks(ts, { f: 'due', dir: 1 })
        .slice(0, 8)
        .map(x => miniRow(x))
        .join('')}</section>
    </div>
    <section class="panel" style="align-self:start"><div class="panel-h"><h2>Members</h2><span class="faint">${ms.length}</span></div>${ms.map(m => `<div class="mini" style="min-height:48px" data-a="go" data-r="member" data-id="${m.id}">${av(m.id, 'md', false)}<div class="grow"><div style="font-weight:500">${esc(m.name)}</div><div class="faint" style="font-size:12px">${esc(m.title)}</div></div><span class="badge">${m.role}</span></div>`).join('') || '<div class="panel-b faint">No members</div>'}</section></div>
  </div>`;
}
export function pageMember() {
  const m = D().members.find(m => m.id === S.ui.params.id);
  if (!m) return page404();
  const about = [esc(m.title), partReady('teams') && m.team && esc(TM[m.team].name)].filter(Boolean).join(' · ');
  const ts = allTasks().filter(t => t.assignee === m.id);
  const open = ts.filter(t => t.status !== 'done');
  const done = ts.filter(t => t.status === 'done');
  const ps = visibleProjects().filter(p => p.members.includes(m.id) && p.status !== 'complete' && canSee(p));
  const acts = D()
    .activity.filter(a => a.by === m.id)
    .slice(0, 8);
  const tab = S.ui.memTab || 'assigned';
  return `<div class="page">
    <div class="row" style="gap:18px;margin-bottom:22px;flex-wrap:wrap;align-items:flex-start">
      ${av(m.id, 'xl presence quiet', false)}
      <div class="grow" style="min-width:220px"><div class="row" style="gap:10px;flex-wrap:wrap"><h1 style="font-size:var(--fs-2xl);margin:0;font-weight:600;letter-spacing:-.02em">${esc(m.name)}</h1>${m.role ? `<span class="badge">${m.role === 'Owner' ? ic('crown', 11) : ''}${m.role}</span>` : ''}${m.status === 'invited' ? statusHtml(m) : ''}</div>
        ${about ? `<div class="muted" style="margin-top:3px">${about}</div>` : ''}
        <div class="row faint" style="margin-top:8px;gap:14px;font-size:12.5px;flex-wrap:wrap">${m.email ? `<span class="row" style="gap:5px">${ic('mail', 13)}<span style="user-select:all">${esc(m.email)}</span></span><span class="row" style="gap:5px">${ic('clock', 13)}${lastSeenHtml(m)}</span>` : ''}</div></div>
      <div class="row">${m.email ? `<button class="btn btn-secondary" data-a="copyText" data-text="${esc(m.email)}">${ic('copy', 14)}Copy email</button>` : ''}${canAddTo() ? `<button class="btn btn-primary" data-a="newTask" data-assignee="${m.id}">${ic('plus', 14)}Assign task</button>` : ''}<button class="ibtn" data-a="ctxBtn" data-ctx="member" data-id="${m.id}" aria-label="More">${ic('ellipsis', 16)}</button></div>
    </div>
    <div class="stats" style="margin-bottom:18px">
      <div class="stat"><span class="k">Active projects</span><span class="v">${ps.length}</span></div>
      <div class="stat"><span class="k">Assigned tasks</span><span class="v">${open.length}</span></div>
      <div class="stat"><span class="k">Completed tasks</span><span class="v">${done.length}</span></div>
      <div class="stat"><span class="k">Overdue</span><span class="v" style="${open.filter(isOver).length ? 'color:var(--red)' : ''}">${open.filter(isOver).length}</span></div>
    </div>
    <div class="grid2"><section class="panel"><div class="tabs" style="padding:0 8px">${[
      ['assigned', `Assigned · ${open.length}`],
      ['completed', `Completed · ${done.length}`],
    ]
      .map(([k, n]) => `<button class="tab ${tab === k ? 'on' : ''}" data-a="set" data-k="memTab" data-v="${k}">${n}</button>`)
      .join('')}</div>
      ${(tab === 'assigned' ? sortTasks(open, { f: 'due', dir: 1 }) : done).map(t => miniRow(t, { av: false })).join('') || empty('list-checks', 'No tasks here', 'Nothing to show in this list.', '', 'sm')}</section>
      <div class="stack"><section class="panel"><div class="panel-h"><h2>Active projects</h2></div>${ps.map(p => `<div class="mini" data-a="go" data-r="project" data-id="${p.id}">${pIcon(p, '', 14)}<span class="tt">${esc(p.name)}</span><span class="faint" style="font-size:12px">${p.lead === m.id ? 'Lead' : 'Member'}</span></div>`).join('') || '<div class="panel-b faint">No active projects</div>'}</section>
      <section class="panel"><div class="panel-h"><h2>Recent activity</h2></div><div class="panel-b feed">${acts.map(a => actHtml(a)).join('') || '<span class="faint">No recent activity</span>'}</div></section></div></div>
  </div>`;
}
