import { memberCommands } from './members.js';
import { milestoneCommands } from './milestones.js';
import { personalCommands } from './personal.js';
import { projectCommands } from './projects.js';
import { sharingCommands } from './sharing.js';
import { subtaskCommands } from './subtasks.js';
import { taskCommands } from './tasks.js';
import { viewCommands } from './views.js';

/* Every change a browser can ask for: { payload: a Zod schema, run(ctx, payload) }. */
export const COMMANDS = {
  ...memberCommands,
  ...projectCommands,
  ...sharingCommands,
  ...taskCommands,
  ...subtaskCommands,
  ...milestoneCommands,
  ...viewCommands,
  ...personalCommands,
};
