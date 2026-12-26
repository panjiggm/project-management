import { projectCommands } from './projects.js';

/* Every change a browser can ask for: { payload: a Zod schema, run(ctx, payload) }. */
export const COMMANDS = { ...projectCommands };
