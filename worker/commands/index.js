import { milestoneCommands } from './milestones.js';
import { personalCommands } from './personal.js';
import { projectCommands } from './projects.js';
import { viewCommands } from './views.js';

/* Every change a browser can ask for: { payload: a Zod schema, run(ctx, payload) }. */
export const COMMANDS = { ...projectCommands, ...milestoneCommands, ...viewCommands, ...personalCommands };
