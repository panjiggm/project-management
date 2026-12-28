import { ApiError, logUnexpected, UNEXPECTED } from '../http.js';

const text = (value, isError) => ({ content: [{ type: 'text', text: value }], ...(isError && { isError }) });

/* Adds a tool. "input" is a Zod object, and "run" gets the checked input and returns an object, or throws an ApiError
   for a refusal that the person may read. */
export function tool(server, name, { title, description, input, write = false }, run) {
  const annotations = { readOnlyHint: !write, destructiveHint: false, openWorldHint: false };
  server.registerTool(name, { title, description, inputSchema: input, annotations }, async args => {
    try {
      return text(JSON.stringify(await run(args)));
    } catch (err) {
      if (err instanceof ApiError) return text(err.message, true);
      // The SDK would answer with the message of the error, and a failed query has its values in there.
      // Without a cause that says something there is only that message, which can quote a title, so the name has to do.
      if (err.cause?.message) logUnexpected(err, 'MCP', name);
      else console.error('Unhandled error', 'MCP', name, err.name);
      return text(UNEXPECTED, true);
    }
  });
}
