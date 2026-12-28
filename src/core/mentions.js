/* ---------- names after an @ in a text ---------- */
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/* Cuts a text at the names in it: every second part is one of them, without the @. The longest goes first,
   so that "@Sari Dewi" is not taken for someone called Sari. */
export function splitAtNames(text, names) {
  const longest = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  return longest.length ? text.split(new RegExp(`@(${longest.map(escaped).join('|')})(?![\\p{L}\\p{N}])`, 'u')) : [text];
}
/* people: [{ id, name, at }], in the order they were picked. "at" is where their @ was put in the text.
   Answers with where it is after an edit that left the cursor at "cursor", or null when the edit touched the name. */
export function movedPeople(people, before, after, cursor) {
  const shorter = Math.min(before.length, after.length);
  let end = 0;
  while (end < Math.min(shorter, after.length - cursor) && before.at(-1 - end) === after.at(-1 - end)) end++;
  let start = 0;
  while (start < shorter - end && before[start] === after[start]) start++;
  return people.map(p => {
    if (p.at == null || p.at + 1 + p.name.length <= start) return p;
    return { ...p, at: p.at >= before.length - end ? p.at + after.length - before.length : null };
  });
}
/* Answers with the ids of those whose name is still there. First the ones whose place is known, because two people can have
   the same name. A name that was cut and pasted goes to who was picked last. */
export function mentionedIn(text, people) {
  const names = new Map();
  let at = 0;
  splitAtNames(
    text,
    people.map(p => p.name),
  ).forEach((part, i) => {
    if (i % 2) names.set(at, part);
    at += part.length + (i % 2);
  });
  const ids = new Set();
  const found = (id, place) => ids.add(id) && names.delete(place);
  for (const p of people) if (names.get(p.at) === p.name) found(p.id, p.at);
  for (const { id, name } of people.toReversed()) {
    const place = ids.has(id) ? undefined : [...names].find(([, n]) => n === name)?.[0];
    if (place !== undefined) found(id, place);
  }
  return [...new Set(people.map(p => p.id))].filter(id => ids.has(id));
}
