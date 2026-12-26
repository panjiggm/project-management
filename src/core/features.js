/* ---------- what already works with real data ----------
   Everything else stays out of the menus, and its address shows "Page not found".
   Add a name here once the server stores what the page shows. */

/* Tools for trying out the interface. No menu or address opens them in a deployed copy. */
export const PROTOTYPE = import.meta.env.DEV;

const ROUTES = new Set([
  ...['home', 'mytasks', 'favorites', 'search', 'overview', 'projects', 'project', 'task', 'tasks', 'calendar', 'timeline', 'activity', 'archive'],
  ...['members', 'member', 'teams', 'team', 'inbox', 'notifications'],
  ...['settings', ...(PROTOTYPE ? ['system', 'states'] : [])],
]);
const SETTINGS = new Set([
  'profile',
  'appearance',
  'language',
  'datetime',
  'preferences',
  'shortcuts',
  'password',
  'sessions',
  'projects',
  'workspace',
  'members',
  'permissions',
  'teams',
  'notifications',
]);
/* Parts of pages that are ready themselves: comments, files, share, invite, teams, members. */
const PARTS = new Set(['invite', 'members', 'share', 'teams', 'comments']);

/* Pages about people. A guest only knows the people in their own projects. */
export const notForGuests = ['members', 'teams', 'team', 'permissions', 'workspace'];

export const routeReady = route => ROUTES.has(route);
export const settingReady = sec => SETTINGS.has(sec);
export const partReady = part => PARTS.has(part);
