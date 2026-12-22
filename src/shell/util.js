export const $ = (id) => document.getElementById(id);
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** A file next to index.html, by its release-stamped URL when the import map knows it. */
export const fileUrl = (path) => { try { return import.meta.resolve(`../../${path}`); } catch { return path; } };
export const isTouch = matchMedia('(pointer: coarse)').matches;
export const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const EASE = 'cubic-bezier(.22, .7, .2, 1)';

export function emitter() {
  const map = new Map();
  return {
    on(type, fn) { (map.get(type) ?? map.set(type, new Set()).get(type)).add(fn); },
    emit(type, data) { map.get(type)?.forEach((fn) => fn(data)); },
  };
}

/**
 * Bound a promise that may never settle. Only time the page is visible counts: a hidden tab stops
 * requestAnimationFrame, so scenes legitimately stall there.
 */
export function within(promise, ms, label) {
  return new Promise((resolve, reject) => {
    let left = ms;
    const timer = setInterval(() => {
      if (document.hidden) return;
      left -= 200;
      if (left <= 0) { clearInterval(timer); reject(new Error(`${label} did not finish in ${ms} ms`)); }
    }, 200);
    Promise.resolve(promise).then(resolve, reject).finally(() => clearInterval(timer));
  });
}

/** Staggered entrance. Text is already in place, so a burst of calls can never show stale content. */
export function reveal(els, { y = 10, step = 70, duration = 620, delay = 0 } = {}) {
  const still = reducedMotion.matches;
  els.forEach((el, i) => {
    el.getAnimations().forEach((a) => a.id === 'reveal' && a.cancel());
    el.animate(
      [{ opacity: 0, transform: still ? 'none' : `translateY(${y}px)` }, { opacity: getComputedStyle(el).opacity, transform: 'none' }],
      { id: 'reveal', duration: still ? 200 : duration, delay: delay + (still ? 0 : i * step), easing: EASE, fill: 'backwards' },
    );
  });
}

/** Pieces of one line that prefer to turn between, not inside, themselves. */
export const phrases = (...texts) => texts.filter(Boolean).map((textContent) => Object.assign(document.createElement('span'), { className: 'phrase', textContent }));

/** Where to look on arrival: what a link or a resumed visit asks for, else the framing composed for a tall screen, else the place's own. */
export const framing = (place, view) => view ?? (innerHeight > innerWidth ? place.pano.portrait : undefined);

export const isMoon = (place) => place?.body === 'moon';
const isPole = (place) => Math.abs(place.lat) >= 89.9;

export function coords(place) {
  const { lat, lon } = place;
  const f = (v, pos, neg) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? pos : neg}`;
  if (isPole(place)) return f(lat, 'N', 'S');             // every meridian meets here
  return `${isMoon(place) ? '月面 ' : ''}${f(lat, 'N', 'S')} ${f(lon, 'E', 'W')}`;
}

const DAYPART = [[5, '凌晨'], [8, '清晨'], [11, '上午'], [13, '中午'], [17, '下午'], [19, '傍晚'], [23, '夜里'], [24, '深夜']];
export function localTime(place, now = new Date()) {
  if (!place.tz || isMoon(place)) return null;
  try {
    const t = new Intl.DateTimeFormat('en-GB', { timeZone: place.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
    const h = parseInt(t, 10);
    if (isPole(place)) {        // one day and one night a year: the sun crosses the horizon at the equinoxes
      const md = now.getUTCMonth() * 100 + now.getUTCDate() + 100, north = md >= 320 && md < 923;
      return { time: t, part: north === place.lat > 0 ? '极昼' : '极夜', label: '科考站此刻' };
    }
    return { time: t, part: DAYPART.find(([end]) => h < end)[1] };
  } catch { return null; }
}
