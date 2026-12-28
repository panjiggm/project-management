import { getDb } from '../db/index.js';
import {
  activityQuery,
  commentQueries,
  fileQuery,
  inboxQuery,
  orderQuery,
  projectQueries,
  shapeActivity,
  shapeComments,
  shapeFiles,
  shapeInbox,
  shapeOrder,
  shapeProjects,
  shapeTasks,
  shapeViews,
  taskQueries,
  viewQuery,
} from './entities.js';
import { peopleQuery, shapePeople, shapeTeams, shapeWorkspace, teamQuery, workspaceQuery } from './people.js';

/* Everything this person may see in the workspace. One batch, so all of it is from the same moment as "seq". */
export async function loadBootstrap(env, membership) {
  const db = getDb(env);
  const [space, people, teams, order, views, activities, inbox, files, ...rest] = await db.batch([
    workspaceQuery(db, membership),
    peopleQuery(db, membership),
    teamQuery(db, membership),
    orderQuery(db, membership),
    viewQuery(db, membership),
    activityQuery(db, membership),
    inboxQuery(db, membership),
    fileQuery(db, membership),
    ...projectQueries(db, membership),
    ...taskQueries(db, membership),
    ...commentQueries(db, membership),
  ]);
  const projOrder = shapeOrder(membership, order);
  const visible = new Set(projOrder);
  return {
    workspace: shapeWorkspace(membership, space),
    members: shapePeople(membership, people),
    teams: shapeTeams(membership, teams),
    projects: shapeProjects(membership, rest.slice(0, 4)),
    tasks: shapeTasks(membership, order, visible, rest.slice(4, 10)),
    comments: shapeComments(visible, rest.slice(10)),
    files: shapeFiles(visible, files),
    savedViews: shapeViews(visible, views),
    activity: shapeActivity(membership, visible, activities),
    notifications: shapeInbox(membership, visible, inbox),
    projOrder,
    seq: space[0].seq,
  };
}
