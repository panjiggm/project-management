import { z } from 'zod';
import { LIMITS } from '../../shared/limits.js';
import { TEMPLATES } from '../../shared/templates.js';
import { textHash } from '../../shared/text-hash.js';
import { ESTIMATES, LABELS, PCOLORS, PICONS, PRIOS, PSTAT, RECUR_DAYS, STATUSES } from '../../shared/vocab.js';
import { findProject, findTask, findTasks, missing } from '../access.js';
import { CANT_OPEN } from '../commands/assignments.js';
import { saveCommand } from '../commands/engine.js';
import { id as uuid, idsOf, keysOf, longText, name as nameOf, title } from '../commands/fields.js';
import { partsOf } from '../commands/tasks.js';
import { getDb } from '../db/index.js';
import { ApiError } from '../http.js';
import { peopleQuery } from '../read/people.js';
import { anyOf, date, peopleIn, projectDetails, projectKey, ref, taskDetails, taskKey, taskList, workspace } from './read-tools.js';
import { personOf, projectIdOf, taskIdsOf, workspaceOf } from './refs.js';
import { logFailure, tool } from './tool.js';

/* ---------- saving ----------
   Every tool here is one command of the page, so the rules about rights and values are those of the page. */

const UNCLEAR = 'Something went wrong, and it may have been saved. Look it up before you send it again.';
const SAVED = "This was saved, but it can't be shown: reading it failed, or this person can't open it anymore. Don't send it again.";

/* Some refusals are written for the page: these tools can't share a project, and there is no page to reload. */
function inOurWords(err) {
  if (err.message === CANT_OPEN)
    return new ApiError(err.status, err.code, "One of the people you chose can't open the project. Someone has to share it with them in the app first.");
  if (err.code === 'ID_TAKEN') return new ApiError(err.status, err.code, 'Nothing was saved, because a number or key that this needs is already taken.');
  return err;
}

/* Someone who hears about an error sends the change again, as a new one. So when it isn't clear whether a command was saved,
   the same one goes out once more first: with the same id it is saved only once. */
async function save(env, membership, type, payload, check) {
  const command = { id: crypto.randomUUID(), type, payload };
  const send = () => saveCommand(env, membership, command, { check });
  try {
    return await send();
  } catch (err) {
    if (err instanceof ApiError) throw inOurWords(err);
    logFailure(err, type);
  }
  try {
    return await send();
  } catch (err) {
    // A refusal says nothing about the first try either: that one can land just after this one has looked for it.
    if (!(err instanceof ApiError)) logFailure(err, type);
    throw new ApiError(500, 'INTERNAL', UNCLEAR);
  }
}

/* The answer about something that is saved, so this is never an error. "known" is what can be said without reading. */
async function show(known, read) {
  try {
    return await read();
  } catch (err) {
    if (!(err instanceof ApiError)) logFailure(err, 'reading what was saved');
    return { saved: true, ...known, note: SAVED };
  }
}

/* A description that someone wrote is only replaced by who has read it. "empty" is for one without any text in it. */
function requireVersion({ key, description }, version, empty = description === '') {
  if (empty || version === textHash(description)) return;
  throw new ApiError(
    409,
    'STALE',
    `The description of ${key} has changed, or you haven't read it yet. Read it again, then send description_version with your change.`,
  );
}
/* An editor leaves tags like <br> behind when everything in it is deleted. */
const isBlank = html => html.replace(/<[^>]*>/g, '').trim() === '';

/* ---------- from the words of the tools to those of the commands ---------- */

/* Without what was left out, because a command takes every field that is there for a change. */
const given = values => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));

/* The commands ask to reload the page for something that isn't an id. */
function idOf(value, what) {
  if (value != null && !uuid.safeParse(value).success) throw missing(what);
  return value;
}
const assigneeOf = (membership, value) => idOf(personOf(membership, value), 'person');

/* blockers: the ids of waits_for. One task can be in there under two numbers. */
const taskPatch = (membership, { description, assignee, repeat, title, status, priority, start, due, labels, estimate }, blockers) =>
  given({
    title,
    status,
    priority,
    start,
    due,
    labels,
    estimate,
    desc: description,
    assignee: assigneeOf(membership, assignee),
    recur: repeat,
    deps: blockers && [...new Set(blockers)],
  });

/* The ids of tasks that may each be there only once. */
async function differentTasks(env, membership, ids) {
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (!twice) return ids;
  // They can be two different numbers, so this names the one of now.
  const [{ key }] = await taskList(env, membership, [twice]);
  throw new ApiError(400, 'INVALID', `${key} is in the list twice.`);
}

/* ---------- what a tool can be asked ---------- */
const choice = list => z.enum(list);
const orNone = 'as YYYY-MM-DD, or null for none.';
const version = from =>
  z.string().max(20).describe(`description_version from ${from}. Needed when there already is a description, to show that you have read it.`);

const projectFields = {
  name: nameOf('Name your project').describe('Name of the project.'),
  description: longText(LIMITS.projectDesc).describe('What the project is about, as plain text. It can be empty.'),
  icon: choice(PICONS).describe('Icon of the project.'),
  color: choice(keysOf(PCOLORS)).describe('Color of the project.'),
  start: date.describe('First day, as YYYY-MM-DD.'),
  due: date.describe('Last day, as YYYY-MM-DD.'),
};
const personField = ref
  .nullable()
  .describe(
    'Id of a person from list_members, "me", or null for nobody. They have to be able to open the project. A member who gets something to do in a project that is open to the workspace joins it.',
  );
const taskTitle = title.describe('Title of the task.');
const taskFields = z
  .strictObject({
    title: taskTitle,
    description: longText(LIMITS.desc).describe(
      'Simple HTML, such as <p>, <h2>, <ul>, <li>, <b>, <code> and <a href="…">. Anything that is not simple formatting is removed.',
    ),
    status: choice(idsOf(STATUSES)).describe('Where the task stands. A repeating task with a due date gets a next one when it is done.'),
    priority: choice(idsOf(PRIOS)).describe('How urgent the task is.'),
    assignee: personField,
    start: date.nullable().describe(`Start date ${orNone}`),
    due: date.nullable().describe(`Due date ${orNone}`),
    labels: anyOf(LABELS).describe('All labels of the task. The list replaces the one it has, and an empty list removes them.'),
    waits_for: z
      .array(taskKey)
      .max(LIMITS.blockers)
      .describe(
        `Numbers of all tasks that have to be done first, at most ${LIMITS.blockers}. The list replaces the one it has, and an empty list removes them. Tasks that this person can't open are never removed.`,
      ),
    estimate: choice(ESTIMATES).nullable().describe('How long it takes, or null for no estimate.'),
    repeat: choice(keysOf(RECUR_DAYS)).nullable().describe('How often the task comes back, or null for never.'),
  })
  .partial().shape;
const stepTitle = title.describe('Title of the subtask.');

const archiveNote = 'true archives, false brings back.';

export function addWriteTools(server, { env, userId }) {
  tool(
    server,
    'create_project',
    {
      title: 'Create a project',
      description: 'Makes a new project, led by the person who connected and open to the workspace. Answers like get_project, with the key it got.',
      input: z.strictObject({
        workspace,
        ...projectFields,
        icon: projectFields.icon.default('folder'),
        color: projectFields.color.default('indigo'),
        template: choice(idsOf(TEMPLATES)).default('blank').describe('Which tasks the project starts with. "blank" has none.'),
      }),
      write: true,
    },
    async ({ workspace: slug, description, ...rest }) => {
      const membership = await workspaceOf(env, userId, slug);
      const id = crypto.randomUUID();
      const { membership: now } = await save(env, membership, 'project.create', { ...rest, id, desc: description, lead: membership.memberId });
      return show({ name: rest.name }, () => projectDetails(env, now, id));
    },
  );

  tool(
    server,
    'update_project',
    {
      title: 'Change a project',
      description:
        'Changes the given fields of a project and keeps the others. Needs full access to it. To replace a description, read it with get_project first and pass its description_version. Answers like get_project.',
      input: z.strictObject({
        workspace,
        project: projectKey,
        ...z.strictObject(projectFields).partial().shape,
        description_version: version('get_project').optional(),
        status: choice(keysOf(PSTAT)).describe('How the project is going.').optional(),
      }),
      write: true,
      replaces: true,
    },
    async ({ workspace: slug, project, description, description_version: read, ...rest }) => {
      const membership = await workspaceOf(env, userId, slug);
      const id = await projectIdOf(env, membership, project);
      const check = async ctx => {
        if (description !== undefined) requireVersion(await findProject(ctx, id, 'full'), read);
      };
      const { membership: now } = await save(env, membership, 'project.update', { id, patch: given({ ...rest, desc: description }) }, check);
      return show({ project }, () => projectDetails(env, now, id));
    },
  );

  tool(
    server,
    'set_project_archived',
    {
      title: 'Archive or restore a project',
      description: 'Archives a project, or brings it back. Nothing in it is lost. Needs full access to it. Answers like get_project.',
      input: z.strictObject({ workspace, project: projectKey, archived: z.boolean().describe(archiveNote) }),
      write: true,
      replaces: true,
    },
    async ({ workspace: slug, project, archived }) => {
      const membership = await workspaceOf(env, userId, slug);
      const id = await projectIdOf(env, membership, project);
      const { membership: now } = await save(env, membership, archived ? 'project.archive' : 'project.unarchive', { id });
      return show({ project }, () => projectDetails(env, now, id));
    },
  );

  tool(
    server,
    'create_task',
    {
      title: 'Create a task',
      description:
        'Makes a new task in a project. Only the title is needed: without a status it is "todo", without a priority "none". Answers like get_task, with the number it got.',
      input: z.strictObject({
        workspace,
        project: projectKey,
        ...taskFields,
        title: taskTitle,
        subtasks: z.array(title).max(LIMITS.batch).describe('Titles of the subtasks, in order.').optional(),
      }),
      write: true,
    },
    async ({ workspace: slug, project, waits_for: waitsFor, subtasks, ...fields }) => {
      const membership = await workspaceOf(env, userId, slug);
      const [projectId, blockers] = await Promise.all([projectIdOf(env, membership, project), waitsFor && taskIdsOf(env, membership, waitsFor)]);
      const id = crypto.randomUUID();
      const { membership: now } = await save(env, membership, 'task.create', {
        id,
        project: projectId,
        ...taskPatch(membership, fields, blockers),
        ...(subtasks && { subtasks: subtasks.map(name => ({ id: crypto.randomUUID(), title: name })) }),
      });
      return show({ title: fields.title, project }, () => taskDetails(env, now, id));
    },
  );

  tool(
    server,
    'update_tasks',
    {
      title: 'Change tasks',
      description: `Changes 1 to ${LIMITS.toolTasks} tasks, each in its own way. Fields that are left out stay as they are. Either all changes are saved or none. To replace a description, read it with get_task first and pass its description_version. "tasks" are the changed tasks, like in search_tasks. "next_tasks" are new ones, made because a repeating task was done.`,
      input: z.strictObject({
        workspace,
        changes: z
          .array(z.strictObject({ task: taskKey, ...taskFields, description_version: version('get_task').optional() }))
          .min(1)
          .max(LIMITS.toolTasks)
          .describe('One entry for each task, with at least one field to change.'),
      }),
      write: true,
      replaces: true,
    },
    async ({ workspace: slug, changes }) => {
      const membership = await workspaceOf(env, userId, slug);
      const tasks = changes.map(c => c.task);
      // All numbers at once, because each lookup is a few queries.
      const keys = [...tasks, ...changes.flatMap(c => c.waits_for ?? [])];
      const found = await taskIdsOf(env, membership, keys);
      const idByKey = new Map(keys.map((key, i) => [key, found[i]]));
      const ids = await differentTasks(env, membership, found.slice(0, tasks.length));
      const items = changes.map((c, i) => ({
        id: ids[i],
        patch: taskPatch(
          membership,
          c,
          c.waits_for?.map(key => idByKey.get(key)),
        ),
      }));
      const check = async ctx => {
        if (changes.every(c => c.description === undefined)) return;
        // The rights to all of them first: who may not change a task doesn't hear about its description.
        const rows = await findTasks(ctx, ids, 'edit');
        changes.forEach((c, i) => {
          if (c.description !== undefined) requireVersion(rows[i], c.description_version, isBlank(rows[i].description));
        });
      };
      const { rows, membership: now } = await save(env, membership, 'task.bulkUpdate', { items }, check);
      const next = rows.filter(r => r.entity === 'task' && !ids.includes(r.entityId)).map(r => r.entityId);
      return show({ tasks }, async () => {
        const list = await taskList(env, now, [...ids, ...next]);
        return { tasks: list.slice(0, ids.length), next_tasks: list.slice(ids.length) };
      });
    },
  );

  tool(
    server,
    'move_task',
    {
      title: 'Move a task',
      description: `Moves a task to another project, where it gets a new number. The old number keeps working. Answers like get_task. "unassigned" are the people who lost the task or one of its subtasks, because they can't open the new project.`,
      input: z.strictObject({ workspace, task: taskKey, project: projectKey.describe('Key of the project it goes to, such as WEB.') }),
      write: true,
      replaces: true,
    },
    async ({ workspace: slug, task, project }) => {
      const membership = await workspaceOf(env, userId, slug);
      const [[id], projectId] = await Promise.all([taskIdsOf(env, membership, [task]), projectIdOf(env, membership, project)]);
      let before;
      const check = async ctx => {
        const { assigneeId } = await findTask(ctx, id, 'edit');
        before = [{ id, assigneeId }, ...(await partsOf(ctx, [id]))(id).subtasks];
      };
      const { membership: now } = await save(env, membership, 'task.move', { id, project: projectId }, check);
      return show({ task }, async () => {
        const [details, people] = await Promise.all([taskDetails(env, now, id), peopleQuery(getDb(env), now)]);
        const kept = new Set([details.assignee && id, ...details.subtasks.map(s => s.assignee && s.id)]);
        const lost = new Set(before.filter(x => x.assigneeId && !kept.has(x.id)).map(x => x.assigneeId));
        return { unassigned: [...lost].map(peopleIn(now, people)), ...details };
      });
    },
  );

  tool(
    server,
    'set_tasks_archived',
    {
      title: 'Archive or restore tasks',
      description: `Archives 1 to ${LIMITS.toolTasks} tasks, or brings them back. Nothing in them is lost. Either all of them change or none. Answers with the tasks like in search_tasks.`,
      input: z.strictObject({
        workspace,
        tasks: z.array(taskKey).min(1).max(LIMITS.toolTasks).describe('Numbers of the tasks, such as WEB-12.'),
        archived: z.boolean().describe(archiveNote),
      }),
      write: true,
      replaces: true,
    },
    async ({ workspace: slug, tasks, archived }) => {
      const membership = await workspaceOf(env, userId, slug);
      const ids = await differentTasks(env, membership, await taskIdsOf(env, membership, tasks));
      const { membership: now } = await save(env, membership, archived ? 'task.archive' : 'task.unarchive', { ids });
      return show({ tasks }, async () => ({ tasks: await taskList(env, now, ids) }));
    },
  );

  tool(
    server,
    'add_subtask',
    {
      title: 'Add a subtask',
      description: 'Adds a subtask at the end of a task. Answers with the whole task like get_task, where the last subtask is the new one.',
      input: z.strictObject({ workspace, task: taskKey, title: stepTitle }),
      write: true,
    },
    async ({ workspace: slug, task, title: name }) => {
      const membership = await workspaceOf(env, userId, slug);
      const [taskId] = await taskIdsOf(env, membership, [task]);
      const id = crypto.randomUUID();
      const { membership: now } = await save(env, membership, 'subtask.create', { id, task: taskId, title: name });
      return show({ subtask: id }, () => taskDetails(env, now, taskId));
    },
  );

  tool(
    server,
    'update_subtask',
    {
      title: 'Change a subtask',
      description: 'Changes the given fields of a subtask and keeps the others. Answers with the whole task like get_task.',
      input: z.strictObject({
        workspace,
        subtask: ref.describe('Id of the subtask, from get_task.'),
        title: stepTitle.optional(),
        done: z.boolean().describe('Whether it is finished.').optional(),
        assignee: personField.optional(),
        due: date.nullable().describe(`Due date ${orNone}`).optional(),
      }),
      write: true,
      replaces: true,
    },
    async ({ workspace: slug, subtask, assignee, ...rest }) => {
      const membership = await workspaceOf(env, userId, slug);
      const patch = given({ ...rest, assignee: assigneeOf(membership, assignee) });
      const { rows, membership: now } = await save(env, membership, 'subtask.update', { id: idOf(subtask, 'subtask'), patch });
      const { entityId: taskId } = rows.find(r => r.entity === 'task');
      return show({ subtask }, () => taskDetails(env, now, taskId));
    },
  );
}
