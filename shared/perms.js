/* What someone may do in a project. Every level includes the ones before it. */
export const LEVELS = ['view', 'comment', 'edit', 'full'];
const level = perm => LEVELS.indexOf(perm);
export const atLeast = (perm, needed) => level(perm) >= level(needed);
