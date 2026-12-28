/* ---------- which address belongs to which page ---------- */
export const ROUTE_NAMES = {
  home: 'Home',
  inbox: 'Inbox',
  mytasks: 'My Tasks',
  favorites: 'Favorites',
  notifications: 'Notifications',
  search: 'Search',
  overview: 'Overview',
  projects: 'Projects',
  tasks: 'Tasks',
  calendar: 'Calendar',
  timeline: 'Timeline',
  members: 'Members',
  member: 'Member',
  teams: 'Teams',
  team: 'Team',
  activity: 'Activity',
  settings: 'Settings',
  system: 'Design system',
  states: 'System states',
  archive: 'Archive',
};
const AUTH = ['login', 'signup', 'forgot', 'reset', 'verify', 'onboarding', 'connect'];
/* What may follow the page name. Pages about one thing need the first part. */
const PARTS = { settings: ['sec'], project: ['key', 'tab'], task: ['key'], member: ['id'], team: ['id'] };
const NEEDS_ONE = ['project', 'task', 'member', 'team'];

/* /<slug>/<page>/<parts>, or /<auth screen>, or /invite/<token>. An address in a workspace that names no page has the route "notfound". */
export function parsePath(pathname) {
  const segments = pathname.split('/').filter(Boolean);
  const [slug, route = 'home', ...rest] = segments;
  if (!slug) return { params: {} };
  if (AUTH.includes(slug) && segments.length === 1) return { auth: slug, params: {} };
  if (slug === 'invite' && segments.length === 2) return { auth: 'invite', params: { token: route } };
  const missing = { slug, route: 'notfound', params: {} };
  const parts = PARTS[route] ?? [];
  if (!(Object.hasOwn(ROUTE_NAMES, route) || Object.hasOwn(PARTS, route)) || rest.length > parts.length) return missing;
  if (NEEDS_ONE.includes(route) && !rest.length) return missing;
  try {
    return { slug, route, params: Object.fromEntries(rest.map((v, i) => [parts[i], decodeURIComponent(v)])) };
  } catch {
    return missing; // broken % code
  }
}

export function pathFor(slug, route, params = {}) {
  const parts = [];
  for (const name of PARTS[route] ?? []) {
    if (!params[name]) break;
    parts.push(encodeURIComponent(params[name]).replaceAll('%3A', ':'));
  }
  return '/' + [slug, ...(route === 'home' ? [] : [route, ...parts])].join('/');
}

/* Where to continue after signing in. Only a path in this app counts, so a link can't send people to another site. */
export function safeNext(value) {
  if (!value?.startsWith('/')) return null;
  try {
    const base = 'https://app.invalid';
    const url = new URL(value, base);
    const path = url.pathname + url.search + url.hash;
    return url.origin === base && !path.startsWith('//') ? path : null;
  } catch {
    return null;
  }
}
