import { expect, it } from 'vitest';
import { atLeast, effectivePerm } from '../../worker/access.js';

const LEAD = 'the-lead';
it.each([
  // role, member id, project access, own permission, result
  ['member', LEAD, 'workspace', 'view', 'full'],
  ['member', LEAD, 'private', null, 'full'],
  ['owner', 'x', 'workspace', 'view', 'full'],
  ['admin', 'x', 'workspace', null, 'full'],
  ['owner', 'x', 'private', null, null],
  ['admin', 'x', 'private', 'view', 'view'],
  ['member', 'x', 'workspace', 'view', 'view'],
  ['member', 'x', 'workspace', 'edit', 'edit'],
  ['member', 'x', 'private', 'full', 'full'],
  ['guest', 'x', 'workspace', 'full', 'comment'],
  ['guest', 'x', 'private', 'view', 'view'],
  ['member', 'x', 'workspace', null, 'comment'],
  ['member', 'x', 'private', null, null],
  ['guest', 'x', 'workspace', null, null],
])('%s %s in a %s project with "%s" gets %s', (role, memberId, access, perm, result) =>
  expect(effectivePerm({ role, memberId }, { leadId: LEAD, access }, perm)).toBe(result),
);

it('compares permissions', () => {
  expect(atLeast('edit', 'comment')).toBe(true);
  expect(atLeast('edit', 'edit')).toBe(true);
  expect(atLeast('view', 'edit')).toBe(false);
  expect(atLeast(null, 'view')).toBe(false);
});
