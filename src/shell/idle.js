/* ---------- drawing the page again without getting in anyone's way ----------
   render() replaces every element, so text that is still being typed, a card that is being dragged and a button that
   is being pressed would be lost. Answers from the server can wait until that is over.
   What someone does themselves is drawn at once, with render(). */
import { selectMenu } from '../ui/select.js';
import { render } from './render.js';

const TYPED = new Set(['text', 'search', 'email', 'url', 'tel', 'number', 'password', 'date', 'textarea']);
const isTyped = el => TYPED.has(el.type) && (el.value !== el.defaultValue || Boolean(el.validity?.badInput));
const isChosen = el => el.type === 'select-one' && el.value !== ([...el.options].find(o => o.defaultSelected) ?? el.options[0])?.value;

export function busy(el, dragging, pressing) {
  if (dragging || pressing || selectMenu.el) return true;
  if (!el) return false;
  return Boolean(el.isContentEditable) || isTyped(el);
}

/* Fields without data-in are only read when they are submitted, so nothing else knows what is in them. */
export function keepFields(draw) {
  const kept = [...document.querySelectorAll('input[id], textarea[id], select[id]')]
    .filter(el => !el.dataset.in && (isTyped(el) || isChosen(el)))
    .map(({ id, value }) => ({ id, value }));
  draw();
  for (const { id, value } of kept) {
    const el = document.getElementById(id);
    if (!el || el.value === value) continue;
    el.value = value;
    if (el.type === 'select-one') el.dispatchEvent(new Event('change')); // the menu that stands in for it shows the choice
  }
}

let waiting = false;
let pressing = false;
export function renderWhenIdle() {
  waiting = busy(document.activeElement, document.querySelector('.dragging'), pressing);
  if (!waiting) keepFields(render);
}
/* The page handles these events first, and may draw itself. */
export function watchIdle() {
  const press = down => e => (pressing = down && e.button === 0);
  document.addEventListener('pointerdown', press(true), true);
  for (const type of ['pointerup', 'pointercancel', 'dragend', 'contextmenu']) document.addEventListener(type, press(false), true);
  for (const type of ['focusout', 'dragend', 'pointerup', 'pointercancel', 'contextmenu', 'menuclosed'])
    document.addEventListener(type, () => waiting && setTimeout(() => waiting && renderWhenIdle()));
}
