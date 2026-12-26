import { afterEach, expect, it, vi } from 'vitest';
import { fire, settle } from './page.js';

vi.mock('../../src/core/icons.js', () => ({ ic: () => '' }));
vi.mock('../../src/shell/render.js', () => ({ render: vi.fn() }));
const { render } = await import('../../src/shell/render.js');
const { busy, renderWhenIdle, watchIdle } = await import('../../src/shell/idle.js');
const { selectMenu } = await import('../../src/ui/select.js');
afterEach(() => (selectMenu.el = null));

const input = (value, defaultValue = value, type = 'text') => ({ tagName: 'INPUT', type, value, defaultValue });

it.each([
  ['a description that has the focus', { tagName: 'DIV', isContentEditable: true }],
  ['text that was typed', input('Hal', '')],
  ['a title that was changed', input('Home page', 'Home')],
  ['a date that is half typed', { ...input('', '', 'date'), validity: { badInput: true } }],
  ['a note that was changed', { tagName: 'TEXTAREA', type: 'textarea', value: 'a', defaultValue: '' }],
])('is busy with %s', (_, el) => expect(busy(el, false)).toBe(true));

it.each([
  ['nothing', null],
  ['an empty field', input('')],
  ['a field that was not changed', input('Home')],
  ['a checkbox', input('on', '', 'checkbox')],
  ['a button', { tagName: 'BUTTON', type: 'button', value: '', defaultValue: undefined }],
])('is not busy with %s', (_, el) => expect(busy(el, false)).toBe(false));

it('is busy while something is being dragged', () => expect(busy(null, true)).toBe(true));
it('is busy while a button is being pressed', () => expect(busy(null, false, true)).toBe(true));

it('waits while a dropdown is open, and draws once it closes', async () => {
  watchIdle();
  document.dispatchEvent = e => fire(e.type, e);
  selectMenu.el = { remove() {} };
  renderWhenIdle();
  expect(render).not.toHaveBeenCalled();
  selectMenu.close();
  await settle();
  expect(render).toHaveBeenCalledOnce();
});
