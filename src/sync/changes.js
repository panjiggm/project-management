/* ---------- putting the server's answer into the data of the page ---------- */
import { toPeople, toProject, toTeams, toWorkspace } from './data.js';

const LISTS = { project: 'projects', task: 'tasks', view: 'savedViews', comment: 'comments', file: 'files' };
/* What the server sends whole, because there is one of each. */
const WHOLE = {
  order: projOrder => ({ projOrder }),
  people: toPeople,
  teams: teams => ({ teams: toTeams(teams) }),
  inbox: notifs => ({ notifs }),
  workspace: (value, data) => {
    const ws = toWorkspace(value);
    return { ws: { ...data.ws, ...ws }, workspaces: data.workspaces.map(w => (w.id === ws.id ? { ...w, ...ws } : w)) };
  },
};
const ACTIVITY_LIMIT = 200;

/* Forgets what is in a project that is gone, or that this person may not open any more. */
function empty(data, id) {
  data.tasks = data.tasks.filter(t => t.project !== id);
  data.savedViews = data.savedViews.filter(v => v.project !== id);
  data.files = data.files.filter(f => f.project !== id);
  data.projOrder = data.projOrder.filter(p => p !== id);
}

/* changes: [{ entity, id, op: 'put' | 'delete' | 'resync', data }]. Answers true when everything has to be loaded again. */
export function applyChanges(data, changes) {
  if (changes.some(c => c.op === 'resync')) return true;
  const news = changes.filter(c => c.entity === 'activity' && c.op === 'put').map(c => c.data);
  if (news.length) {
    const known = new Set(news.map(a => a.id));
    const rest = data.activity.filter(a => !known.has(a.id));
    data.activity = [...news.reverse(), ...rest].sort((a, b) => b.at - a.at).slice(0, ACTIVITY_LIMIT);
  }
  for (const { entity, id, op, data: value } of changes) {
    if (Object.hasOwn(WHOLE, entity)) Object.assign(data, WHOLE[entity](value, data));
    const key = LISTS[entity];
    if (!key) continue;
    if (op === 'delete') {
      data[key] = data[key].filter(x => x.id !== id);
      if (entity === 'project') {
        const gone = new Set(data.tasks.filter(t => t.project === id).map(t => t.id));
        empty(data, id);
        for (const t of data.tasks) if (t.deps.some(d => gone.has(d))) t.deps = t.deps.filter(d => !gone.has(d));
      }
      continue;
    }
    if (value.locked) empty(data, id);
    const item = entity === 'project' ? toProject(value) : value;
    const at = data[key].findIndex(x => x.id === id);
    if (at < 0) data[key].push(item);
    else data[key][at] = item;
    // Someone else made it or brought it back. The server also puts a project without a place at the top.
    if (entity === 'project' && !value.locked && !data.projOrder.includes(id)) data.projOrder = [id, ...data.projOrder];
  }
  const tasks = new Set(data.tasks.map(t => t.id));
  data.comments = data.comments.filter(c => tasks.has(c.task));
  return false;
}
