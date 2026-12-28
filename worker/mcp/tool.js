import { ApiError, logUnexpected, UNEXPECTED } from '../http.js';

const text = (value, isError) => ({ content: [{ type: 'text', text: value }], ...(isError && { isError }) });

/* The message of an unexpected error can hold what someone typed: the SDK would answer with it, and a failed query has its values
   in there. Without a cause that says something there is only that message, so the name of the error has to do. */
export function logFailure(err, name) {
  if (err.cause?.message) logUnexpected(err, 'MCP', name);
  else console.error('Unhandled error', 'MCP', name, err.name);
}

/* Adds a tool. "input" is a Zod object, and "run" gets the checked input and returns an object, or throws an ApiError
   for a refusal that the person may read. "replaces" is for a tool that writes and doesn't only add: apps may skip asking
   before one that says it only adds. */
export function tool(server, name, { title, description, input, write = false, replaces = false }, run) {
  const annotations = { readOnlyHint: !write, destructiveHint: replaces, openWorldHint: false };
  server.registerTool(name, { title, description, inputSchema: input, annotations }, async args => {
    try {
      return text(JSON.stringify(await run(args)));
    } catch (err) {
      if (err instanceof ApiError) return text(err.message, true);
      logFailure(err, name);
      return text(UNEXPECTED, true);
    }
  });
}
