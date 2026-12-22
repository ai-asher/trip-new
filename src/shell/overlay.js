// Sheets and the index: one at a time, focus kept inside, closed by Esc, a tap outside, a downward swipe, or Back.
import { $, clamp } from './util.js';

const FOCUSABLE = 'button:not([disabled]):not([hidden]), a[href], [tabindex="0"]';

export function createOverlays({ router, onChange }) {
  const defs = new Map();
  let current = null, opener = null;
  const shield = Object.assign(document.createElement('div'), { id: 'catch', hidden: true });
  $('info').before(shield);
  shield.addEventListener('click', () => close());

  function define(name, { sheet = true, onOpen, onClose } = {}) {
    const el = $(name);
    el.tabIndex = -1;
    el.inert = true;
    defs.set(name, { el, onOpen, onClose, timer: 0 });
    if (sheet) swipeToClose(el);
  }

  function open(name, arg) {
    if (current === name) return;
    if (current) hide(); else opener = document.activeElement;
    current = name;
    const { el, onOpen, timer } = defs.get(name);
    clearTimeout(timer);
    el.hidden = false;
    void el.offsetWidth;                    // laid out before .open, so it eases in from its resting place
    onOpen?.(arg);
    el.inert = false;
    el.scrollTop = 0;
    const inner = el.querySelector('.sheet-body');
    if (inner) inner.scrollTop = 0;
    shield.hidden = false;
    $('hud').inert = true;
    document.body.classList.add('covered');
    el.classList.add('open');
    el.focus({ preventScroll: true });
    router.overlayOpened();
    onChange?.(name);
  }

  function hide() {
    const def = defs.get(current), { el, onClose } = def;
    def.timer = setTimeout(() => { el.hidden = true; }, 600);
    el.classList.remove('open');
    el.style.removeProperty('--pull');
    el.inert = true;
    current = null;
    onClose?.();
  }

  /** Close without touching history: the caller is about to navigate, or history already moved. */
  function release() {
    if (!current) return false;
    hide();
    shield.hidden = true;
    $('hud').inert = false;
    document.body.classList.remove('covered');
    onChange?.(null);
    opener?.focus?.({ preventScroll: true });
    if (!opener?.matches?.(':focus-visible')) opener?.blur?.();
    return true;
  }
  function close() { if (release()) router.overlayClosed(); }

  addEventListener('keydown', (e) => {
    if (!current) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); return close(); }
    if (e.key !== 'Tab') return;
    const items = [...defs.get(current).el.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent);
    if (!items.length) return e.preventDefault();
    const edge = e.shiftKey ? items[0] : items.at(-1);
    if (document.activeElement === edge || document.activeElement === defs.get(current).el && e.shiftKey) {
      e.preventDefault();
      (e.shiftKey ? items.at(-1) : items[0]).focus();
    }
  }, true);

  function swipeToClose(el) {
    const bodyEl = el.querySelector('.sheet-body');
    let y0 = null, t0 = 0, dy = 0, pulling = false;
    el.addEventListener('touchstart', (e) => { y0 = e.touches.length === 1 ? e.touches[0].clientY : null; t0 = e.timeStamp; dy = 0; pulling = false; }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      dy = e.touches[0].clientY - y0;
      if (!pulling && dy > 6 && bodyEl.scrollTop <= 0) { pulling = true; y0 += dy; dy = 0; el.classList.add('dragging'); }
      if (!pulling) return;
      if (e.cancelable) e.preventDefault();
      el.style.setProperty('--pull', `${clamp(dy, -8, 900)}px`);
    }, { passive: false });
    const end = (e) => {
      if (!pulling) return;
      pulling = false;
      el.classList.remove('dragging');
      const speed = dy / Math.max(1, e.timeStamp - t0);
      if (dy > 90 || (dy > 24 && speed > 0.45)) close(); else el.style.removeProperty('--pull');
    };
    el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
  }

  return { define, open, close, release, get current() { return current; } };
}
