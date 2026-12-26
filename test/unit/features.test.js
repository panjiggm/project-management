import { expect, it } from 'vitest';
import { partReady, routeReady, settingReady } from '../../src/core/features.js';

const PAGES = [
  'home',
  'settings',
  'mytasks',
  'favorites',
  'search',
  'overview',
  'projects',
  'project',
  'task',
  'tasks',
  'calendar',
  'timeline',
  'activity',
  'archive',
];
it.each(PAGES)('the page %s is ready', r => expect(routeReady(r)).toBe(true));
it.each(['inbox', 'notifications', 'members', 'member', 'teams', 'team', 'constructor', undefined])('the page %s is not ready', r =>
  expect(routeReady(r)).toBe(false),
);
it.each(['profile', 'appearance', 'language', 'datetime', 'preferences', 'shortcuts', 'password', 'sessions', 'projects'])(
  'the settings section %s is ready',
  s => expect(settingReady(s)).toBe(true),
);
it.each(['plan', 'payment', 'invoices', '2fa', 'members', 'workspace', 'nope'])('the settings section %s is not ready', s =>
  expect(settingReady(s)).toBe(false),
);
it.each(['comments', 'files', 'share', 'invite', 'teams', 'members'])('%s are not ready', p => expect(partReady(p)).toBe(false));
