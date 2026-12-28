import { expect, it } from 'vitest';
import { routeReady, settingReady } from '../../src/core/features.js';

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
  '2fa',
  'apps',
  'projects',
  'workspace',
  'members',
  'permissions',
  'teams',
  'notifications',
])('the settings section %s is ready', s => expect(settingReady(s)).toBe(true));
it.each(['plan', 'payment', 'invoices', 'nope'])('the settings section %s is not ready', s => expect(settingReady(s)).toBe(false));
