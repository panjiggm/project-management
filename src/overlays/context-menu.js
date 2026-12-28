/* ---------------- CONTEXT MENUS ---------------- */
import { previewType } from '../../shared/files.js';
import { ic } from '../core/icons.js';
import { ST } from '../core/constants.js';
import { D, canAddTo, canCreateProject, canEditTask, isAdmin, may, mem, proj, projectFromKey, task, visibleProjects } from '../core/store.js';
import { fileUrl } from '../ui/helpers.js';

export function ctxMenu(p) {
  const I = (act, icon, label, extra = '', r = '') =>
    `<button class="mi ${extra}" data-a="${act}" data-id="${p.id}" data-key="${p.key || ''}">${ic(icon, 15)}${label}${r ? `<span class="r">${r}</span>` : ''}</button>`;
  const sep = '<div class="msep"></div>';
  if (p.ctx === 'task') {
    const t = task(p.id);
    if (!t) return '';
    const favorite = I('toggleFavTask', 'star', t.fav ? 'Remove from favorites' : 'Add to favorites') + I('copyLink', 'link', 'Copy link');
    if (!canEditTask(t)) return I('openTask', 'panel-right-open', 'Open') + sep + favorite;
    return (
      I('openTask', 'panel-right-open', 'Open') +
      I('editTask', 'pencil', 'Edit', '', 'E') +
      I('toggleDone', t.status === 'done' ? 'rotate-ccw' : 'circle-check', t.status === 'done' ? 'Reopen' : 'Mark complete') +
      sep +
      I('ctxStatus', 'circle-dot', 'Status…') +
      I('ctxAssign', 'user', 'Assign to…') +
      I('ctxPrio', 'signal-high', 'Priority…') +
      I('ctxMove', 'folder-input', 'Move to project…') +
      sep +
      favorite +
      I('dupTask', 'copy', 'Duplicate') +
      I('archiveTask', 'archive', 'Archive') +
      sep +
      I('delTask', 'trash-2', 'Delete', 'danger', 'Del')
    );
  }
  if (p.ctx === 'project') {
    const pr = proj(p.id);
    if (!pr || pr.locked) return '';
    const full = may(pr, 'full');
    return (
      I('openProject', 'arrow-up-right', 'Open') +
      I('toggleFavProj', 'star', pr.fav ? 'Remove from favorites' : 'Add to favorites') +
      (full ? I('editProject', 'pencil', 'Rename & edit') : '') +
      I('share', full ? 'share-2' : 'users', full ? 'Share' : 'People in the project') +
      I('copyLink', 'link', 'Copy link') +
      (canCreateProject() ? I('dupProject', 'copy', 'Duplicate') : '') +
      sep +
      (visibleProjects().indexOf(pr) > 0 ? I('projUp', 'arrow-up', 'Move up in sidebar') : '') +
      (visibleProjects().indexOf(pr) < visibleProjects().length - 1 ? I('projDown', 'arrow-down', 'Move down in sidebar') : '') +
      (full
        ? sep +
          I('archiveProject', 'archive', pr.status === 'complete' ? 'Archive' : 'Archive project') +
          I('delProject', 'trash-2', 'Delete project', 'danger')
        : '')
    );
  }
  if (p.ctx === 'column') {
    const can = canAddTo(projectFromKey(p.key));
    return (
      `<div class="mh">${ST[p.id].name}</div>` +
      (can ? I('colAdd', 'plus', 'Add task') : '') +
      I('colCollapse', 'fold-horizontal', 'Collapse column') +
      (can
        ? (p.id !== 'done' ? I('colDoneAll', 'check-check', 'Mark all as done') : I('colArchive', 'archive', 'Archive completed')) +
          I('colSortPrio', 'arrow-down-wide-narrow', 'Sort by priority')
        : '')
    );
  }
  if (p.ctx === 'member') {
    const m = mem(p.id);
    if (!m) return '';
    const canRm = isAdmin() && m.role !== 'Owner' && m.id !== D().me;
    const invited = m.status === 'invited';
    return (
      I('viewProfile', 'user', 'View profile') +
      (canAddTo() ? I('assignToMember', 'plus', 'Assign a task') : '') +
      (m.email ? I('copyEmail', 'mail', 'Copy email') : '') +
      (canRm
        ? I('ctxRole', 'shield', 'Change role…') +
          (invited ? I('resendInvite', 'send', 'Resend invite') + I('copyInviteLink', 'link', 'Copy link') : '') +
          sep +
          I('removeMember', 'user-minus', invited ? 'Cancel invitation' : 'Remove from workspace', 'danger')
        : '')
    );
  }
  if (p.ctx === 'file') {
    const f = D().files.find(f => f.id === p.id);
    if (!f) return '';
    const read =
      (previewType(f.name) ? I('previewFile', 'eye', 'Open') : '') +
      `<a class="mi" href="${fileUrl(f, { download: true })}" download data-a="downloadFile" data-id="${f.id}">${ic('download', 15)}Download</a>` +
      I('copyLink', 'link', 'Copy link');
    if (!may(proj(f.project), 'edit')) return read;
    return read + sep + I('renameFile', 'pencil', 'Rename') + I('dupFile', 'copy', 'Duplicate') + sep + I('delFile', 'trash-2', 'Delete', 'danger');
  }
  if (p.ctx === 'savedview') {
    if (!may(proj(D().savedViews.find(v => v.id === p.vid)?.project), 'edit')) return '';
    return `<button class="mi" data-a="renameView" data-id="${p.vid}">${ic('pencil', 15)}Rename view</button><button class="mi danger" data-a="delView" data-id="${p.vid}">${ic('trash-2', 15)}Delete view</button>`;
  }
  return '';
}
