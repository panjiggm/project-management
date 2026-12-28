import { beforeEach, expect, it } from 'vitest';
import { S, allTasks, canCreateProject, canInviteTo, canSee, isAdmin, lockedProjects, may, mem, proj, visibleProjects } from '../../src/core/store.js';
import { contentsOf } from '../../src/sync/data.js';

import { PCOLORS } from '../../shared/vocab.js';
const person = (id, more) => ({ id, name: id, email: `${id}@mail.com`, role: 'member', title: null, color: null, tz: null, status: 'active', ...more });
const locked = { id: 'p2', key: 'SE', name: 'Secret', icon: 'globe', color: 'blue', lead: 'm2', locked: true };
/* What the server sends to m1. */
const open = ({ role = 'member', people = [], ...more } = {}) => {
  S.data = contentsOf({
    workspace: { id: 'w1', name: 'Kopi', slug: 'kopi', color: '#5A67D8', memberId: 'm1', role, permCreate: true, permGuests: true, ...more },
    members: [person('m1', { role }), person('m2', { role: 'owner' }), ...people],
    teams: [{ id: 'e1', name: 'Design', icon: 'palette', color: 'rose', desc: 'Looks' }],
    projects: [{ id: 'p1', key: 'WR', name: 'Website', perm: 'edit' }, locked],
    tasks: [{ id: 't1', project: 'p1' }],
    comments: [{ id: 'c1', task: 't1' }],
    notifications: [{ id: 'n1', task: 't1' }],
    projOrder: ['p1'],
  });
};
beforeEach(() => open());

it('finds the name of someone who left', () => {
  open({ people: [{ id: 'm3', name: 'Ani', color: '#23918A', status: 'removed' }] });
  expect(mem('m3')).toMatchObject({ name: 'Ani', c: '#23918A', email: '', title: '' });
});
it("doesn't offer someone who left", () => {
  open({ people: [{ id: 'm3', name: 'Ani', color: null, status: 'removed' }, person('m4', { status: 'invited' })] });
  expect(S.data.members.map(m => m.id)).toEqual(['m1', 'm2', 'm4']);
});
it('takes teams, comments and notifications from the server', () => {
  expect(S.data.teams).toEqual([{ id: 'e1', name: 'Design', icon: 'palette', color: 'rose', c: PCOLORS.rose, desc: 'Looks' }]);
  expect([S.data.comments[0].id, S.data.notifs[0].id]).toEqual(['c1', 'n1']);
});

it("a locked project can't be opened", () => {
  expect([canSee(proj('p1')), canSee(proj('p2')), canSee(undefined)]).toEqual([true, false, false]);
  expect([visibleProjects(), lockedProjects()].map(list => list.map(p => p.id))).toEqual([['p1'], ['p2']]);
  expect(may(proj('p2'), 'view')).toBe(false);
  expect(allTasks()).toHaveLength(1);
});

it('knows what someone may do in a project', () => {
  expect(['view', 'comment', 'edit', 'full'].map(level => may(proj('p1'), level))).toEqual([true, true, true, false]);
  expect(may(undefined, 'view')).toBe(false);
});
/* role, may members create projects, may members invite guests → is an admin, creates projects, invites to a project with "full" */
it.each([
  ['owner', false, false, [true, true, true]],
  ['admin', false, false, [true, true, true]],
  ['member', true, true, [false, true, true]],
  ['member', false, false, [false, false, false]],
  ['guest', true, true, [false, false, false]],
])('knows what a %s may do (%s, %s)', (role, permCreate, permGuests, expected) => {
  open({ role, permCreate, permGuests });
  expect(canInviteTo(proj('p1'))).toBe(false);
  proj('p1').perm = 'full';
  expect([isAdmin(), canCreateProject(), canInviteTo(proj('p1'))]).toEqual(expected);
});
