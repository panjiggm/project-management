/* ---------- names after an @ in a text ---------- */
const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/* Cuts a text at the names in it: every second part is one of them, without the @. The longest goes first,
   so that "@Sari Dewi" is not taken for someone called Sari. */
export function splitAtNames(text, names) {
  const longest = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
  return longest.length ? text.split(new RegExp(`@(${longest.map(escaped).join('|')})(?![\\p{L}\\p{N}])`, 'u')) : [text];
}
/* people: [{ id, name }], in the order they were picked. Answers with the ids of those whose name is still there.
   With two people of one name the one who was picked last counts first. */
export function mentionedIn(text, people) {
  const left = {};
  splitAtNames(
    text,
    people.map(p => p.name),
  ).forEach((name, i) => i % 2 && (left[name] = (left[name] ?? 0) + 1));
  const ids = new Set();
  for (const { id, name } of people.toReversed()) if (!ids.has(id) && left[name]-- > 0) ids.add(id);
  return [...ids].reverse();
}
