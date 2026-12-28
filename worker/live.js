import { waitUntil } from 'cloudflare:workers';
import { membershipsOf } from './memberships.js';
import { CONNECT_AGAIN, SESSION_ENDED } from './room.js';

/* Everything the Worker says to the rooms. Live updates only make things faster, so a failure here
   is logged and never stops what someone was doing. */
const roomOf = (env, workspaceId) => env.ROOMS.getByName(workspaceId);
const quietly = work => waitUntil(work().catch(err => console.error('Live updates:', err.name, err.message.split('\nparams:')[0])));

/* The browser's own headers stay out, so nobody can say they are someone else. */
export const connectLive = (env, { membership, session }) =>
  roomOf(env, membership.id).fetch('https://room/', {
    headers: { upgrade: 'websocket', 'x-member-id': membership.memberId, 'x-session-id': session.id, 'x-role': membership.role },
  });

export const announce = (env, workspaceId, seq) => quietly(async () => roomOf(env, workspaceId).notify(seq));

export const disconnectSession = (env, { id, userId }) =>
  quietly(async () => {
    const workspaces = await membershipsOf(env, userId);
    await Promise.all(workspaces.map(w => roomOf(env, w.id).disconnect(id)));
  });

/* ended: true means the person is out. Otherwise their browser connects again. */
export const disconnectMember = (env, workspaceId, memberId, { ended }) =>
  quietly(async () => roomOf(env, workspaceId).disconnectMember(memberId, ended ? SESSION_ENDED : CONNECT_AGAIN));

/* For a workspace that was deleted. */
export const closeWorkspace = (env, workspaceId) => quietly(async () => roomOf(env, workspaceId).disconnectAll());
