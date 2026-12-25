/* ---------- what already works with real data ----------
   Everything else stays out of the menus, and its address shows "Page not found".
   Add a name here once the server stores what the page shows. */

/* Tools for trying out the interface. No menu or address opens them in a deployed copy. */
export const PROTOTYPE = import.meta.env.DEV;

const ROUTES = new Set(['home', 'settings', ...(PROTOTYPE ? ['system', 'states'] : [])]);
const SETTINGS = new Set(['profile', 'appearance', 'language', 'datetime', 'preferences', 'shortcuts', 'password', 'sessions']);

export const routeReady = route => ROUTES.has(route);
export const settingReady = sec => SETTINGS.has(sec);
