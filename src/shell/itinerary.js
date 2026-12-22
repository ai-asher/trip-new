// Which place comes next, and which places suit a mood. Deterministic, so "next" can be named and preloaded.
import { store } from './store.js';
import { isMoon } from './util.js';

// The journey, in one place: the idle tour, previous/next, 下一站, Drift and the order of the index all follow it.
// The mood changes at every step, two snow mountains never follow each other, and it opens on the strongest views.
// It is a loop. A place that is missing here goes to the end; an id that no longer exists is ignored.
const JOURNEY = [
  'zumsteinspitze', 'arashiyama', 'shanghai-bund', 'goegap-night', 'santorini-imerovigli', 'machapuchare', 'misty-pines',
  'heron-island', 'jeti-oguz', 'loch-lomond', 'table-mountain', 'obersee-glarus', 'paros', 'barranca-huentitan',
  'lofoten-hamnoy', 'volcan-yates', 'lady-elliot-island', 'grenzgletscher', 'laon-cathedral', 'abisko-rihtonjira',
  'south-pole', 'venice-molo', 'skazka-canyon', 'fiamma-bregaglia', 'hulun-lake', 'poetto-cagliari', 'rhone-fog',
  'cape-of-good-hope', 'medeu-almaty', 'maunakea', 'paris-bir-hakeim', 'otemma-glacier', 'drakensberg-forest',
];

export function createItinerary(places) {
  const rank = new Map(JOURNEY.map((id, i) => [id, i])), of = (p) => rank.get(p.id) ?? JOURNEY.length;
  const route = places.filter((p) => !isMoon(p)).sort((a, b) => of(a) - of(b));
  const hidden = places.filter(isMoon);          // never offered; the visitor has to find it
  const at = new Map(route.map((p, i) => [p.id, i]));
  const pick = (pool, not) => {
    const others = pool.filter((p) => p !== not);
    const fresh = others.filter((p) => !store.isVisited(p.id));
    const from = fresh.length ? fresh : others.length ? others : route;
    return from[Math.floor(Math.random() * from.length)];
  };
  const quiet = route.filter((p) => p.mood === 'quiet');
  const calm = quiet.length ? quiet : route.filter((p) => ['water', 'snow', 'night', 'forest'].includes(p.ambience));

  const beside = (p, d) => {
    const i = at.get(p?.id);
    if (i === undefined) return d > 0 ? route[0] : route.at(-1);      // stepping off the Moon
    return route[(i + d + route.length) % route.length];
  };
  return {
    beside,
    after: (p) => beside(p, 1),
    random: (not) => pick(route, not),
    quiet: (not) => pick(calm, not),
    /** The place in focus when orbit opens: where the visitor last stood, or the start of the journey. */
    first() {
      const visited = store.get('visited');
      return route.reduce((best, p) => ((visited[p.id] ?? 0) > (visited[best.id] ?? 0) ? p : best), route[0]);
    },
    /** Everything the index may show, hidden places last. */
    listed: [...route, ...hidden],
  };
}
