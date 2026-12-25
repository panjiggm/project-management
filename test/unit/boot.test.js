import { beforeEach, expect, it, vi } from 'vitest';
import { S } from '../../src/core/store.js';

const loadSession = vi.hoisted(() => vi.fn());
vi.mock('../../src/sync/session.js', () => ({ loadSession }));
vi.mock('../../src/shell/render.js', () => ({ render: () => {} }));
vi.mock('../../src/shell/skeletons.js', () => ({ skeleton: () => '' }));
vi.mock('../../src/pages/errors.js', () => ({ stateFailed: () => '' }));
const { start } = await import('../../src/shell/boot.js');

beforeEach(() => {
  loadSession.mockReset();
  S.ui.auth = null;
});

it('tries the same workspace again after a failure', async () => {
  loadSession.mockResolvedValueOnce('error').mockResolvedValueOnce('ready');
  await start('teh');
  expect(S.ui.boot).toBe('error');
  await start();
  expect(loadSession.mock.calls).toEqual([['teh'], ['teh']]);
  expect(S.ui.boot).toBe('ready');
});

it.each([
  ['guest', null, 'login'],
  ['guest', 'signup', 'signup'],
  ['onboarding', 'login', 'onboarding'],
  ['ready', 'login', null],
])('after "%s" on screen %s it shows %s', async (result, before, after) => {
  loadSession.mockResolvedValue(result);
  S.ui.auth = before;
  await start();
  expect(S.ui.auth).toBe(after);
});
