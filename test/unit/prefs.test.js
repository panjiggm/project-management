import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { flushPrefs, onPrefsFailed, syncPrefs, trackPrefs } from '../../src/sync/prefs.js';

let fetch;
beforeEach(() => {
  vi.useFakeTimers();
  fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ prefs: {} }));
});
afterEach(() => {
  trackPrefs(null);
  onPrefsFailed(() => {});
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const sent = () => fetch.mock.calls.map(([, o]) => JSON.parse(o.body));
const start = { theme: 'system', accent: 'indigo', name: 'Budi' };

it('sends only what changed, once, half a second after the last change', async () => {
  trackPrefs(start);
  syncPrefs({ ...start, theme: 'dark' });
  await vi.advanceTimersByTimeAsync(400);
  syncPrefs({ ...start, theme: 'dark', accent: 'teal' });
  await vi.advanceTimersByTimeAsync(499);
  expect(sent()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(sent()).toEqual([{ theme: 'dark', accent: 'teal' }]);
  expect(fetch.mock.calls[0][0]).toBe('/api/me/prefs');
});

it('never sends other values, such as the name', async () => {
  trackPrefs(start);
  syncPrefs({ ...start, name: 'Lain', title: 'CEO', permCreate: false });
  await vi.advanceTimersByTimeAsync(1000);
  expect(sent()).toEqual([]);
});

it('sends nothing for someone who is signed out', async () => {
  syncPrefs({ theme: 'dark' });
  await vi.advanceTimersByTimeAsync(1000);
  expect(sent()).toEqual([]);
});

it('does not send a change that belonged to the previous person', async () => {
  trackPrefs(start);
  syncPrefs({ ...start, theme: 'dark' });
  trackPrefs({ ...start, name: 'Sari' });
  await vi.advanceTimersByTimeAsync(1000);
  await flushPrefs();
  expect(sent()).toEqual([]);
});

it('sends a change made while another is on its way', async () => {
  let answer;
  fetch.mockImplementationOnce(() => new Promise(resolve => (answer = () => resolve(Response.json({})))));
  const prefs = { ...start, theme: 'dark' };
  trackPrefs(start);
  syncPrefs(prefs);
  await vi.advanceTimersByTimeAsync(500);
  prefs.theme = 'light';
  syncPrefs(prefs);
  await vi.advanceTimersByTimeAsync(500);
  answer();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent()).toEqual([{ theme: 'dark' }, { theme: 'light' }]);
});

it('reports a failure and includes the change next time', async () => {
  const failed = vi.fn();
  onPrefsFailed(failed);
  fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  trackPrefs(start);
  syncPrefs({ ...start, theme: 'dark' });
  await vi.advanceTimersByTimeAsync(500);
  expect(failed).toHaveBeenCalledOnce();
  syncPrefs({ ...start, theme: 'dark', accent: 'teal' });
  await vi.advanceTimersByTimeAsync(500);
  expect(sent().at(-1)).toEqual({ theme: 'dark', accent: 'teal' });
});
