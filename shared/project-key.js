/* A short key for a project, such as WR for "Website Redesign". It never repeats one in "taken". */
export function makeKey(name, taken) {
  let key = name
    .split(/\s+/)
    .map(word => word[0] ?? '')
    .join('')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 3);
  if (key.length < 2)
    key =
      name
        .replace(/[^A-Za-z]/g, '')
        .slice(0, 3)
        .toUpperCase() || 'PRJ';
  while (taken.includes(key)) key += 'X';
  return key;
}
