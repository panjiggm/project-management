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
  'members',
  'member',
  'teams',
  'team',
  'inbox',
  'notifications',
];
it.each(PAGES)('the page %s is ready', r => expect(routeReady(r)).toBe(true));
it.each(['constructor', undefined])('the page %s is not ready', r => expect(routeReady(r)).toBe(false));
it.each([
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
])('the settings section %s is ready', s => expect(settingReady(s)).toBe(true));
it.each(['plan', 'payment', 'invoices', '2fa', 'nope'])('the settings section %s is not ready', s => expect(settingReady(s)).toBe(false));
it.each(['invite', 'members', 'share', 'teams', 'comments'])('%s are ready', p => expect(partReady(p)).toBe(true));
it.each(['files'])('%s are not ready', p => expect(partReady(p)).toBe(false));
