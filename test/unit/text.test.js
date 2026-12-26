import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { textHash } from '../../shared/text-hash.js';
import { aSubtask, aTask, answers, el, fakeApi, fire, reset, said, sent, toasts } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '', I: {}, wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', () => ({
  go: () => {},
  render: () => {},
  fxSet: () => {},
  fxc: () => '',
  focusKey: () => null,
  tryFocus: () => {},
  autosize: () => {},
  showPage: () => {},
  ROUTE_ICONS: {},
}));
vi.mock('../../src/sync/api.js', async original => ({ ...(await original()), api: vi.fn((await import('./page.js')).fakeApi) }));
const { api } = await import('../../src/sync/api.js');
const { S, task } = await import('../../src/core/store.js');
const { flushAll, onSaving, takeOver, unsaved } = await import('../../src/sync/save.js');
const { dirtyText, editedElsewhere, flushText, forgetText, tooLongText, typed } = await import('../../src/sync/text.js');
const { toast, mutate } = await import('../../src/ui/toast.js');
const { A, IN } = await import('../../src/actions/actions.js');
await import('../../src/actions/subtasks.js');

const later = ms => vi.advanceTimersByTimeAsync(ms);
const desc = (value, base = '') => ({ type: 'task.update', payload: { id: 't1', patch: { desc: value }, base: textHash(base) } });
const editor = (id, innerHTML) => {
  const node = { dataset: { rte: id }, innerHTML, closest: selector => (selector.includes('data-rte') ? node : null) };
  return node;
};
const type = text => fire('input', { target: editor('t1', text) });
beforeEach(() => {
  vi.useFakeTimers();
  api.mockImplementation(fakeApi);
  takeOver(null);
  takeOver('u1');
  reset(S);
  onSaving({ show() {}, complain: message => toast(message), expired() {} });
  task('t1').subtasks = [aSubtask('s1')];
});
afterEach(async () => {
  await later(2000);
  vi.useRealTimers();
});

it('saves once, 1 second after the last key', async () => {
  type('H');
  await later(900);
  type('Hi');
  await later(900);
  expect(sent).toEqual([]);
  expect(task('t1').desc).toBe('Hi');
  await later(100);
  expect(sent).toEqual([desc('Hi')]);
  await later(5000);
  expect(sent).toHaveLength(1);
});

it('saves the note of a subtask too', async () => {
  IN.subNote(el({ id: 't1', sid: 's1', value: 'Ask Sari' }));
  expect(task('t1').subtasks[0].note).toBe('Ask Sari');
  await later(1000);
  expect(sent).toEqual([{ type: 'subtask.update', payload: { id: 's1', patch: { note: 'Ask Sari' } } }]);
});

it.each([
  ['on blur', () => fire('focusout', { target: editor('t1', 'Hi') })],
  ['on closing the drawer', () => A.closeDrawer()],
  ['on opening another task', () => A.openTask(el({ id: 't2' }))],
  ['on sign-out', () => flushAll()],
  ['before any other change', () => mutate(() => {}, { type: 'other', payload: {} })],
])('saves right away %s', async (_, act) => {
  type('Hi');
  act();
  await later(0);
  expect(sent[0]).toEqual(desc('Hi'));
});

it('keeps what is being typed when an answer for the same task arrives', async () => {
  answers.push([{ entity: 'task', id: 't1', op: 'put', data: aTask('t1', { title: 'New', desc: 'old', subtasks: [aSubtask('s1', { note: 'old' })] }) }]);
  mutate(() => {}, { type: 'other', payload: {} });
  type('Hi');
  typed('subtask', 's1', 'Note');
  await later(0);
  expect(task('t1')).toMatchObject({ title: 'New', desc: 'Hi', subtasks: [{ note: 'Note' }] });
  await later(1000);
  expect(sent.slice(1).map(c => c.payload.id)).toEqual(['t1', 's1']);
});

it('counts text that is still waiting as unsaved', async () => {
  type('Hi');
  expect([dirtyText('t1'), dirtyText('t2'), unsaved()]).toEqual([true, false, true]);
  flushText();
  expect([dirtyText('t1'), unsaved()]).toEqual([false, true]);
  await later(0);
  expect(unsaved()).toBe(false);
});

it('does not send a description over 100,000 characters and says so', async () => {
  const long = 'x'.repeat(100_001);
  type(long);
  type(long + 'y');
  fire('focusout', { target: editor('t1', long) });
  await later(3000);
  expect(toasts).toHaveLength(1);
  expect(said()).toBe('This description is too long to save. Shorten it to keep your changes.');
  expect([sent, unsaved(), task('t1').desc]).toEqual([[], true, long + 'y']);
  type('short');
  await later(1000);
  expect([sent, unsaved()]).toEqual([[desc('short')], false]);
});

it('knows which text is too long', () => {
  typed('task', 't1', 'x'.repeat(100_001));
  expect([tooLongText('t1'), tooLongText('t2')]).toEqual([true, false]);
  typed('task', 't1', 'short');
  expect(tooLongText('t1')).toBe(false);
});

it('forgets the text of someone who signed out', async () => {
  type('Secret');
  takeOver(null);
  await later(2000);
  expect([sent, unsaved()]).toEqual([[], false]);
});

it('saves to the workspace where it was typed', async () => {
  type('Hi');
  S.data = null;
  await later(1000);
  expect(api).toHaveBeenLastCalledWith('/api/w/kopi/commands', expect.anything());
});

/* What src/sync/save.js hands over: the changes, and the descriptions from before them. */
const elsewhere = (values, by = 'm2') =>
  editedElsewhere(new Map(S.data.tasks.map(t => [t.id, t.desc])), [
    { entity: 'activity', id: 'a1', op: 'put', by, data: {} },
    { entity: 'task', id: 't1', op: 'put', by, data: aTask('t1', values) },
  ]);

it('notices once that a description changed elsewhere while it is being typed', () => {
  type('Mine');
  expect(elsewhere({ desc: 'Theirs' })).toEqual({ id: 't1', by: 'm2' });
  expect(elsewhere({ desc: 'Theirs' })).toBe(null);
  expect(elsewhere({ desc: 'Theirs again' })).toEqual({ id: 't1', by: 'm2' });
});

it('notices it too when the text was saved but the editor is still in use', () => {
  document.activeElement = editor('t1', '');
  expect(elsewhere({ desc: 'Theirs' }, 'm1')).toEqual({ id: 't1', by: 'm1' });
  document.activeElement = null;
  expect(elsewhere({ desc: 'Theirs' })).toBe(null);
});

it('stays quiet when something else about the task changed', async () => {
  type('Mine');
  expect(elsewhere({ status: 'done', desc: '' })).toBe(null);
  // The server cleans the text, and that is not a change by someone else.
  await later(1000);
  answers.push([{ entity: 'task', id: 't1', op: 'put', data: aTask('t1', { desc: '<p>Mine</p>' }) }]);
  flushText();
  mutate(() => {}, { type: 'other', payload: {} });
  type('Mine too');
  await later(0);
  expect(elsewhere({ status: 'done', desc: '<p>Mine</p>' })).toBe(null);
});

it('forgets the text of one thing', async () => {
  type('Mine');
  typed('subtask', 's1', 'Note');
  forgetText('t1');
  await later(1000);
  expect(sent.map(c => c.type)).toEqual(['subtask.update']);
});

it('sends which text was edited', async () => {
  task('t1').desc = '<p>Old</p>';
  type('New');
  await later(1000);
  expect(sent).toEqual([desc('New', '<p>Old</p>')]);
});

it('passes on the text that was replaced', async () => {
  const replaced = vi.fn();
  onSaving({ replaced });
  const text = { id: 't1', by: 'm2', desc: 'Theirs' };
  api.mockResolvedValueOnce({ seq: 1, changes: [], reply: { replaced: text } });
  type('Mine');
  await later(1000);
  expect(replaced).toHaveBeenCalledExactlyOnceWith(text);
});
