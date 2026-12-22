// The sound button. Tap: on/off, and the volume line shows for a moment. Press and hold: slide without lifting the
// finger. Mouse: hovering shows the line. Keyboard: focus shows it, arrows move it.
import { $, clamp } from './util.js';
import { store } from './store.js';

const TRAVEL = 132;                 // px of the line, bottom to top
const HOLD_MS = 300, STAY_MS = 2600;

export function createVolume({ sound }) {
  const box = $('soundBox'), button = $('sound'), line = $('volume');
  let closing = 0, holding = 0, held = false, from = null, level = store.get('volume');

  function paint() {
    const on = !store.get('muted') && level > 0;
    button.setAttribute('aria-pressed', String(on));
    button.classList.toggle('soft', level < 0.5);
    box.style.setProperty('--level', on ? level : 0);
    line.setAttribute('aria-valuenow', String(Math.round(on ? level * 100 : 0)));
    line.setAttribute('aria-valuetext', on ? `${Math.round(level * 100)}%` : '静音');
  }
  function open(stay = STAY_MS) {
    if (from === null) level = sound.level();
    paint();
    line.hidden = false; void line.offsetWidth;
    box.classList.add('tuning');
    clearTimeout(closing);
    if (stay) closing = setTimeout(close, stay);
  }
  function close() {
    clearTimeout(closing);
    box.classList.remove('tuning');
    closing = setTimeout(() => { line.hidden = true; }, 420);
  }
  function set(v, commit) {
    level = clamp(Math.round(v * 50) / 50, 0, 1);
    // Sliding to the bottom is muting; the last audible level is what un-muting returns to.
    if (level > 0) {
      sound.setVolume(level, commit);
      if (store.get('muted')) sound.setMuted(false);
    } else if (!store.get('muted')) sound.setMuted(true);
    paint();
  }

  const start = (e, value) => { from = { y: e.clientY, value }; line.classList.add('held'); clearTimeout(closing); };
  const move = (e) => { if (from) set(from.value + (from.y - e.clientY) / TRAVEL, false); };
  const end = () => {
    clearTimeout(holding);
    if (!from) return;
    from = null; line.classList.remove('held');
    if (level > 0) sound.setVolume(level, true);
    open();
  };
  const now = () => (store.get('muted') ? 0 : sound.level());

  line.addEventListener('pointerdown', (e) => {
    line.setPointerCapture(e.pointerId);
    const r = line.getBoundingClientRect();
    set((r.bottom - 16 - e.clientY) / TRAVEL, false);
    start(e, level);
  });
  button.addEventListener('pointerdown', (e) => {
    held = false;
    try { button.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    holding = setTimeout(() => { held = true; navigator.vibrate?.(6); open(0); start(e, now()); }, HOLD_MS);
  });
  for (const el of [line, button]) {
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }
  button.addEventListener('contextmenu', (e) => e.preventDefault());
  button.addEventListener('click', (e) => {
    if (held) { held = false; e.preventDefault(); return; }
    sound.setMuted(!store.get('muted'));
    open();
  });
  line.addEventListener('keydown', (e) => {
    const d = { ArrowUp: 0.1, ArrowRight: 0.1, ArrowDown: -0.1, ArrowLeft: -0.1, PageUp: 0.2, PageDown: -0.2, Home: -1, End: 1 }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    set(now() + d, true); open();
  });
  box.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') open(0); });
  box.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !from) { clearTimeout(closing); closing = setTimeout(close, 380); } });
  box.addEventListener('focusin', () => { if (box.querySelector(':focus-visible')) open(0); });
  box.addEventListener('focusout', (e) => { if (!box.contains(e.relatedTarget)) close(); });
  addEventListener('pointerdown', (e) => { if (!box.contains(e.target)) close(); }, { capture: true, passive: true });

  line.hidden = true;
  paint();
  return { close, paint };
}
