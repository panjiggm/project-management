/* =====================================================================
   ACTIONS: what each of them needs
   ===================================================================== */
/* The page only offers what someone may do. This is for what still gets here: a shortcut, or a button from before
   their permission changed. The server has the last word. */
import { S, canComment, canCreateProject, canEditTask, isAdmin, may, me, proj, task } from '../core/store.js';
import { render } from '../shell/render.js';
import { refuse } from '../ui/toast.js';
import { A, BLUR, DBL, IN, KEY } from './actions.js';

/* allowed: gets the element, and answers true, or why not. */
function guard(table, names, allowed) {
  for (const name of names) {
    const run = table[name];
    table[name] = (el, e) => {
      const answer = allowed(el);
      return answer === true ? run(el, e) : refuse(answer || undefined);
    };
  }
}
/* Something that is gone passes: the action itself knows what to do then. */
const onTask = id => !task(id) || canEditTask(task(id));
const onProject = (id, needed) => !proj(id) || may(proj(id), needed);
const mine = el => onTask(el.dataset.id);

guard(A, ['toggleDone', 'editTask', 'dupTask', 'archiveTask', 'delTask', 'restoreTask', 'purgeTask', 'toggleSub', 'rmSub', 'promoteSub'], mine);
guard(KEY, ['addSub'], mine);
guard(BLUR, ['commitDrawerTitle', 'commitSubTitle'], mine);
guard(DBL, ['editCell'], mine);
guard(DBL, ['editTitle'], el => onTask(el.closest('[data-task-row]')?.dataset.taskRow));

guard(A, ['popPick', 'popToggleLabel', 'popToggleDep'], () => {
  const { type, id } = S.ui.pop;
  return type === 'pstatus' ? onProject(id, 'full') : onTask(id);
});
guard(A, ['submitTask'], () => {
  const { edit } = S.ui.modals.at(-1);
  return edit ? onTask(edit) : onProject(S.ui.form.project, 'edit');
});

guard(IN, ['uploadFiles'], el => onProject(el.dataset.project, 'edit'));
guard(A, ['renameFile', 'detachFile', 'dupFile', 'delFile'], el => onProject(S.data.files.find(f => f.id === el.dataset.id)?.project, 'edit'));

guard(A, ['milestone'], el => onProject(el.dataset.project, 'edit'));
guard(A, ['saveMilestone', 'delMilestone'], () => onProject(S.ui.modals.at(-1).project, 'edit'));
guard(A, ['saveView'], el => onProject(el.dataset.id, 'edit'));
guard(A, ['saveViewSubmit'], () => onProject(S.ui.modals.at(-1).pid, 'edit'));
guard(A, ['renameView', 'delView'], el => onProject(S.data.savedViews.find(v => v.id === el.dataset.id)?.project, 'edit'));

guard(A, ['editProject', 'archiveProject', 'delProject', 'restoreProject'], el => onProject(el.dataset.id, 'full'));
guard(A, ['submitProject'], () => onProject(S.ui.modals.at(-1).edit, 'full'));
guard(
  A,
  ['newProject', 'dupProject'],
  () => canCreateProject() || (me().role === 'Guest' ? "Guests can't create projects." : 'Only admins can create projects here.'),
);

guard(A, ['shareAdd', 'shareInvite'], () => onProject(S.ui.modals.at(-1).id, 'full'));
guard(IN, ['sharePerm', 'shareAccess'], el => onProject(el.dataset.id, 'full') || (render(), false));

const NO_COMMENT = 'You can view this project, but not comment on it.';
const toComment = id => !task(id) || canComment(task(id)) || NO_COMMENT;
const commentOf = el => S.data.comments.find(c => c.id === el.dataset.id);
guard(A, ['postComment'], el => toComment(el.dataset.id));
guard(A, ['react'], el => toComment(commentOf(el)?.task));
guard(A, ['delComment'], el => {
  const c = commentOf(el);
  return !c || c.by === S.data.me || onProject(task(c.task)?.project, 'full') || 'Only the author can delete this comment.';
});

const ADMINS = 'Only admins can do that.';
guard(
  A,
  [
    'invite',
    'submitInvite',
    'resendInvite',
    'copyInviteLink',
    'setRole',
    'removeMember',
    'wsColor',
    'saveWorkspace',
    'newTeam',
    'editTeam',
    'submitTeam',
    'delTeam',
  ],
  () => isAdmin() || ADMINS,
);
// The switch has already moved, so it has to be drawn again.
guard(IN, ['wsToggle'], () => isAdmin() || (render(), ADMINS));
