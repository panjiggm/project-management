import { LIMITS } from './limits.js';

const ending = name => name.match(/(?<=.)\.[^.\s]{1,16}$/)?.[0] ?? '';

/* What a browser may show by itself, by the ending of the name. Everything else is only downloaded, because a page or an
   SVG could run code at the address of the app. */
const PREVIEW = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf' };
export function previewType(name) {
  const kind = ending(name).slice(1).toLowerCase();
  return Object.hasOwn(PREVIEW, kind) ? PREVIEW[kind] : null;
}

/* Control characters, halves of characters, and marks that make a name read backwards. */
const HIDDEN = /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu;
/* Cuts the name but keeps its ending. */
const fit = (stem, end) => (stem.slice(0, LIMITS.fileName - end.length) + end).replace(HIDDEN, '');
export function cleanName(raw) {
  const name = raw.replace(HIDDEN, '').replace(/[/\\]/g, '-').trim();
  const end = ending(name);
  return fit(name.slice(0, name.length - end.length), end);
}
export function copyName(name) {
  const end = ending(name);
  return fit(name.slice(0, name.length - end.length), ` copy${end}`);
}
