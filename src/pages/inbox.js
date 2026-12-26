/* ---------- INBOX ---------- */
import { ago, esc } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { S, commentsOf, inbox, may, mem, pColor, proj, task } from '../core/store.js';
import { av, empty } from '../ui/helpers.js';
import { cellAssignee, cellDue, cellPrio, cellStatus } from '../components/task-list.js';
import { commentBox, commentHtml } from '../overlays/drawer.js';

export function pageInbox() {
  const cats = [
    ['all', 'All'],
    ['mention', 'Mentions'],
    ['assign', 'Assignments'],
    ['comment', 'Comments'],
    ['update', 'Updates'],
  ];
  const cat = S.ui.inboxCat;
  const all = inbox();
  // A request for access is among the updates.
  const isIn = (n, k) => k === 'all' || n.type === k || (k === 'update' && n.type === 'access');
  const count = k => all.filter(n => isIn(n, k) && !n.read).length;
  let ns = all.filter(n => isIn(n, cat));
  if (S.ui.inboxUnread) ns = ns.filter(n => !n.read);
  const sel = all.find(n => n.id === S.ui.inboxSel);
  return `<div class="page flush">
    <div style="display:grid;grid-template-columns:minmax(0,420px) minmax(0,1fr);flex:1;min-height:0" class="inbox-grid">
      <style>@media(max-width:900px){.inbox-grid{grid-template-columns:minmax(0,1fr)!important}.inbox-prev{display:${sel ? 'flex' : 'none'}!important;position:fixed;inset:0;z-index:48;background:var(--surface)}}</style>
      <div style="border-right:1px solid var(--border);display:flex;flex-direction:column;min-height:0">
        <div style="padding:18px var(--gutter) 0" class="row"><h1 style="font-size:var(--fs-xl);margin:0;font-weight:600;letter-spacing:-.015em">Inbox</h1><span class="sp"></span>
          <label class="row" style="font-size:12px;color:var(--text-2);gap:6px;cursor:pointer"><input type="checkbox" class="toggle" data-a="toggleUnreadOnly" ${S.ui.inboxUnread ? 'checked' : ''}>Unread</label>
          <button class="ibtn ibtn-sm" data-a="markAllRead" data-tip="Mark all as read" aria-label="Mark all as read">${ic('check-check', 15)}</button></div>
        <div class="tabs inbox-tabs" role="tablist">${cats.map(([k, n]) => `<button role="tab" class="tab ${cat === k ? 'on' : ''}" data-a="set" data-k="inboxCat" data-v="${k}">${n}${count(k) ? `<span class="cnt">${count(k)}</span>` : ''}</button>`).join('')}</div>
        <div class="inbox-list" data-keep="inbox-list">
          ${ns.length ? ns.map(n => inboxItem(n, sel && sel.id === n.id)).join('') : empty('inbox', "You're all caught up.", S.ui.inboxUnread ? 'No unread notifications in this category.' : 'New mentions, assignments, and comments will show up here.', '', 'sm')}
        </div>
      </div>
      <div class="inbox-prev" style="display:flex;flex-direction:column;min-height:0;overflow-y:auto">${sel ? inboxPreview(sel) : `<div class="fullstate"><div class="box"><div class="empty-state" style="padding:0"><div class="glyph">${ic('mail-open', 20)}</div><h2 class="es-h">Select a notification</h2><p>Read the conversation and reply without leaving your inbox.</p></div></div></div>`}</div>
    </div>
  </div>`;
}
const strong = text => `<b style="font-weight:600">${esc(text)}</b>`;
const muted = text => `<span class="muted">${esc(text)}</span>`;
export function notifText(n) {
  const about = n.task ? task(n.task).title : n.project ? proj(n.project).name : '';
  const [, moved, to] = (about && n.text.match(/^(moved) (to .+)$/)) || [];
  const what = moved ? `${muted(moved)} ${strong(about)} ${muted(to)}` : `${muted(n.text)} ${about && strong(about)}`;
  return `${strong(mem(n.by)?.name ?? 'Someone')} ${what}`;
}
/* The project a notification is about, if there is one. */
export const notifProject = n => proj(n.task ? task(n.task).project : n.project);
export function inboxItem(n, on) {
  const p = notifProject(n);
  const typeIc = { mention: 'at-sign', assign: 'user-plus', comment: 'message-square', update: 'refresh-cw', access: 'lock' }[n.type];
  return `<div class="row" style="align-items:flex-start;gap:10px;padding:12px var(--gutter);border-bottom:1px solid var(--divider);cursor:pointer;position:relative;${on ? 'background:var(--surface-2);' : ''}" data-a="selNotif" data-id="${n.id}" role="button" tabindex="0">
    ${!n.read ? '<span style="position:absolute;left:6px;top:22px;width:6px;height:6px;border-radius:50%;background:var(--accent)" aria-label="Unread"></span>' : ''}
    ${av(n.by, 'md', false)}
    <div class="grow" style="font-size:13px;line-height:1.45">
      <div>${notifText(n)}</div>
      ${n.snippet ? `<div class="trunc muted" style="font-size:12.5px;margin-top:2px">${esc(n.snippet)}</div>` : ''}
      <div class="row" style="gap:6px;margin-top:5px;font-size:11.5px;color:var(--text-3)">${ic(typeIc, 11)}${p ? `<span class="pdot" style="--c:${pColor(p)};width:6px;height:6px"></span>${esc(p.name)}<span>·</span>` : ''}<span>${ago(n.at)}</span></div>
    </div>
    <button class="ibtn ibtn-xs" data-a="toggleRead" data-id="${n.id}" data-tip="${n.read ? 'Mark as unread' : 'Mark as read'}" aria-label="${n.read ? 'Mark as unread' : 'Mark as read'}">${ic(n.read ? 'mail' : 'mail-open', 13)}</button>
  </div>`;
}
/* What a notification without a task leads to. */
function nextStep(n) {
  const p = notifProject(n);
  if (!p) return '<button class="btn btn-secondary" data-a="go" data-r="mytasks">Open My Tasks</button>';
  if (n.type === 'access' && may(p, 'full')) return `<button class="btn btn-primary" data-a="share" data-id="${p.id}">Share project</button>`;
  return `<button class="btn btn-secondary" data-a="go" data-r="project" data-id="${p.id}" data-tab="overview">Open project</button>`;
}
export function inboxPreview(n) {
  const t = n.task && task(n.task);
  if (!t)
    return `<div style="padding:24px 28px"><button class="btn btn-sm btn-ghost" data-a="set" data-k="inboxSel" data-v="" style="margin:-4px 0 12px -8px">${ic('arrow-left', 14)}Back</button>
      <div class="row" style="gap:12px;margin-bottom:16px">${av(n.by, 'md', false)}<div class="grow">${notifText(n)}<div class="faint" style="font-size:12px;margin-top:2px">${ago(n.at)}</div></div></div>${nextStep(n)}</div>`;
  const p = proj(t.project);
  const cs = commentsOf(t.id);
  return `<div class="row" style="height:46px;padding:0 16px;border-bottom:1px solid var(--border);gap:8px;flex-shrink:0">
      <button class="ibtn ibtn-sm" data-a="set" data-k="inboxSel" data-v="" aria-label="Back">${ic('arrow-left', 15)}</button>
      <span class="pdot" style="--c:${pColor(p)}"></span><span class="muted" style="font-size:12.5px">${esc(p.name)}</span><span class="faint mono">${t.key}</span><span class="sp"></span>
      <button class="btn btn-sm btn-secondary" data-a="openTask" data-id="${t.id}">${ic('panel-right-open', 14)}Open task</button></div>
    <div style="padding:24px 28px;max-width:720px;width:100%">
      <h2 style="font-size:var(--fs-xl);margin:0 0 10px;font-weight:600;letter-spacing:-.015em">${esc(t.title)}</h2>
      <div class="row" style="flex-wrap:wrap;gap:4px;margin-bottom:18px">${cellStatus(t)}${cellAssignee(t)}${cellPrio(t)}${cellDue(t)}</div>
      <div class="eyebrow" style="margin-bottom:4px">Conversation</div>
      ${cs.map(commentHtml).join('') || '<p class="faint" style="font-size:13px;margin:10px 0">No comments yet.</p>'}
      ${commentBox(t, { field: 'inbox-reply', label: 'Reply', hint: 'Reply… type @ to mention' })}
    </div>`;
}
