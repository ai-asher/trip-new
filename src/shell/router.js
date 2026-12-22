// URL <-> place. The page always keeps one orbit entry at the bottom of its history, so Back from any place
// leads home, never off the site:   orbit(d=0)  <-  place(d=1)  <-  next place(d=2) ...
// An open overlay is an entry too (o: true), so the Android back button and edge-swipe close it.
const ORBIT_URL = () => location.pathname + location.search;

export function parseHash(hash, has) {
  const m = /^#\/?([a-z0-9-]+)(?:@(-?[\d.]+),(-?[\d.]+)(?:,([\d.]+))?)?/i.exec(decodeURIComponent(hash || ''));
  if (!m || !has(m[1])) return null;
  const [yaw, pitch, fov] = [m[2], m[3], m[4]].map((v) => (v === undefined ? undefined : Number(v)));
  const valid = Number.isFinite(yaw) && Number.isFinite(pitch);
  return { id: m[1], view: valid ? { yaw, pitch: Math.max(-90, Math.min(90, pitch)), ...(fov > 10 && fov < 130 && { fov }) } : null };
}
export const placeHash = (id, view) => `#/${id}${view ? `@${view.yaw.toFixed(1)},${view.pitch.toFixed(1)},${view.fov.toFixed(1)}` : ''}`;

export function createRouter({ has, onRoute, onOverlayGone }) {
  const depth = () => history.state?.d ?? 0;
  let chain = Promise.resolve();
  let expecting = null;          // resolver while a traversal we asked for is in flight

  // Traversals are asynchronous; everything that touches history is queued so a push can never land mid-flight.
  const queue = (fn) => { chain = chain.then(fn).catch((e) => console.warn('[router]', e)); return chain; };
  const traverse = (n) => new Promise((resolve) => {
    if (!n) return resolve();
    const timer = setTimeout(() => { expecting = null; resolve(); }, 600);
    expecting = () => { clearTimeout(timer); expecting = null; resolve(); };
    history.go(n);
  });

  addEventListener('popstate', () => {
    if (expecting) return expecting();
    const route = parseHash(location.hash, has);
    if (history.state?.d === undefined) {                 // the visitor edited the address by hand
      history.replaceState({ d: route ? 1 : 0 }, '', location.href);
    }
    if (!history.state?.o && onOverlayGone()) return;     // Back closed an overlay; the place has not changed
    onRoute(route);
  });

  return {
    /** Call once, before the first scene. Makes sure an orbit entry sits underneath a deep link. */
    start() {
      const route = parseHash(location.hash, has);
      if (history.state?.d === undefined) {
        history.replaceState({ d: 0 }, '', ORBIT_URL());
        if (route) history.pushState({ d: 1 }, '', placeHash(route.id));
      } else if (history.state.o) history.replaceState({ d: history.state.d }, '', location.href);
      return route;
    },
    place: (id, { replace = false } = {}) => queue(() => {
      if (parseHash(location.hash, has)?.id === id && !history.state?.o) return;
      // A place chosen from an overlay takes over the overlay's entry.
      if ((replace && depth() > 0) || history.state?.o) history.replaceState({ d: Math.max(1, depth()) }, '', placeHash(id));
      else history.pushState({ d: depth() + 1 }, '', placeHash(id));
    }),
    orbit: () => queue(async () => {
      await traverse(-depth());
      if (location.hash) history.replaceState({ d: 0 }, '', ORBIT_URL());
    }),
    overlayOpened: () => queue(() => { if (!history.state?.o) history.pushState({ d: depth() + 1, o: true }, '', location.href); }),
    overlayClosed: () => queue(() => (history.state?.o ? traverse(-1) : undefined)),
  };
}
