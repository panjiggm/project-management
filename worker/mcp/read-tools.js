import { z } from 'zod';
import { membershipsOf } from '../memberships.js';
import { tool } from './server.js';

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
}
