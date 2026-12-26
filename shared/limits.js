/* How long things may be, checked in the browser and on the server. */
export const LIMITS = { title: 250, name: 80, projectDesc: 2000, desc: 100_000, note: 20_000, batch: 500, order: 1000 };

/* A name for a copy that still fits. */
export const withSuffix = (text, suffix, max) => text.slice(0, max - suffix.length) + suffix;
