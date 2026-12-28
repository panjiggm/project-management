import { beforeEach, describe, expect, it, vi } from 'vitest';
import { answers, clickToast, el, fakeApi, fields, reset, said, sent, settle, toasts } from './page.js';

vi.stubGlobal('window', globalThis);
const go = vi.fn();
vi.mock('../../src/sync/api.js', async load => ({ ...(await load()), api: vi.fn() }));
vi.mock('../../src/core/icons.js', () => ({ ic: name => `<svg data-icon="${name}"></svg>`, I: {}, LOGO: () => '', wsLogo: () => '' }));
vi.mock('../../src/shell/render.js', () => ({
  go: (...a) => go(...a),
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
vi.mock('../../src/shell/boot.js', () => ({ start: vi.fn(async () => 'ready') }));
const { ApiFailure, api } = await import('../../src/sync/api.js');
const { D, S, proj } = await import('../../src/core/store.js');
const { rescueDrafts } = await import('../../src/ui/drafts.js');
const { opened, takeOver } = await import('../../src/sync/save.js');
const { A, IN } = await import('../../src/actions/actions.js');
for (const name of ['account', 'archive', 'milestones', 'subtasks', 'people', 'comments', 'rights']) await import(`../../src/actions/${name}.js`);
const { drawerHtml } = await import('../../src/overlays/drawer.js');
const { renderShell } = await import('../../src/shell/layout.js');
const { fmtComment } = await import('../../src/ui/helpers.js');
const { isGone, onElsewhere } = await import('../../src/shell/tidy.js');

const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/);
const DAY = 1_700_000_000_000;
const aComment = (id, more) => ({ id, task: 't1', by: 'm2', at: DAY, text: `Text ${id}`, mentions: [], re: {}, ...more });
const aNotif = (id, more) => ({
  id,
  type: 'comment',
  by: 'm2',
  task: 't1',
  project: 'p1',
  text: 'commented on',
  snippet: 'Hello',
  at: DAY,
  read: false,
  ...more,
});
beforeEach(async () => {
  await settle();
  takeOver(null);
  takeOver('u1');
  reset(S);
  opened(0);
  api.mockReset().mockImplementation(fakeApi);
  go.mockReset();
  Object.assign(S.ui, { online: new Set(), expanded: {}, uploads: [], drafts: {}, mention: null, drawerTab: 'comments' });
  Object.assign(S.ui, { inboxCat: 'all', inboxUnread: false, inboxSel: null, notifFilter: 'all' });
  S.prefs.name = 'Budi';
  const [, sari] = D().members;
  sari.name = 'Sari Dewi';
  for (const p of D().projects) p.members = ['m1', 'm2', 'm3'];
  D().members.push({ ...sari, id: 'm3', email: 'sari2@mail.com' });
  D().people = [...D().members];
});
/* Types at the end of the box, like someone would. */
const type = (text, id = 't1') => {
  const value = (S.ui.drafts[id]?.text ?? '') + text;
  fields['#d-cmt'] = value;
  IN.draft({ id: 'd-cmt', dataset: { id }, value, selectionStart: value.length });
};
const pick = member => A.pickMention(el({ id: 't1', member }));
const post = () => (A.postComment(el({ id: 't1' })), settle());
const open = () => drawerHtml(D().tasks[0]);
const page = (route, params = {}) => {
  Object.assign(S.ui, { route, params });
  return renderShell();
};

describe('writing a comment', () => {
  it('shows it at once', async () => {
    type('  Looks good ');
    A.postComment(el({ id: 't1' }));
    expect(D().comments).toMatchObject([{ id: uuid, task: 't1', by: 'm1', text: 'Looks good', mentions: [], re: {} }]);
    expect(open()).toContain('Looks good');
    expect(S.ui.drafts.t1).toBeUndefined();
    await settle();
    expect(sent).toEqual([{ type: 'comment.create', payload: { id: uuid, task: 't1', text: 'Looks good', mentions: [] } }]);
  });
  it('sends nothing when there is nothing', async () => {
    type('   ');
    await post();
    expect(sent).toEqual([]);
  });
  it('mentions the person who was picked', async () => {
    type('Hi @de');
    expect(open().match(/data-a="pickMention"/g)).toHaveLength(2);
    pick('m3');
    expect(S.ui.drafts.t1.text).toBe('Hi @Sari Dewi ');
    type('look');
    await post();
    expect(sent[0].payload).toMatchObject({ text: 'Hi @Sari Dewi look', mentions: ['m3'] });
  });
  it('puts a name where the cursor is', () => {
    const value = 'Ask @sa about it';
    IN.draft({ id: 'd-cmt', dataset: { id: 't1' }, value, selectionStart: 7 });
    pick('m2');
    expect(S.ui.drafts.t1.text).toBe('Ask @Sari Dewi about it');
  });
  it('forgets a mention that was deleted from the text', async () => {
    type('@sa');
    pick('m2');
    S.ui.drafts.t1.text = '';
    type('@sa');
    pick('m3');
    await post();
    type('@sa');
    pick('m2');
    S.ui.drafts.t1.text = '@Sari Dewina';
    await post();
    expect(sent.map(c => c.payload.mentions)).toEqual([['m3'], []]);
  });
  it('tells the right one of two people with the same name when the other is taken out', async () => {
    // Where the cursor is afterwards says which of the two went.
    const edit = (value, at) => IN.draft({ id: 'd-cmt', dataset: { id: 't1' }, value, selectionStart: at });
    const both = () => {
      type('@sa');
      pick('m2');
      type('@sa');
      pick('m3');
      expect(S.ui.drafts.t1.text).toBe('@Sari Dewi @Sari Dewi ');
    };
    both();
    edit('@Sari Dewi ', 11);
    await post();
    both();
    edit('@Sari Dewi ', 0);
    edit('Hi @Sari Dewi ', 3);
    await post();
    both();
    await post();
    expect(sent.map(c => c.payload.mentions)).toEqual([['m2'], ['m3'], ['m2', 'm3']]);
  });
  it('still mentions someone whose name was cut and pasted', async () => {
    type('@sa');
    pick('m2');
    S.ui.drafts.t1.text = '';
    type('  Ask @Sari Dewi');
    await post();
    expect(sent[0].payload.mentions).toEqual(['m2']);
  });
  it('offers only people who can open the project', () => {
    Object.assign(proj('p1'), { access: 'private', members: ['m1', 'm2'] });
    type('@');
    expect(open()).toContain('data-member="m2"');
    expect(open()).not.toMatch(/data-member="m[13]"/);
  });
  it('puts a refused comment back', async () => {
    answers.push(new ApiFailure(403, 'FORBIDDEN', 'You can view this project, but not comment on it.'));
    type('@sa');
    pick('m2');
    await post();
    expect(S.ui.drafts.t1).toMatchObject({ text: '@Sari Dewi ', people: [{ id: 'm2', name: 'Sari Dewi' }] });
    expect(said()).toBe("Your comment wasn't posted.");
  });
  it('keeps a newer draft', async () => {
    answers.push(new ApiFailure(403, 'FORBIDDEN', 'No.'));
    type('First');
    A.postComment(el({ id: 't1' }));
    type('Second');
    await settle();
    expect(S.ui.drafts.t1.text).toBe('Second');
    expect(toasts.at(-1).innerHTML).toContain('Copy text');
  });
  const COPY = "Your comment wasn't posted, because its task is gone or no longer open to you.";
  const lose = id => {
    D().tasks = D().tasks.filter(t => t.id !== id);
    onElsewhere([{ entity: 'task', id, op: 'delete' }], new Map());
  };
  it('offers the text of a comment whose task is gone, once', () => {
    S.email = 'budi@mail.com';
    type('Half a comment');
    lose('t2');
    expect(toasts).toHaveLength(0);
    lose('t1');
    expect(said()).toBe(COPY);
    expect(toasts.at(-1).innerHTML).toContain('Copy text');
    expect(S.ui.drafts).toEqual({});
    const n = toasts.length;
    onElsewhere([], new Map());
    expect(toasts).toHaveLength(n);
  });
  it('does not offer the text of a refused comment twice', async () => {
    answers.push(new ApiFailure(404, 'NOT_FOUND', 'Gone.'));
    type('Refused');
    await post();
    const n = toasts.length;
    lose('t1');
    expect(toasts).toHaveLength(n);
    expect(S.ui.drafts).toEqual({});
  });
  it('leaves drafts of another workspace alone, and offers them when that one closes', () => {
    type('Over there');
    rescueDrafts('teh');
    expect(S.ui.drafts.t1.text).toBe('Over there');
    const slug = D().ws.url;
    S.data = null;
    rescueDrafts(slug);
    expect(said()).toBe(COPY);
  });
  it('offers nobody the draft of someone else', () => {
    type('Secret');
    const slug = D().ws.url;
    S.data = null;
    S.email = 'other@mail.com';
    rescueDrafts(slug);
    expect([toasts.length, S.ui.drafts]).toEqual([0, {}]);
  });
  it('gives nobody the draft of the person before them', () => {
    type('Secret');
    takeOver('u2');
    expect(S.ui.drafts).toEqual({});
  });
});

describe('without permission to comment', () => {
  beforeEach(() => {
    proj('p1').perm = 'view';
    D().comments = [aComment('c1', { re: { '👍': ['m2'] } }), aComment('c2', { by: 'm1' })];
  });
  it('offers no way to do it', async () => {
    const html = open();
    expect(html).toContain('Text c1');
    expect(html).not.toMatch(/<textarea|data-a="(react|postComment)"|data-pop="emoji"/);
    S.ui.drafts.t1 = { text: 'Late', people: [] };
    await post();
    A.react(el({ id: 'c1', e: '👍' }));
    await settle();
    expect(sent).toEqual([]);
    expect(said()).toBe('You can view this project, but not comment on it.');
  });
  it('still shows what was not posted', () => {
    S.ui.drafts.t1 = { text: 'Long <b>story</b>', people: [] };
    expect(open()).toContain('data-text="Long &lt;b&gt;story&lt;/b&gt;"');
    A.dropDraft(el({ id: 't1' }));
    expect(open()).not.toContain('story');
  });
});

describe('a comment', () => {
  beforeEach(() => (D().comments = [aComment('c2', { at: DAY + 5, by: 'm1' }), aComment('c1')]));
  it('stands in order of time', () => expect(open().indexOf('Text c1')).toBeLessThan(open().indexOf('Text c2')));
  it('highlights only who was told', () => {
    expect(fmtComment({ text: '@Sari Dewi and @Budi', mentions: ['m2'] })).toBe('<span class="mention">@Sari Dewi</span> and @Budi');
    expect(fmtComment({ text: '@Sari Dewina', mentions: ['m2'] })).toBe('@Sari Dewina');
  });
  it('can be deleted, and come back', async () => {
    A.delComment(el({ id: 'c2' }));
    await settle();
    onElsewhere([{ entity: 'comment', id: 'c2', op: 'delete' }], new Map());
    clickToast();
    await settle();
    expect(sent).toEqual([
      { type: 'comment.delete', payload: { id: 'c2' } },
      { type: 'comment.restore', payload: { id: 'c2' } },
    ]);
    expect(D().comments).toHaveLength(2);
    expect(isGone('c2')).toBe(false);
  });
  it('of someone else can only be deleted with full access', () => {
    const buttons = () => open().match(/data-a="delComment"/g).length;
    expect(buttons()).toBe(2);
    proj('p1').perm = 'edit';
    expect(buttons()).toBe(1);
    A.delComment(el({ id: 'c1' }));
    expect(D().comments).toHaveLength(2);
  });
  it('gets a reaction, and loses it', async () => {
    A.react(el({ id: 'c1', e: '🎉' }));
    expect(D().comments[1].re).toEqual({ '🎉': ['m1'] });
    A.react(el({ id: 'c1', e: '🎉' }));
    await settle();
    expect(sent.map(c => [c.type, c.payload.on])).toEqual([
      ['comment.react', true],
      ['comment.react', false],
    ]);
  });
  it('is in the activity of its project once', () => {
    D().activity = [{ id: 'a1', by: 'm2', verb: 'commented on', extra: '', task: 't1', project: 'p1', at: DAY }];
    expect(page('project', { id: 'p1', tab: 'activity' }).match(/commented on/g)).toHaveLength(1);
  });
});

describe('the inbox', () => {
  beforeEach(() => {
    D().notifs = [
      aNotif('n1'),
      aNotif('n2', { type: 'update', text: 'moved to Review', snippet: '', at: DAY + 10 }),
      aNotif('n3', { type: 'access', task: null, text: 'asked for access to', snippet: '', at: DAY + 20 }),
      aNotif('n4', { type: 'assign', task: null, project: null, text: 'assigned you 9 tasks', snippet: '', at: DAY + 30 }),
      aNotif('n5', { task: 'gone', at: DAY + 40 }),
    ];
  });
  const text = html =>
    html
      .replace(/<style>.*?<\/style>/gs, '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ');
  it.each(['inbox', 'notifications'])('says what happened on the page %s', route => {
    const html = page(route);
    for (const line of ['commented on Task t1', 'moved Task t1 to Review', 'asked for access to Project WR', 'assigned you 9 tasks'])
      expect(text(html)).toContain(line);
    expect(html).not.toContain('data-id="n5"');
  });
  it('shows one, and marks it as read', async () => {
    A.selNotif(el({ id: 'n1' }));
    A.selNotif(el({ id: 'n1' }));
    await settle();
    expect(sent).toEqual([{ type: 'notification.setRead', payload: { ids: ['n1'], read: true } }]);
    D().comments = [aComment('c1')];
    expect(page('inbox')).toMatch(/Text c1.*id="inbox-reply"/s);
  });
  it('marks one as unread again', async () => {
    D().notifs[0].read = true;
    A.toggleRead(el({ id: 'n1' }));
    await settle();
    expect(sent[0].payload).toEqual({ ids: ['n1'], read: false });
  });
  it('marks as read what it shows, and nothing newer', async () => {
    A.markAllRead();
    await settle();
    expect(sent).toEqual([{ type: 'notification.markAllRead', payload: { until: DAY + 30 } }]);
    expect(D().notifs.map(n => n.read)).toEqual([true, true, true, true, false]);
  });
  it('leads from a request to sharing the project', () => {
    A.selNotif(el({ id: 'n3' }));
    expect(page('inbox')).toMatch(/data-a="share" data-id="p1"/);
    A.selNotif(el({ id: 'n4' }));
    expect(page('inbox')).toContain('Open My Tasks');
    expect(page('inbox')).not.toContain('alert danger');
  });
  it('opens what a notification is about', () => {
    A.openNotif(el({ id: 'n1' }));
    expect(S.ui.drawer).toBe('t1');
    A.openNotif(el({ id: 'n4' }));
    expect(go).toHaveBeenLastCalledWith('mytasks');
  });
});

describe('the kinds of notifications', () => {
  const flip = checked => IN.npToggle({ dataset: { k: 'comment' }, checked });
  const settings = () => page('settings', { sec: 'notifications' });
  it('are on until someone turns them off', async () => {
    D().notifPrefs = {};
    expect(settings().match(/data-in="npToggle"[^>]*checked/g)).toHaveLength(4);
    api.mockResolvedValue({});
    await flip(false);
    expect(api).toHaveBeenLastCalledWith('/api/me/notif-prefs', { method: 'PATCH', body: { comment: false } });
    expect(settings().match(/data-in="npToggle"[^>]*checked/g)).toHaveLength(3);
  });
  it('go back when it was not saved', async () => {
    D().notifPrefs = {};
    api.mockRejectedValue(new ApiFailure(0, 'OFFLINE', "We couldn't reach the server."));
    await flip(false);
    expect(D().notifPrefs.comment).not.toBe(false);
    expect(said()).toBe("We couldn't reach the server.");
  });
});
