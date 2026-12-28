/* ---------- a readable name for a browser ---------- */
/* The first match counts, because browsers also name the ones they descend from. */
const SYSTEMS = [
  ['iPhone', /iPhone/],
  ['iPad', /iPad/],
  ['Android', /Android/],
  ['Windows', /Windows/],
  ['Mac', /Macintosh/],
  ['Chromebook', /CrOS/],
  ['Linux', /Linux/],
];
const BROWSERS = [
  ['Edge', /\bEdg(e|A|iOS)?\//],
  ['Opera', /\bOPR\//],
  ['Samsung Internet', /SamsungBrowser\//],
  ['Firefox', /\b(Firefox|FxiOS)\//],
  ['Chrome', /\b(Chrome|CriOS)\//],
  ['Safari', /\bSafari\//],
];
const match = (list, text) => list.find(([, pattern]) => pattern.test(text))?.[0];

export const deviceName = userAgent => [match(SYSTEMS, userAgent ?? ''), match(BROWSERS, userAgent ?? '')].filter(Boolean).join(' · ') || 'Unknown device';
