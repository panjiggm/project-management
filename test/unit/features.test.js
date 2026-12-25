import { expect, it } from 'vitest';
import { routeReady, settingReady } from '../../src/core/features.js';

it.each(['home', 'settings'])('the page %s is ready', r => expect(routeReady(r)).toBe(true));
it.each(['projects', 'tasks', 'inbox', 'files', 'members', 'mytasks', 'search', 'constructor', undefined])('the page %s is not ready', r =>
  expect(routeReady(r)).toBe(false),
);
it.each(['profile', 'appearance', 'language', 'datetime', 'preferences', 'shortcuts', 'password', 'sessions'])('the settings section %s is ready', s =>
  expect(settingReady(s)).toBe(true),
);
it.each(['plan', 'payment', 'invoices', '2fa', 'members', 'workspace', 'nope'])('the settings section %s is not ready', s =>
  expect(settingReady(s)).toBe(false),
);
