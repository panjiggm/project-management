/* The few browser globals that src/core touches while loading. */
globalThis.document = { querySelector: () => null, querySelectorAll: () => [] };
const items = new Map();
globalThis.localStorage = {
  getItem: k => items.get(k) ?? null,
  setItem: (k, v) => void items.set(k, String(v)),
  clear: () => items.clear(),
};
