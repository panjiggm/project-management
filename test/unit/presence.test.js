import { beforeEach, expect, it, vi } from 'vitest';
import { reset } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '' }));
const { S, isOnline, mem } = await import('../../src/core/store.js');
const { av, avStack } = await import('../../src/ui/helpers.js');
const { showOnline } = await import('../../src/shell/presence.js');

beforeEach(() => {
  reset(S);
  showOnline([]);
});

it('marks people who are online', () => {
  showOnline(['m2']);
  expect([isOnline('m1'), isOnline('m2')]).toEqual([false, true]);
  expect(av('m1', 'presence')).toMatch(/class="av presence off".*aria-label="Budi"/);
  expect(av('m2', 'presence')).toMatch(/class="av presence".*aria-label="Sari, online"/);
  expect(av('m2')).not.toContain('presence');
  expect(avStack(['m1', 'm2']).match(/data-presence="m\d"/g)).toHaveLength(2);
});

it('switches what is on the page already', () => {
  const dot = { dataset: { presence: 'm2' }, classList: { toggle: vi.fn() }, setAttribute: vi.fn() };
  document.querySelectorAll = () => [dot];
  showOnline(['m2']);
  expect(dot.classList.toggle).toHaveBeenLastCalledWith('off', false);
  expect(dot.setAttribute).toHaveBeenLastCalledWith('aria-label', 'Sari, online');
  showOnline(['m1']);
  expect(dot.classList.toggle).toHaveBeenLastCalledWith('off', true);
  expect(dot.setAttribute).toHaveBeenLastCalledWith('aria-label', 'Sari');
  document.querySelectorAll = () => [];
});

it('shows a photo over the initials, which stay for when it does not load', () => {
  mem('m1').photo = 'https://lh3.googleusercontent.com/a/x"onerror="y';
  expect(av('m1')).toContain('<img src="https://lh3.googleusercontent.com/a/x&quot;onerror=&quot;y" alt=""');
  expect(av('m1')).toContain('referrerpolicy="no-referrer"');
  expect(av('m1')).toMatch(/aria-label="Budi">B<img /);
  expect(av('m2')).not.toContain('<img');
});
