/* Just enough of a page to run actions without a browser: inputs by selector, toasts, and what is sent to the server.
   Import this before anything from src. */
import { vi } from 'vitest';

export const fields = {}; // '#p-name': 'Website'
export const toasts = [];
const events = {};
const element = () => {
  const parts = {};
  return { style: {}, classList: { add() {}, remove() {}, toggle() {} }, setAttribute() {}, remove() {}, querySelector: s => (parts[s] ??= element()) };
};
const inputs = {};
const find = selector => {
  if (selector === '#toasts') return { appendChild: el => toasts.push(el) };
  if (selector in fields)
    return (inputs[selector] ??= {
      ...element(),
      focus() {},
      get value() {
        return fields[selector];
      },
    });
  return null;
};
vi.stubGlobal('document', {
  body: {},
  activeElement: null,
  querySelector: find,
  querySelectorAll: () => [],
  getElementById: id => find('#' + id),
  createElement: element,
  addEventListener: (type, fn) => (events[type] ??= []).push(fn),
});
vi.stubGlobal('addEventListener', () => {});
vi.stubGlobal('innerWidth', 1200);
vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
vi.stubGlobal('location', { origin: 'https://app.test', pathname: '/kopi', search: '' });
vi.stubGlobal('history', {
  state: null,
  pushState: vi.fn((state, _, path) => (location.pathname = path)),
  replaceState: vi.fn((state, _, path) => (location.pathname = path)),
});
export const fire = (type, event) => events[type]?.forEach(fn => fn({ preventDefault() {}, stopPropagation() {}, ...event }));

/* The text of the newest toast, and its button. */
export const said = () =>
  toasts
    .at(-1)
    ?.innerHTML.match(/<span class="grow">(.*?)<\/span>/)[1]
    .replaceAll('&#39;', "'");
export const clickToast = () => toasts.at(-1).querySelector('.ta').onclick();
export const settle = () => new Promise(resolve => setTimeout(resolve, 15));

/* What was sent, and what the server answers to the next command: a list of changes, a whole answer, or an error.
   news: what the server says when it is asked whether anything changed. */
export const sent = [];
export const answers = [];
export const news = [];
export async function fakeApi(path, { body } = {}) {
  if (path.includes('/changes?')) return { seq: sent.length, changes: news.splice(0) };
  if (!path.endsWith('/commands')) throw new Error(`unexpected call to ${path}`);
  sent.push({ type: body.type, payload: body.payload });
  await null; // a server never answers at once
  const answer = answers.shift() ?? [];
  if (answer instanceof Error) throw answer;
  return { seq: sent.length, changes: [], ...(Array.isArray(answer) ? { changes: answer } : answer) };
}

export const me = 'm1';
const day = 1_700_000_000_000;
export const aProject = (id, key, more) => ({
  id,
  key,
  name: `Project ${key}`,
  icon: 'globe',
  color: 'blue',
  status: 'planning',
  team: '',
  lead: me,
  start: '2026-12-01',
  due: '2026-12-31',
  fav: false,
  members: [me],
  desc: '',
  milestones: [],
  archived: false,
  archivedAt: null,
  access: 'workspace',
  perm: 'full',
  updatedAt: day,
  ...more,
});
export const aTask = (id, more) => ({
  id,
  key: `WR-${id.slice(1)}`,
  oldKeys: [],
  project: 'p1',
  title: `Task ${id}`,
  status: 'todo',
  prevStatus: null,
  assignee: null,
  priority: 'none',
  due: null,
  start: null,
  labels: [],
  subtasks: [],
  attachments: [],
  deps: [],
  desc: '',
  estimate: null,
  created: day,
  updated: day,
  completedAt: null,
  order: +id.slice(1),
  fav: false,
  recur: null,
  archived: false,
  archivedAt: null,
  ...more,
});
export const aSubtask = (id, more) => ({ id, title: `Sub ${id}`, done: false, note: '', assignee: null, due: null, ...more });
export const theData = () => {
  const members = [
    { id: me, name: 'Budi', email: 'budi@mail.com', role: 'Owner', team: '', status: 'active', title: '', c: '#5A67D8' },
    { id: 'm2', name: 'Sari', email: 'sari@mail.com', role: 'Member', team: '', status: 'active', title: '', c: '#5A67D8' },
  ];
  return {
    ws: { id: 'w1', url: 'kopi', name: 'Kopi' },
    workspaces: [],
    me,
    members,
    people: [...members],
    teams: [],
    projects: [aProject('p1', 'WR'), aProject('p2', 'MA')],
    projOrder: ['p1', 'p2'],
    tasks: [aTask('t1'), aTask('t2'), aTask('t3', { status: 'done', prevStatus: 'review', completedAt: day })],
    savedViews: [{ id: 'v1', project: 'p1', name: 'Mine', type: 'list', filters: [] }],
    activity: [],
    comments: [],
    notifs: [],
    files: [],
    events: [],
  };
};
/* Starts a test from the same workspace, with nothing waiting. */
export function reset(S) {
  for (const list of [toasts, sent, answers, news]) list.length = 0;
  for (const key in fields) delete fields[key];
  location.pathname = '/kopi';
  S.data = theData();
  Object.assign(S.ui, {
    boot: 'ready',
    auth: null,
    route: 'home',
    params: {},
    drawer: null,
    modals: [],
    pop: null,
    composer: null,
    editCell: null,
    sel: new Set(),
    asked: new Set(),
    errors: {},
    subOpen: null,
  });
}
export const el = dataset => ({ dataset, isConnected: false, value: dataset.value });
