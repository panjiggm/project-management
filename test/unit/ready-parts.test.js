import { beforeEach, expect, it, vi } from 'vitest';
import { el, reset } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '', I: {}, wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', () => ({
  go: () => {},
  render: () => {},
  fxSet: () => {},
  fxc: () => '',
  focusKey: () => null,
  tryFocus: () => {},
  autosize: () => {},
  reduceMotion: () => true,
  showPage: () => {},
  ROUTE_ICONS: {},
}));
const { S, allTasks } = await import('../../src/core/store.js');
const { boardHtml } = await import('../../src/views/board.js');
const { A } = await import('../../src/actions/actions.js');

beforeEach(() => reset(S));

it('hides completed cards on a board when the setting is off, but still counts them', () => {
  const done = allTasks().filter(t => t.status === 'done');
  const cards = () => boardHtml(allTasks(), 'p:p1').split('data-drag-card=').length - 1;
  S.prefs.showDoneBoard = true;
  const all = cards();
  expect(done.length).toBeGreaterThan(0);
  S.prefs.showDoneBoard = false;
  expect(cards()).toBe(all - done.length);
  expect(boardHtml(allTasks(), 'p:p1')).toContain(`<span>Done</span><span class="cnt">${done.length}</span>`);
  S.prefs.showDoneBoard = true;
});

it('does not mention comments when a task is deleted', () => {
  A.delTask(el({ id: 't1' }));
  expect(S.ui.modals.at(-1).body).not.toContain('comment');
});
