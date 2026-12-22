// The one state machine. The visitor (or Back, or Drift) only ever says where they want to be: `go(place | null)`.
// A single runner moves the site there one whole transition at a time, so transitions can never interleave;
// changing your mind mid-flight hurries the current one to its end and then sets off for the new goal.
//
//   boot -> orbit <-> descent -> arriving -> presence <-> hopping
//             ^_________ ascending ____________|
import { $, emitter, wait, within, reducedMotion, isMoon, framing } from './util.js';
import { store } from './store.js';

const LEGAL = {
  boot: ['orbit', 'arriving', 'flat'],
  orbit: ['descent', 'flat'],
  descent: ['arriving', 'ascending', 'flat'],
  arriving: ['presence', 'ascending', 'flat'],
  presence: ['hopping', 'ascending', 'arriving', 'flat'],
  hopping: ['presence', 'arriving', 'ascending', 'flat'],
  ascending: ['orbit', 'flat'],
  flat: [],
};

export function createJourney({ places, scenes, sound }) {
  const { on, emit } = emitter();
  const same = (a, b) => (a?.id ?? null) === (b?.id ?? null);

  let state = 'boot';
  let here = null;                  // the place we are standing in, null in orbit
  let goal = { place: null };       // where the visitor wants to be
  let heading = null;               // the place the running transition ends in
  let running = false;
  let selected = places[0];         // the focused place in orbit: the single source for nameplate and beacon
  let hurry = null;                 // cuts the running step short
  let hurried = false;

  function setState(next, detail = {}) {
    if (next === state) return;
    if (!LEGAL[state].includes(next)) console.error(`[journey] illegal ${state} -> ${next}`);
    const from = state;
    state = next;
    document.body.dataset.state = next;
    emit('state', { state, from, place: here, ...detail });
  }

  // ── Steps that can be skipped ───────────────────────
  /** Run a scene animation. Settles when it does, when hurried (and the scene had its moment to finish), or on time-out. */
  async function step(start, { ms, label, skip, soft, linger = 700 }) {
    let release;
    const cut = new Promise((r) => { release = r; });
    hurry = () => {
      hurried = true;
      document.body.classList.add('hurried');
      if (skip?.()) setTimeout(release, linger); else setTimeout(release, 60);
    };
    const anim = within(start(), ms, label);
    anim.catch(() => {});
    if (hurried) hurry();
    try { await Promise.race([anim, cut]); }
    catch (err) { if (!soft) throw err; console.warn('[journey] carrying on without', label, err); }   // a stalled flight is no reason not to arrive
    finally { hurry = null; }
  }
  const skipper = (scene) => () => { if (!scene?.skip) return false; scene.skip(); return true; };

  // ── Transitions ─────────────────────────────────────
  async function descend(first) {
    const { place } = first;
    const speed = !reducedMotion.matches && (isMoon(place) ? !store.isVisited(place.id) : !first.fast && store.takeFirstDescent()) ? 'full' : 'short';
    const landing = scenes.panoReady();        // a late module only lengthens the time spent in cloud
    landing.catch(() => {});
    if (!same(selected, place)) select(place, { quiet: true });
    heading = place;
    setState('descent', { to: place, speed });
    sound.descend(speed === 'full' ? 5000 : 2200, place);
    const warm = scenes.preload(place);
    const globe = await scenes.globeReady();
    globe.setActive(true);
    await step(() => globe.dive(place.id, { speed }), { ms: 10000, label: 'dive', soft: true, linger: 0, skip: skipper(globe) });

    if (!goal.place) return ascendFromCloud(globe, place);   // changed their mind on the way down
    const g = goal;
    heading = g.place;
    const late = setTimeout(() => emit('waiting', true), 500);
    try {
      const pano = await landing;
      if (!same(g.place, place)) scenes.preload(g.place);
      if (!pano.skip) await Promise.race([warm, wait(2500)]);       // v2 hides the wait in its own cloud
      // The film is the fall. A panorama that cannot be steered mid-unroll gets its short unroll, to keep the whole within 7 s.
      const unroll = pano.interactive === undefined ? 'short' : speed;
      await land(pano, g, { intro: hurried || g.place.pano.partial ? 'fade' : 'planet', speed: unroll, afterShown: () => rest(globe) });
    } finally { clearTimeout(late); emit('waiting', false); }
  }

  /** The globe is covered by the panorama: stop drawing it and stop its downloads. */
  function rest(globe) { globe?.setActive(false); globe?.setStreaming?.(false); }

  async function ascendFromCloud(globe, from) {
    setState('ascending', { from });
    sound.leave();
    await step(() => globe.ascend(from.id, { speed: 'short' }), { ms: 8000, label: 'ascend', soft: true, skip: skipper(globe) });
    inOrbit();
  }

  /** There is no air on the Moon: black instead of cloud, held until the panorama's own haze has cleared underneath. */
  async function dark(ms = 380) { emit('veil', 'dark'); await wait(ms); }
  function lift(pano) {
    const from = performance.now();
    const timer = setInterval(() => {
      if (state === 'arriving' && !(pano.interactive && performance.now() - from > 250)) return;
      clearInterval(timer);
      emit('veil', false);
    }, 50);
  }

  async function land(pano, g, { intro, speed, afterShown }) {
    const moon = isMoon(g.place), view = framing(g.place, g.view);
    if (moon) { await dark(); intro = 'fade'; speed = 'short'; }
    setState('arriving', { to: g.place, intro });
    pano.setActive?.(true);
    sound.arrive(g.place);
    const covered = afterShown && setTimeout(afterShown, hurried ? 400 : 900);
    if (moon) lift(pano);
    try {
      await step(() => pano.open(g.place, { intro, speed, ...(view && { view }) }), { ms: 20000, label: 'open', linger: 8000, skip: skipper(pano) });
    } catch (err) { clearTimeout(covered); throw err; }
    arrived(g);
  }

  function arrived(g) {
    here = g.place;
    selected = g.place;
    store.markVisited(here.id);
    const pano = scenes.live.pano;
    if (g.view && pano && !pano.hop) pano.setView?.(g.view);
    setState('presence', { quick: g.quick });
  }

  async function hop(g) {
    const pano = await scenes.panoReady();
    heading = g.place;
    setState('hopping', { to: g.place });
    const late = setTimeout(() => emit('waiting', true), 4500);
    try {
      sound.hop(g.place);
      const moon = isMoon(g.place) || isMoon(here);
      if (pano.hop && !moon) {
        try {
          await step(() => pano.hop(g.place, { view: framing(g.place, g.view) }), { ms: 16000, label: 'hop', skip: skipper(pano) });
          return arrived(g);
        } catch (err) { console.warn('[journey] hop failed, reopening', err); }
      }
      const warm = scenes.preload(g.place);
      emit('veil', moon ? 'dark' : true);
      await wait(560);
      await within(pano.close(), 3000, 'close').catch(() => {});
      await Promise.race([warm, wait(2500)]);
      if (!isMoon(g.place)) setTimeout(() => emit('veil', false), 350);
      await land(pano, g, { intro: g.place.pano.partial ? 'fade' : 'planet', speed: 'short' });
    } finally { clearTimeout(late); emit('waiting', false); emit('veil', false); }
  }

  async function ascend() {
    const from = here;
    const pano = scenes.live.pano;
    if (!scenes.live.globe) { scenes.setIntro('none'); emit('waiting', true); }
    let globe;
    // Stay on the ground, looking at the view, until there is an orbit to go back to.
    try { globe = await scenes.globeReady(); } finally { emit('waiting', false); }
    heading = null;
    if (isMoon(from)) { await dark(); setTimeout(() => emit('veil', false), 300); }
    setState('ascending', { from });
    sound.leave();
    globe.setActive(true);
    selected = from;
    emit('select', { place: from, quiet: true });
    const closing = pano ? within(pano.close(), 3000, 'close').catch(() => {}).then(() => { if (state !== 'arriving' && state !== 'presence') pano.setActive?.(false); }) : null;
    await step(() => globe.ascend(from.id, { speed: 'short' }), { ms: 8000, label: 'ascend', soft: true, skip: skipper(globe) });
    await closing;
    inOrbit();
  }

  function inOrbit() {
    here = null;
    store.set({ last: null });
    scenes.live.globe?.setStreaming?.(true);
    sound.orbit();
    setState('orbit');
  }

  /** Something broke. Whatever it was, the visitor ends up in orbit (or in the plain index), never stranded. */
  async function recover(err, attempted) {
    console.error('[journey]', err);
    goal = { place: null };
    emit('failed', { place: attempted, offline: navigator.onLine === false });
    const pano = scenes.live.pano;
    if (pano) { await within(pano.close(), 1500, 'close').catch(() => {}); pano.setActive?.(false); }
    try {
      if (state === 'boot') setState('arriving');
      const globe = await scenes.globeReady();
      setState('ascending', { from: attempted });
      sound.leave();
      globe.setActive(true);
      const id = (attempted ?? selected).id;
      await step(() => globe.ascend(id, { speed: 'short' }), { ms: 8000, label: 'ascend', soft: true, skip: skipper(globe) });
    } catch (fatal) {
      console.error('[journey] no orbit to return to', fatal);
      here = null;
      emit('flat');
      return setState('flat');
    }
    inOrbit();
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      while (state !== 'flat' && !same(goal.place, here)) {
        const g = goal;
        hurried = false;
        document.body.classList.remove('hurried');
        try {
          if (!here && state === 'boot') { heading = g.place; await land(await scenes.panoReady(), g, { intro: g.intro ?? (g.place.pano.partial ? 'fade' : 'planet'), speed: 'short' }); }
          else if (!here) await descend(g);
          else if (!g.place) await ascend();
          else await hop(g);
        } catch (err) { await recover(err, g.place ?? here); }
      }
    } finally { running = false; heading = null; }
    emit('settled', { place: here });
  }

  function go(place, options = {}) {
    if (state === 'flat') return;
    if (same(goal.place, place) && (running || same(here, place))) return;
    goal = { place, ...options };
    if (running) { if (!same(heading, place)) hurry?.(); return; }
    run();
  }

  // ── Orbit ───────────────────────────────────────────
  function select(place, { quiet = false, user = false } = {}) {
    selected = place;
    emit('select', { place, quiet, user });
    if (!quiet && state === 'orbit') within(scenes.live.globe?.focus(place.id), 8000, 'focus').catch(() => {});
  }

  return {
    on, go, select,
    get state() { return state; },
    get here() { return here; },
    get selected() { return selected; },
    get goal() { return goal.place; },
    get moving() { return running; },
    /** Any tap during a transition. */
    skip() { if (state === 'arriving' && scenes.live.pano?.interactive) return;      // past halfway the visitor is already looking round
      if (hurry && !hurried) { hurry(); emit('skipped'); } },
    /** First arrival in orbit from boot. */
    begin() {
      if (state !== 'boot') return;
      inOrbit();
      select(selected);
    },
    fail() { setState('flat'); emit('flat'); },
    /** The panorama's GL context is gone for good: rebuild it where the visitor stands. */
    async reopen() {
      if (!here || running) return;
      const place = here, view = store.get('last')?.view;
      running = true;
      try { await land(await scenes.panoReady(), { place, view, quick: true }, { intro: 'fade', speed: 'short' }); }
      catch (err) { here = null; await recover(err, place); } finally { running = false; }
      run();
    },
  };
}
