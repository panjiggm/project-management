import { expect, it } from 'vitest';
import { slugProblem, toSlug } from '../../shared/slug.js';

it.each([
  ['Kopi Studio', 'kopi-studio'],
  ['  Kopi & Teh!  ', 'kopi-teh'],
  ['Café Été', 'cafe-ete'],
  ['株式会社', ''],
  [`${'a'.repeat(39)} b`, 'a'.repeat(39)],
])('toSlug(%s)', (name, slug) => expect(toSlug(name)).toBe(slug));

it.each(['', 'ab', 'api', 'login', 'invite', 'connect', 'settings', '-abc', 'abc-', 'A B', 'Kopi', 'kopi_1', 'kopi/x', 'x'.repeat(41), undefined])(
  'rejects %s',
  s => expect(slugProblem(s)).toBeTruthy(),
);
it.each(['abc', 'kopi-studio', 'tim-2', 'x'.repeat(40)])('accepts %s', s => expect(slugProblem(s)).toBeNull());
