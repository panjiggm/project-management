/* =====================================================================
   ENTRY: styles, then every module in dependency order (several register
   global listeners or add handlers to the action table when they load), then boot.
   ===================================================================== */
import './styles/index.css';
import './core/utils.js';
import './core/icons.js';
import './core/constants.js';
import './core/store.js';
import './ui/helpers.js';
import './core/theme.js';
import './ui/toast.js';
import './ui/select.js';
import './shell/render.js';
import './shell/layout.js';
import './shell/skeletons.js';
import './shell/view-engine.js';
import './components/task-list.js';
import './pages/home.js';
import './pages/overview.js';
import './pages/my-tasks.js';
import './pages/tasks.js';
import './pages/inbox.js';
import './pages/notifications.js';
import './pages/favorites.js';
import './pages/projects.js';
import './pages/members.js';
import './pages/activity.js';
import './pages/search.js';
import './pages/errors.js';
import './pages/project.js';
import './views/project-overview.js';
import './views/board.js';
import './views/table.js';
import './views/calendar.js';
import './views/timeline.js';
import './views/files.js';
import './overlays/drawer.js';
import './overlays/modals.js';
import './overlays/popovers.js';
import './overlays/context-menu.js';
import './overlays/palette.js';
import './pages/settings.js';
import './pages/auth.js';
import './pages/invite.js';
import './pages/connect.js';
import './pages/design-system.js';
import './actions/actions.js';
import './actions/events.js';
import './actions/keyboard.js';
import './actions/drag-drop.js';
import './actions/milestones.js';
import './shell/boot.js';
import './features/teams.js';
import './features/subtasks.js';
import './features/archive.js';
import './actions/auth.js';
import './actions/account.js';
import './actions/two-factor.js';
import './actions/onboarding.js';
import './actions/invite.js';
import './actions/connect.js';
import './actions/teams.js';
import './actions/subtasks.js';
import './actions/archive.js';
import './actions/people.js';
import './actions/sharing.js';
import './actions/comments.js';
import './actions/files.js';
import './actions/rights.js';
import { S, D } from './core/store.js';
import { A } from './actions/actions.js';
import { render, go } from './shell/render.js';
import { tellFailed } from './actions/files.js';
import { openAddress, start } from './shell/boot.js';
import { renderWhenIdle, watchIdle } from './shell/idle.js';
import { showOnline } from './shell/presence.js';
import { onElsewhere, onReplaced } from './shell/tidy.js';
import { watchLive } from './sync/live.js';
import { flushPrefs, onPrefsFailed } from './sync/prefs.js';
import { onSaving, retryNow, unsaved } from './sync/save.js';
import { dropArrived, onUploading, uploads } from './sync/uploads.js';
import { showProgress } from './views/files.js';
import { toast } from './ui/toast.js';

(function init() {
  document.documentElement.lang = 'en';
  if (!document.getElementById('sr-live')) {
    const l = document.createElement('div');
    l.id = 'sr-live';
    l.className = 'sr';
    l.setAttribute('aria-live', 'polite');
    document.body.appendChild(l);
  }
  onPrefsFailed(() => toast("Your preference couldn't be saved. We'll try again with your next change.", { kind: 'err' }));
  const show = () => {
    dropArrived();
    renderWhenIdle();
    tellFailed();
  };
  onUploading({ change: show, progress: showProgress, expired: start });
  onSaving({ show, complain: message => toast(message, { kind: 'err' }), expired: start, changed: onElsewhere, replaced: onReplaced });
  watchIdle();
  watchLive({ online: showOnline });
  addEventListener('online', () => {
    retryNow();
    uploads.online();
  });
  addEventListener('beforeunload', e => (unsaved() || uploads.busy) && e.preventDefault());
  addEventListener('pagehide', flushPrefs);
  addEventListener('popstate', openAddress);
  start();
})();

// Dev-only handle for debugging and screenshot tooling; stripped from production builds.
if (import.meta.env.DEV) window.__app = { S, D, A, go, render };
