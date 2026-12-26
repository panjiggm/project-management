/* ---------- drawing the page again without getting in anyone's way ----------
   render() replaces every element, so text that is still being typed and a card that is being dragged would be lost.
   Answers from the server can wait until that is over. What someone does themselves is drawn at once, with render(). */
import { render } from './render.js';

const TYPED = new Set(['text', 'search', 'email', 'url', 'tel', 'number', 'password', 'date', 'textarea']);
export function busy(el, dragging) {
  if (dragging) return true;
  if (!el) return false;
  return Boolean(el.isContentEditable) || (TYPED.has(el.type) && el.value !== el.defaultValue);
}

let waiting = false;
export function renderWhenIdle() {
  waiting = busy(document.activeElement, document.querySelector('.dragging'));
  if (!waiting) render();
}
/* The page handles these events first, and may draw itself. */
export function watchIdle() {
  for (const type of ['focusout', 'dragend', 'pointerup']) document.addEventListener(type, () => waiting && setTimeout(() => waiting && renderWhenIdle()));
}
