// Everything the site remembers, in one localStorage record. Private mode or a full disk degrades to memory.
const KEY = 'trip.v2';
const DEFAULTS = {
  muted: false, volume: 1,
  keeps: [], visited: {},        // visited: id -> epoch ms of the last arrival
  gyro: null,                    // null = never asked, 'on', 'off'
  driftMinutes: 5,
  last: null,                    // { id, view, at }: where the visitor was when they closed the page, null in orbit
  seenAt: 0,
};

let state = { ...DEFAULTS };
try { state = { ...state, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* unreadable: start fresh */ }

const listeners = new Set();
function write() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* memory only */ } }

export const store = {
  get: (k) => state[k],
  set(patch) {
    state = { ...state, ...patch };
    write();
    for (const fn of listeners) fn(patch);
  },
  onChange(fn) { listeners.add(fn); },

  isKept: (id) => state.keeps.includes(id),
  toggleKeep(id) {
    const on = !state.keeps.includes(id);
    store.set({ keeps: on ? [id, ...state.keeps] : state.keeps.filter((k) => k !== id) });
    return on;
  },
  isVisited: (id) => id in state.visited,
  markVisited(id) { store.set({ visited: { ...state.visited, [id]: Date.now() } }); },

  /** True exactly once per browser session: the first descent is the full film. */
  takeFirstDescent() {
    try {
      if (sessionStorage.getItem('trip.fell')) return false;
      sessionStorage.setItem('trip.fell', '1');
      return true;
    } catch { const first = !store.fell; store.fell = true; return first; }
  },
};
