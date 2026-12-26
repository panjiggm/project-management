import { commentCommands } from './comments.js';
import { fileCommands } from './files.js';
import { memberCommands } from './members.js';
import { milestoneCommands } from './milestones.js';
import { notificationCommands } from './notifications.js';
import { personalCommands } from './personal.js';
import { projectCommands } from './projects.js';
import { sharingCommands } from './sharing.js';
import { subtaskCommands } from './subtasks.js';
import { taskCommands } from './tasks.js';
import { teamCommands } from './teams.js';
import { viewCommands } from './views.js';
import { workspaceCommands } from './workspace.js';

/* Every change a browser can ask for: { payload: a Zod schema, run(ctx, payload) }. */
export const COMMANDS = {
  ...workspaceCommands,
  ...memberCommands,
  ...teamCommands,
  ...projectCommands,
  ...sharingCommands,
  ...taskCommands,
  ...subtaskCommands,
  ...commentCommands,
  ...fileCommands,
  ...notificationCommands,
  ...milestoneCommands,
  ...viewCommands,
  ...personalCommands,
};
