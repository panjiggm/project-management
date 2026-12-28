import { expect, it } from 'vitest';
import { parsePath, pathFor, safeNext } from '../../src/shell/routes.js';

const roundTrip = path => {
  const a = parsePath(path);
  return a.auth ? `/${a.auth}` : pathFor(a.slug, a.route, a.params);
};
const notFound = { slug: 'kopi', route: 'notfound', params: {} };

it.each([
  ['/', { params: {} }],
  ['/login', { auth: 'login', params: {} }],
  ['/onboarding', { auth: 'onboarding', params: {} }],
  ['/connect', { auth: 'connect', params: {} }],
  ['/invite/aB_c-9', { auth: 'invite', params: { token: 'aB_c-9' } }],
  ['/kopi', { slug: 'kopi', route: 'home', params: {} }],
  ['/kopi/', { slug: 'kopi', route: 'home', params: {} }],
  ['/kopi/mytasks', { slug: 'kopi', route: 'mytasks', params: {} }],
  ['/kopi/settings', { slug: 'kopi', route: 'settings', params: {} }],
  ['/kopi/settings/password', { slug: 'kopi', route: 'settings', params: { sec: 'password' } }],
  ['/kopi/project/WEB', { slug: 'kopi', route: 'project', params: { key: 'WEB' } }],
  ['/kopi/project/WEB/board', { slug: 'kopi', route: 'project', params: { key: 'WEB', tab: 'board' } }],
  ['/kopi/task/WEB-103', { slug: 'kopi', route: 'task', params: { key: 'WEB-103' } }],
])('parses %s', (path, out) => expect(parsePath(path)).toEqual(out));

it.each(['/kopi/nowhere', '/kopi/constructor', '/kopi/__proto__', '/kopi/mytasks/extra', '/kopi/project', '/kopi/settings/a/b', '/kopi/team/%E0%A4%A'])(
  'finds no page at %s',
  path => expect(parsePath(path)).toEqual(notFound),
);

it.each(['/invite', '/invite/a/b'])('finds no invitation at %s', path => expect(parsePath(path).auth).toBeUndefined());
it.each(['/login', '/connect', '/kopi', '/kopi/mytasks', '/kopi/settings/password', '/kopi/project/WEB/board', '/kopi/project/WEB/v:v1', '/kopi/member/a%2Fb'])(
  'round-trips %s',
  path => expect(roundTrip(path)).toBe(path),
);

it.each([
  'https://evil.test',
  '//evil.test',
  '/\\evil.test',
  '/\t/evil.test',
  '/.//evil.test',
  '/x/..//evil.test',
  'javascript:alert(1)',
  'kopi',
  '//',
  '',
  null,
])('refuses next=%s', value => expect(safeNext(value)).toBeNull());
it('keeps a local next path', () => expect(safeNext('/kopi/task/WEB-103')).toBe('/kopi/task/WEB-103'));
