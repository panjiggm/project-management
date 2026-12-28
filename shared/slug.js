/* Workspace addresses. Used by onboarding and the Worker, so both give the same answer. */
const RESERVED = new Set('api login signup forgot reset verify onboarding invite connect settings assets static admin www'.split(' '));
const MAX = 40;

/* A suggestion for a name. Empty when the name has no Latin letters or digits, so the person has to type one. */
export const toSlug = name =>
  String(name)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-/, '')
    .slice(0, MAX)
    .replace(/-$/, '');

export function slugProblem(slug) {
  if (typeof slug !== 'string' || slug.length < 3 || slug.length > MAX) return `Use 3 to ${MAX} characters`;
  if (!/^[a-z0-9]+(-+[a-z0-9]+)*$/.test(slug)) return 'Use lowercase letters, numbers, and hyphens between them';
  return RESERVED.has(slug) ? 'That URL is reserved. Try another.' : null;
}
