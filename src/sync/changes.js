/* ---------- putting the server's answer into the data of the page ---------- */
const LISTS = { project: 'projects', task: 'tasks', view: 'savedViews' };
const ACTIVITY_LIMIT = 200;

/* changes: [{ entity, id, op: 'put' | 'delete' | 'resync', data }]. Answers true when everything has to be loaded again. */
export function applyChanges(data, changes) {
  if (changes.some(c => c.op === 'resync')) return true;
  const news = changes.filter(c => c.entity === 'activity' && c.op === 'put').map(c => c.data);
  if (news.length) {
    const known = new Set(news.map(a => a.id));
    // The page wrote its own notes while it waited. The server's versions replace them.
    const rest = data.activity.filter(a => !a.local && !known.has(a.id));
    data.activity = [...news.reverse(), ...rest].sort((a, b) => b.at - a.at).slice(0, ACTIVITY_LIMIT);
  }
  for (const { entity, id, op, data: value } of changes) {
    if (entity === 'order') data.projOrder = value;
    const key = LISTS[entity];
    if (!key) continue;
    if (op === 'delete') {
      data[key] = data[key].filter(x => x.id !== id);
      if (entity !== 'project') continue;
      data.tasks = data.tasks.filter(t => t.project !== id);
      data.savedViews = data.savedViews.filter(v => v.project !== id);
      data.projOrder = data.projOrder.filter(p => p !== id);
      continue;
    }
    const at = data[key].findIndex(x => x.id === id);
    if (at < 0) data[key].push(value);
    else data[key][at] = value;
  }
  return false;
}
