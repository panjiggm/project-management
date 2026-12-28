import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { isDate } from '../../shared/dates.js';
import { LIMITS } from '../../shared/limits.js';
import { textHash } from '../../shared/text-hash.js';
import { LABELS, PRIOS, STATUSES } from '../../shared/vocab.js';
import { missing } from '../access.js';
import { getDb, inList } from '../db/index.js';
import { task } from '../db/schema.js';
import { membershipsOf } from '../memberships.js';
import { orderQuery, projectQueries, shapeOrder, shapeProjects, shapeTasks, taskQueries } from '../read/entities.js';
import { peopleQuery, shapePeople } from '../read/people.js';
import { countByStatus, searchTasks } from '../read/search.js';
import { personOf, projectIdOf, taskIdsOf, workspaceOf } from './refs.js';
import { tool } from './tool.js';

/* ---------- what a tool answers ----------
   What can be long comes last, so an app that cuts an answer short loses only that. */

/* Looks people up by id: { id, name }, or null for nobody. "rows" are from peopleQuery, so only people this person may see. */
export function peopleIn(membership, rows) {
  const people = new Map(shapePeople(membership, rows).map(({ id, name }) => [id, { id, name }]));
  return id => people.get(id) ?? null;
}
const addressOf = (env, { slug }, page, key) => `${env.APP_URL}/${slug}/${page}/${key}`;

const projectRow = (p, person) => ({
  key: p.key,
  name: p.name,
  status: p.status,
  start: p.start,
  due: p.due,
  lead: person(p.lead),
  my_access: p.perm,
  archived: p.archived,
});
const taskRow = (t, person, projectKey) => ({
  key: t.key,
  title: t.title,
  project: projectKey,
  status: t.status,
  priority: t.priority,
  assignee: person(t.assignee),
  start: t.start,
  due: t.due,
  labels: t.labels,
});

/* The projects this person may open. Private ones they are not in come as "locked" for the page, and stay out here. */
async function openProjects(env, membership, ids) {
  const db = getDb(env);
  const [people, ...rows] = await db.batch([peopleQuery(db, membership), ...projectQueries(db, membership, ids)]);
  return { person: peopleIn(membership, people), projects: shapeProjects(membership, rows).filter(p => !p.locked) };
}

export async function projectDetails(env, membership, projectId) {
  const [{ person, projects }, tasksByStatus] = await Promise.all([openProjects(env, membership, [projectId]), countByStatus(env, membership, projectId)]);
  const [p] = projects;
  if (!p) throw missing('project');
  return {
    ...projectRow(p, person),
    description_version: textHash(p.desc),
    icon: p.icon,
    color: p.color,
    milestones: p.milestones.map(({ name, date }) => ({ name, date })),
    tasks_by_status: tasksByStatus,
    url: addressOf(env, membership, 'project', p.key),
    description: p.desc,
  };
}

export async function taskDetails(env, membership, taskId) {
  const db = getDb(env);
  const [people, order, ...rows] = await db.batch([peopleQuery(db, membership), orderQuery(db, membership), ...taskQueries(db, membership, [taskId])]);
  const visible = new Set(shapeOrder(membership, order));
  const [t] = shapeTasks(membership, order, visible, rows);
  if (!t) throw missing('task');
  const blockers = await db
    .select({ id: task.id, key: task.key, project: task.projectId })
    .from(task)
    .where(and(eq(task.workspaceId, membership.id), inList(task.id, t.deps)));
  // The page gets the id of every blocker and shows the closed ones as private.
  const keys = new Map(blockers.filter(b => visible.has(b.project)).map(b => [b.id, b.key]));
  const person = peopleIn(membership, people);
  return {
    ...taskRow(t, person, order.find(p => p.id === t.project).key),
    description_version: textHash(t.desc),
    estimate: t.estimate,
    repeat: t.recur,
    waits_for: t.deps.filter(id => keys.has(id)).map(id => keys.get(id)),
    archived: t.archived,
    url: addressOf(env, membership, 'task', t.key),
    subtasks: t.subtasks.map(s => ({ id: s.id, title: s.title, done: s.done, assignee: person(s.assignee), due: s.due, note: s.note })),
    description: t.desc,
  };
}

/* These tasks as search_tasks lists them, in the order of "ids", also the archived ones. */
export async function taskList(env, membership, ids) {
  const db = getDb(env);
  const [[people, order], { rows }] = await Promise.all([
    db.batch([peopleQuery(db, membership), orderQuery(db, membership)]),
    searchTasks(env, membership, { only: ids, archived: true, limit: ids.length }),
  ]);
  const person = peopleIn(membership, people);
  const keys = new Map(order.map(p => [p.id, p.key]));
  const found = new Map(rows.map(t => [t.id, taskRow(t, person, keys.get(t.project))]));
  return ids.map(id => {
    if (!found.has(id)) throw missing('task');
    return found.get(id);
  });
}

/* ---------- what a tool can be asked ---------- */
export const ref = z.string().max(100);
export const workspace = ref.describe('Slug of the workspace, from list_workspaces.');
export const projectKey = ref.describe('Key of the project, such as WEB.');
export const taskKey = ref.describe('Number of the task, such as WEB-12. A number it had before it moved to another project also works.');
export const date = z.string().max(10).refine(isDate, 'Write the date as YYYY-MM-DD');
export const anyOf = list => z.array(z.enum(list.map(x => x.id))).max(list.length);

/* Strict, so that a filter with a wrong name is refused. Left out, the answer would look like the filter was used. */
const searchInput = z.strictObject({
  workspace,
  text: z
    .string()
    .trim()
    .max(LIMITS.title)
    .describe(
      'Words to find in the title or number, as one piece. Empty means no filter. Capitals are ignored for A to Z but not for other letters, so try both "École" and "école". Descriptions are not searched.',
    )
    .optional(),
  project: projectKey.optional(),
  status: anyOf(STATUSES).describe('Tasks with any of these statuses.').optional(),
  priority: anyOf(PRIOS).describe('Tasks with any of these priorities.').optional(),
  label: anyOf(LABELS).describe('Tasks with at least one of these labels.').optional(),
  assignee: ref.nullable().describe('Id of a person from list_members, "me", or null for tasks that nobody has.').optional(),
  due_from: date.describe('Due on this date or later, as YYYY-MM-DD.').optional(),
  due_to: date.describe('Due on this date or earlier, as YYYY-MM-DD.').optional(),
  archived: z.boolean().describe('true also finds archived tasks and tasks in archived projects. They are left out otherwise.').optional(),
  limit: z.int().min(1).max(100).default(50).describe('How many tasks to return at most.'),
  cursor: z.string().max(300).describe('next_cursor of the page before, to get the next one. Keep the other filters the same.').optional(),
});

export function addReadTools(server, { env, userId }) {
  tool(
    server,
    'list_workspaces',
    {
      title: 'List workspaces',
      description: 'The workspaces this person is in, with their role in each. Other tools need the slug of a workspace.',
      input: z.object({}),
    },
    async () => ({ workspaces: (await membershipsOf(env, userId)).map(({ slug, name, role }) => ({ slug, name, role })) }),
  );

  tool(
    server,
    'list_members',
    {
      title: 'List members',
      description:
        'The people in a workspace, with the ids that other tools use for a person. "me" marks the person who connected. A guest only gets the people in their projects, without roles.',
      input: z.strictObject({ workspace }),
    },
    async ({ workspace: slug }) => {
      const membership = await workspaceOf(env, userId, slug);
      const people = shapePeople(membership, await peopleQuery(getDb(env), membership));
      return {
        members: people
          .filter(m => m.status !== 'removed')
          .map(({ id, name, role }) => ({ id, name, ...(role && { role }), ...(id === membership.memberId && { me: true }) })),
      };
    },
  );

  tool(
    server,
    'list_projects',
    {
      title: 'List projects',
      description:
        'The projects this person can open, with status, dates and lead. "my_access" is what they may do there: view, comment, edit (change tasks) or full (also change the project).',
      input: z.strictObject({ workspace, include_archived: z.boolean().describe('true also lists archived projects.').optional() }),
    },
    async ({ workspace: slug, include_archived: withArchived }) => {
      const { person, projects } = await openProjects(env, await workspaceOf(env, userId, slug));
      return { projects: projects.filter(p => withArchived || !p.archived).map(p => projectRow(p, person)) };
    },
  );

  tool(
    server,
    'get_project',
    {
      title: 'Get a project',
      description:
        'One project with its description (plain text), milestones, and how many tasks have each status, without archived tasks. "description_version" belongs to the description as it is now.',
      input: z.strictObject({ workspace, project: projectKey }),
    },
    async ({ workspace: slug, project }) => {
      const membership = await workspaceOf(env, userId, slug);
      return projectDetails(env, membership, await projectIdOf(env, membership, project));
    },
  );

  tool(
    server,
    'search_tasks',
    {
      title: 'Search tasks',
      description:
        'Finds tasks that fit all the given filters, the newest first. Without filters it lists every task that is not archived. "total" counts all matches. When "next_cursor" is not null there are more. Use get_task for the description, subtasks and blockers.',
      input: searchInput,
    },
    async ({ workspace: slug, project, assignee, due_from: dueFrom, due_to: dueTo, ...filters }) => {
      const membership = await workspaceOf(env, userId, slug);
      const db = getDb(env);
      const [projectId, [people, order]] = await Promise.all([
        project === undefined ? undefined : projectIdOf(env, membership, project),
        db.batch([peopleQuery(db, membership), orderQuery(db, membership)]),
      ]);
      const person = peopleIn(membership, people);
      const assigneeId = personOf(membership, assignee);
      if (assigneeId != null && !person(assigneeId)) throw missing('person');
      const { total, rows, next } = await searchTasks(env, membership, { ...filters, projectId, assigneeId, dueFrom, dueTo });
      const keys = new Map(order.map(p => [p.id, p.key]));
      return { total, tasks: rows.map(t => taskRow(t, person, keys.get(t.project))), next_cursor: next };
    },
  );

  tool(
    server,
    'get_task',
    {
      title: 'Get a task',
      description:
        'One task with its description (simple HTML), subtasks, and the tasks it waits for that this person can open. "description_version" belongs to the description as it is now.',
      input: z.strictObject({ workspace, task: taskKey }),
    },
    async ({ workspace: slug, task: key }) => {
      const membership = await workspaceOf(env, userId, slug);
      const [taskId] = await taskIdsOf(env, membership, [key]);
      return taskDetails(env, membership, taskId);
    },
  );
}
