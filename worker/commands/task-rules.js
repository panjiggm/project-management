import { addDays } from '../../shared/dates.js';
import { PR, RECUR_DAYS, ST } from '../../shared/vocab.js';

/* The rules about tasks that need no database. */
export const nextDue = (due, recur) => addDays(due, RECUR_DAYS[recur]);

/* Halving the space between two cards again and again leaves nothing to halve. */
export const needsSpacing = (position, neighbours) => neighbours.some(n => Math.abs(position - n) < 1e-6);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const dateText = date => (date ? `to ${date}` : '(cleared)');
const SENTENCES = {
  status: (to, from) => (to === 'done' ? ['completed'] : ['moved', `from ${ST[from].name} to ${ST[to].name}`]),
  assignee: (to, _, names) => ['assigned', to ? `to ${names[to]}` : '(unassigned)'],
  priority: to => ['changed priority of', `to ${PR[to].name}`],
  due: to => ['changed due date of', dateText(to)],
  start: to => ['changed start date of', dateText(to)],
  labels: () => ['updated labels on'],
  title: to => ['renamed', `to “${to}”`],
  recur: to => ['set repeat on', to ? to.toLowerCase() : 'off'],
  estimate: to => ['estimated', to ?? 'none'],
  deps: () => ['updated dependencies of'],
};

/* What the activity feed says about a change: [{ verb, extra }]. The browser formats the dates.
   names: the names of the members, by id. */
export const activityFor = (task, patch, names) =>
  Object.keys(patch)
    .filter(field => SENTENCES[field] && !same(task[field], patch[field]))
    .map(field => {
      const [verb, extra = ''] = SENTENCES[field](patch[field], task[field], names);
      return { verb, extra };
    });
