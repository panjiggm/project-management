/* =====================================================================
   OVERLAYS: drawer, modals, popovers, context menus, command palette
   ===================================================================== */
import { LIMITS } from '../../shared/limits.js';
import { MOD, TODAY, ago, diffD, esc, fmtDate, parse, relDate } from '../core/utils.js';
import { ic } from '../core/icons.js';
import { partReady } from '../core/features.js';
import { D, S, assignable, canComment, canEditTask, commentsOf, isOver, may, mem, pColor, proj, task } from '../core/store.js';
import { FT, av, filePrev, fileType, fmtComment, lbl, picker, privateTask, progBar, tick } from '../ui/helpers.js';
import { fxc } from '../shell/render.js';
import { tooLongText } from '../sync/text.js';
import { actText, cellAssignee, cellDate, cellDue, cellPrio, cellProject, cellStatus } from '../components/task-list.js';
import { modalHtml } from './modals.js';
import { popHtml } from './popovers.js';
import { paletteHtml } from './palette.js';
import { subtaskHtml } from '../features/subtasks.js';

export function renderLayer() {
  const u = S.ui;
  let h = '';
  if (u.drawer && task(u.drawer))
    h += (u.drawerFull ? `<div class="drawer-scrim full${u.fx.drawer ? ' enter' : ''}" data-a="closeDrawer"></div>` : '') + drawerHtml(task(u.drawer));
  u.modals.forEach((m, i) => {
    const en = u.fx.modal === i + 1;
    h += `<div class="scrim${en ? ' enter' : ''}" data-a="closeModal" style="z-index:${60 + i * 2}"></div><div class="modal-wrap" data-a="closeModalBg" style="z-index:${61 + i * 2}">${en ? modalHtml(m).replace('class="modal ', 'class="modal enter ') : modalHtml(m)}</div>`;
  });
  if (u.palette) h += `<div class="scrim" data-a="closePalette" style="z-index:89"></div>${paletteHtml()}`;
  if (u.pop) h += popHtml(u.pop);
  return h;
}

/* ---------------- TASK DRAWER ---------------- */
const blockerHtml = id =>
  task(id)
    ? `<span class="depchip mono" style="font-size:11px;padding:1px 5px;border-radius:4px;background:var(--surface-3)">${task(id).key}</span><span class="trunc" style="max-width:160px">${esc(task(id).title)}</span>`
    : privateTask();
export function drawerHtml(t) {
  const p = proj(t.project);
  const can = canEditTask(t);
  const u = S.ui;
  const cs = commentsOf(t.id);
  const sd = t.subtasks.filter(s => s.done).length;
  const acts = D().activity.filter(a => a.task === t.id);
  const tab = partReady('comments') ? u.drawerTab : 'activity';
  const prop = (icon, label, val) => `<dt>${ic(icon, 14)}${label}</dt><dd>${val}</dd>`;
  /* A property with a menu. "none" is what it says while it is empty, "add" the same for someone who can fill it in. */
  const field = (pop, icon, html, add, none, style = '') =>
    picker(can, { pop, id: t.id }, html || `${ic(icon, 13)}${can ? add : none}`, { cls: html ? '' : 'empty', style });
  const ups = (u.uploads || []).filter(x => x.task === t.id);
  const sub = u.subOpen && u.subOpen.tid === t.id ? t.subtasks.find(s => s.id === u.subOpen.sid) : null;
  return `<aside class="drawer ${u.drawerFull ? 'full' : ''} ${u.fx.drawer ? 'enter' : ''} ${u.fx.tabs ? 'fx-tabs' : ''}" role="dialog" aria-modal="${u.drawerFull}" aria-labelledby="d-h" tabindex="-1">
    <h2 class="sr" id="d-h">${sub ? 'Subtask: ' + esc(sub.title) : 'Task: ' + esc(t.title)}</h2>
    <div class="drawer-h">
      <button class="pillbtn" data-a="go" data-r="project" data-id="${p.id}" data-tab="board" style="font-size:12.5px"><span class="pdot" style="--c:${pColor(p)}"></span>${esc(p.name)}</button><span class="faint">/</span><span class="mono faint" style="font-size:11.5px;padding:0 6px">${t.key}</span>
      <span class="sp"></span>
      ${can ? `<button class="btn btn-sm ${t.status === 'done' ? 'btn-secondary' : 'btn-ghost'}" data-a="toggleDone" data-id="${t.id}" style="${t.status === 'done' ? 'color:var(--green)' : ''}">${ic(t.status === 'done' ? 'circle-check' : 'circle', 14)}<span class="hide-m">${t.status === 'done' ? 'Completed' : 'Mark complete'}</span></button>` : ''}
      <button class="ibtn ibtn-sm" data-a="toggleFavTask" data-id="${t.id}" data-tip="${t.fav ? 'Unfavorite' : 'Favorite'}" aria-pressed="${t.fav}" aria-label="Favorite" style="${t.fav ? 'color:var(--amber)' : ''}">${ic('star', 15)}</button>
      <button class="ibtn ibtn-sm" data-a="copyLink" data-id="${t.id}" data-tip="Copy link" aria-label="Copy link">${ic('link', 15)}</button>
      <button class="ibtn ibtn-sm hide-m" data-a="toggleDrawerFull" data-tip="${u.drawerFull ? 'Side panel' : 'Full page'}" aria-label="Toggle full page">${ic(u.drawerFull ? 'minimize-2' : 'maximize-2', 15)}</button>
      <button class="ibtn ibtn-sm" data-a="ctxBtn" data-ctx="task" data-id="${t.id}" aria-label="More">${ic('ellipsis', 15)}</button>
      <button class="ibtn ibtn-sm" data-a="closeDrawer" data-tip="Close  Esc" aria-label="Close">${ic('x', 16)}</button>
    </div>
    <div class="drawer-b" data-keep="drawer:${t.id}${sub ? ':' + sub.id : ''}">${
      sub
        ? subtaskHtml(t, sub)
        : `
      ${t.status === 'done' ? `<div class="alert ok" style="margin-bottom:12px">${ic('circle-check', 15)}<span>Completed ${t.completedAt ? ago(t.completedAt) : ''}.${can ? ` <button class="link" data-a="toggleDone" data-id="${t.id}">Reopen task</button>` : ''}</span></div>` : isOver(t) ? `<div class="alert danger" style="margin-bottom:12px">${ic('clock-alert', 15)}<span>Overdue by ${-diffD(parse(t.due), TODAY)} day${-diffD(parse(t.due), TODAY) > 1 ? 's' : ''}.${can ? ` <button class="link" data-a="pop" data-pop="date" data-field="due" data-id="${t.id}">Reschedule</button>` : ''}</span></div>` : ''}
      ${can ? `<textarea class="ttl-edit" id="d-title" maxlength="${LIMITS.title}" rows="1" data-autosize data-blur="commitDrawerTitle" data-key-enter="blur" data-id="${t.id}" aria-label="Task title">${esc(t.title)}</textarea>` : `<div class="ttl-edit ro">${esc(t.title)}</div>`}
      <dl class="kv" style="margin-top:12px;${u.drawerFull ? 'grid-template-columns:112px minmax(0,1fr) 112px minmax(0,1fr)' : ''}">
        ${prop('circle-dot', 'Status', cellStatus(t))}
        ${prop('signal-high', 'Priority', cellPrio(t))}
        ${prop('user', 'Assignee', cellAssignee(t))}
        ${prop('calendar', 'Due date', cellDue(t))}
        ${prop('calendar-arrow-up', 'Start date', cellDate(t, 'start', 'Start date', fmtDate))}
        ${prop('folder', 'Project', cellProject(t))}
        ${prop('tag', 'Labels', field('labels', 'tag', t.labels.map(lbl).join(''), 'Add labels', 'No labels', 'flex-wrap:wrap;height:auto;min-height:26px;padding:3px 7px'))}
        ${prop('repeat', 'Repeat', field('recur', 'repeat', t.recur && ic('repeat', 13) + t.recur, 'Does not repeat', 'Does not repeat'))}
        ${prop('timer', 'Estimate', field('estimate', 'timer', t.estimate && ic('timer', 13) + esc(t.estimate), 'Add estimate', 'No estimate'))}
        ${prop('git-branch', 'Blocked by', field('deps', 'git-branch', t.deps.map(blockerHtml).join(''), 'None', 'None', 'height:auto;min-height:26px;flex-wrap:wrap'))}
      </dl>

      <div class="dsec"><div class="dsec-h"><h3 id="d-desc-l">Description</h3>${
        !can
          ? ''
          : `<div class="rte-tb" role="toolbar" aria-label="Formatting" aria-controls="d-desc">
          ${[
            ['bold', 'bold', 'Bold'],
            ['italic', 'italic', 'Italic'],
            ['insertUnorderedList', 'list', 'Bulleted list'],
            ['insertOrderedList', 'list-ordered', 'Numbered list'],
            ['formatBlock:h4', 'heading', 'Heading'],
            ['createLink', 'link', 'Link'],
          ]
            .map(([c, i, n]) => `<button class="ibtn ibtn-xs" data-cmd="${c}" data-tip="${n}" aria-label="${n}">${ic(i, 13)}</button>`)
            .join('')}
        </div>`
      }</div>
        <div class="rte"><div class="rte-body" id="d-desc" ${can ? `contenteditable="true" data-rte="${t.id}" data-ph="Add a description…" role="textbox" aria-multiline="true"` : 'data-ph="No description."'} aria-labelledby="d-desc-l" aria-describedby="d-desc-long">${t.desc}</div></div>
        <p class="err" id="d-desc-long" data-id="${t.id}" role="alert" ${tooLongText(t.id) ? '' : 'hidden'}>Too long to save. Your latest changes are only on this screen until you shorten it.</p>
      </div>

      <div class="dsec"><div class="dsec-h"><h3>Subtasks</h3><span class="cnt num">${sd}/${t.subtasks.length}</span>${t.subtasks.length ? `<span style="width:90px;display:flex">${progBar(Math.round((sd / t.subtasks.length) * 100), sd === t.subtasks.length ? 'green' : '')}</span>` : ''}</div>
        ${t.subtasks.map(s => `<div class="subt ${s.done ? 'done' : ''}${fxc('added', s.id)}${fxc('done', s.id)}">${tick(can, s.done, 'toggleSub', { id: t.id, sid: s.id }, `${s.done ? 'Reopen' : 'Complete'} subtask ${esc(s.title)}`)}<button class="s" data-a="openSub" data-id="${t.id}" data-sid="${s.id}">${esc(s.title)}</button>${s.due ? `<span class="due ${!s.done && diffD(parse(s.due), TODAY) < 0 ? 'over' : ''}">${ic('calendar', 12)}${relDate(s.due)}</span>` : ''}${s.assignee ? av(s.assignee, 'sm') : ''}<button class="ibtn ibtn-xs x" data-a="openSub" data-id="${t.id}" data-sid="${s.id}" aria-label="Open subtask details" tabindex="-1">${ic('chevron-right', 14)}</button></div>`).join('')}
        ${can ? `<div class="subt" style="color:var(--text-3)">${ic('plus', 15)}<input class="inline-in" id="d-sub" maxlength="${LIMITS.title}" data-key-enter="addSub" data-id="${t.id}" placeholder="Add subtask" aria-label="Add subtask" style="font-size:13.5px"></div>` : t.subtasks.length ? '' : '<p class="faint" style="font-size:13px;margin:0">No subtasks.</p>'}
      </div>

      ${
        partReady('files')
          ? `<div class="dsec"><div class="dsec-h"><h3>Attachments</h3><span class="cnt">${t.attachments.length}</span><div class="acts"><label class="btn btn-sm btn-ghost" style="cursor:pointer">${ic('upload', 13)}Upload<input type="file" multiple hidden data-in="uploadFiles" data-task="${t.id}" data-project="${t.project}"></label></div></div>
        ${ups.map(x => `<div class="upl" style="margin-bottom:6px"><span class="ftype" style="--c:${FT[fileType(x.name)].c}">${ic(FT[fileType(x.name)].i, 14)}</span><div class="grow"><div class="row"><span class="trunc">${esc(x.name)}</span><span class="sp"></span><span class="faint num" id="upct-${x.id}" style="font-size:11px">${x.pct}%</span></div><div class="prog" style="margin-top:5px"><i id="upbar-${x.id}" style="width:${x.pct}%"></i></div></div></div>`).join('')}
        ${t.attachments.length ? `<div class="att">${t.attachments.map(f => `<div class="attc" data-a="filePreview" data-tid="${t.id}" data-aid="${f.id}" role="button" tabindex="0">${filePrev(f)}<div class="fi"><div class="trunc" style="font-weight:500">${esc(f.name)}</div><div class="faint">${FT[f.type]?.n || 'File'} · ${esc(f.size)}</div></div><button class="ibtn ibtn-xs x" data-a="rmAttach" data-id="${t.id}" data-aid="${f.id}" aria-label="Remove attachment">${ic('x', 12)}</button></div>`).join('')}</div>` : !ups.length ? `<label class="dropzone" style="padding:12px" data-dropzone-task="${t.id}">${ic('paperclip', 15)}<span>Drop files or click to attach</span><input type="file" multiple hidden data-in="uploadFiles" data-task="${t.id}" data-project="${t.project}"></label>` : ''}
      </div>`
          : ''
      }

      <div class="dsec">
        ${
          partReady('comments')
            ? `<div class="tabs" style="margin-bottom:6px">${[
                ['comments', `Comments`, cs.length],
                ['activity', 'Activity', acts.length],
              ]
                .map(
                  ([k, n, c]) =>
                    `<button class="tab ${tab === k ? 'on' : ''}" data-a="set" data-k="drawerTab" data-v="${k}">${n}<span class="cnt">${c}</span></button>`,
                )
                .join('')}</div>`
            : `<div class="dsec-h"><h3>Activity</h3><span class="cnt">${acts.length}</span></div>`
        }
        ${
          tab === 'comments'
            ? `
          ${cs.length ? cs.map(commentHtml).join('') : `<p class="faint" style="font-size:13px;margin:10px 0">No comments yet.</p>`}
          ${commentBox(t, { field: 'd-cmt', label: 'Comment', hint: 'Leave a comment… type @ to mention' })}`
            : `
          <div style="padding-top:4px">${acts.map(a => `<div class="act-line"><span class="ico">${av(a.by, 'sm', false)}</span><span class="grow"><b>${esc(mem(a.by)?.id === D().me ? 'You' : mem(a.by)?.name)}</b> ${esc(a.verb.replace(/ (of|on)$/, ''))}${a.extra ? ' ' + esc(actText(a)) : ''}</span><time class="faint" style="font-size:11.5px">${ago(a.at)}</time></div>`).join('')}
          <div class="act-line"><span class="ico">${ic('plus', 13)}</span><span class="grow">Task created</span><time class="faint" style="font-size:11.5px">${ago(t.created)}</time></div></div>`
        }
      </div>`
    }
    </div>
  </aside>`;
}
/* The menu above a box where someone is typing a name. */
function mentionMenu(t, field) {
  const m = S.ui.mention;
  if (m?.tid !== t.id || m.field !== field) return '';
  const q = m.q.toLowerCase();
  const people = assignable(proj(t.project))
    .filter(
      x =>
        x.id !== D().me &&
        x.name
          .toLowerCase()
          .split(' ')
          .some(word => word.startsWith(q)),
    )
    .slice(0, 5);
  if (!people.length) return '';
  return `<div class="pop" style="position:absolute;top:auto;bottom:calc(100% + 4px);left:0">${people
    .map(
      x =>
        `<button class="mi" data-a="pickMention" data-id="${t.id}" data-member="${x.id}">${av(x.id, 'sm', false)}${esc(x.name)}<span class="r">${esc(x.title || x.email)}</span></button>`,
    )
    .join('')}</div>`;
}
/* Where someone writes a comment. field: the id of the box. label: its name, which is also on the button. */
export function commentBox(t, { field, label, hint }) {
  const text = S.ui.drafts[t.id]?.text ?? '';
  if (!canComment(t)) {
    if (!text.trim()) return '<p class="faint" style="font-size:13px;margin:10px 0">You can read the comments here, but not write one.</p>';
    return `<div class="alert info" style="margin-top:10px">${ic('info', 14)}<div class="grow" style="min-width:0"><b>This wasn't posted, because you can't comment here anymore.</b>
      <div style="white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 8px">${esc(text)}</div>
      <div class="row" style="gap:8px"><button class="btn btn-secondary btn-sm" data-a="copyText" data-text="${esc(text)}">${ic('copy', 13)}Copy text</button><button class="btn btn-ghost btn-sm" data-a="dropDraft" data-id="${t.id}">Discard</button></div></div></div>`;
  }
  const attach = partReady('files')
    ? `<label class="ibtn ibtn-xs" data-tip="Attach file" style="cursor:pointer">${ic('paperclip', 14)}<input type="file" multiple hidden data-in="uploadFiles" data-task="${t.id}" data-project="${t.project}"></label>`
    : '';
  return `<div class="row" style="align-items:flex-start;gap:10px;margin-top:8px">${av(D().me, 'md', false)}<div class="grow" style="position:relative">
    <div class="cbox"><textarea id="${field}" data-in="draft" data-id="${t.id}" data-key-mod-enter="postComment" maxlength="${LIMITS.comment}" placeholder="${hint}" aria-label="${label}" rows="2" data-autosize>${esc(text)}</textarea>
    <div class="row"><button class="ibtn ibtn-xs" data-a="insertAt" data-id="${t.id}" data-field="${field}" data-tip="Mention someone" aria-label="Mention">${ic('at-sign', 14)}</button>${attach}<span class="sp"></span><span class="faint hide-m" style="font-size:11px">${MOD}+Enter</span><button class="btn btn-primary btn-sm" data-a="postComment" data-id="${t.id}">${label}</button></div></div>
    ${mentionMenu(t, field)}
  </div></div>`;
}
export function commentHtml(c) {
  const t = task(c.task);
  const can = canComment(t);
  const mine = c.by === D().me;
  const del =
    mine || may(proj(t.project), 'full')
      ? `<span class="sp"></span><button class="ibtn ibtn-xs" data-a="delComment" data-id="${c.id}" aria-label="Delete comment" data-tip="Delete">${ic('trash-2', 12)}</button>`
      : '';
  const reactions = Object.entries(c.re)
    .filter(([, who]) => who.length)
    .map(([e, who]) => {
      const looks = `class="react ${who.includes(D().me) ? 'mine' : ''}" aria-label="${e} ${who.length}" title="${esc(who.map(id => mem(id)?.name).join(', '))}"`;
      const inner = `${e}<span class="num">${who.length}</span>`;
      return can
        ? `<button ${looks} data-a="react" data-id="${c.id}" data-e="${e}">${inner}</button>`
        : `<span ${looks} role="img" style="cursor:default">${inner}</span>`;
    });
  if (can)
    reactions.push(
      `<button class="react" data-a="pop" data-pop="emoji" data-id="${c.id}" aria-label="Add reaction" style="color:var(--text-3)">${ic('smile-plus', 13)}</button>`,
    );
  return `<div class="cmt">${av(c.by, 'md', false)}<div class="body"><div class="who"><b>${esc(mem(c.by)?.name)}</b><time>${ago(c.at)}</time>${del}</div><div class="txt">${fmtComment(c)}</div>
    <div class="reacts">${reactions.join('')}</div></div></div>`;
}
