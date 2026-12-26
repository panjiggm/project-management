import { expect, it, vi } from 'vitest';

vi.mock('../../src/shell/render.js', () => ({ render: () => {} }));
const { busy } = await import('../../src/shell/idle.js');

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
