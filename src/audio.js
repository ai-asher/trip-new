// Sound for the journey. Real recordings, placed in the world, that hold still while you turn your head.
//   createAmbience(options?) -> { unlock, enterOrbit, descend, arrive, hop, leave, setListener, setVolume, setMuted, setActive, preload }
// Nothing is downloaded or created while muted. State requested before the first gesture is kept and played after it.
import { createLibrary } from './audio/library.js';
import { createJourney } from './audio/journey.js';
import { createScene } from './audio/scene.js';
import { db, ramp } from './audio/space.js';

const LIMIT = { threshold: -9, knee: 6, ratio: 20, attack: 0.004, release: 0.25 };
const MAKEUP = db(-4.6);                       // the compressor node adds make-up gain by specification; this removes it
const PATIENCE = 6;                            // seconds the descent's air covers for a place that is still loading
const HOLD = 3;                                // seconds a hop keeps the old place sounding while the new one loads
const loudness = (v) => Math.min(1, Math.max(0, v)) ** 1.7;    // slider position -> gain that feels even

export function createAmbience({ context = null, spatial = 'auto', onState } = {}) {
  const touch = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;
  const weak = touch && (navigator.hardwareConcurrency || 4) <= 4;
  // Phones are where headphones are most common, so they get HRTF too, unless the processor is clearly modest.
  const model = spatial === 'auto' ? (weak ? 'equalpower' : 'HRTF') : spatial === 'hrtf' ? 'HRTF' : 'equalpower';
  const thrifty = () => Boolean(navigator.connection?.saveData || /(^|-)2g$/.test(navigator.connection?.effectiveType ?? ''));
  const library = createLibrary({ budget: (touch ? 60 : 90) * 1024 * 1024 });

  let ctx = null, journey = null, mix = null, master = null;
  let volume = 0.8, muted = false, active = true, gesture = false, view = { yaw: 0, pitch: 0 };
  let scene = null, last = null, token = 0, sleeping = 0;
  let held = null, holding = 0;                  // the place a hop is leaving, until the next one can be heard
  let near = null;                               // the place we are at or falling towards, null in orbit
  const leaving = new Set();
  const emit = (event, detail) => onState?.(event, detail);

  // Creating an AudioContext starts the system's audio service: ~200 ms on the main thread in Chrome, the whole of v1's
  // stall. Asking for the device list starts the same service in the background (no prompt, no names returned).
  const chromium = Boolean(navigator.userAgentData);
  let warm = null;
  const warmUp = () => (warm ??= chromium && navigator.mediaDevices?.enumerateDevices && !context
    ? Promise.race([navigator.mediaDevices.enumerateDevices().catch(() => {}), new Promise((r) => setTimeout(r, 1500))])
    : Promise.resolve());

  function build() {
    if (ctx) return;
    try { if (navigator.audioSession) navigator.audioSession.type = 'ambient'; } catch { /* optional: mixes with the visitor's own music on iOS */ }
    ctx = context ?? new AudioContext({ latencyHint: 'playback' });
    mix = new GainNode(ctx);
    const limiter = new DynamicsCompressorNode(ctx, LIMIT), trim = new GainNode(ctx, { gain: MAKEUP }), out = new GainNode(ctx, { gain: 0 });
    mix.connect(limiter).connect(trim).connect(out).connect(ctx.destination);
    master = ramp(ctx, out.gain, 0);
    journey = createJourney(ctx, mix);
    settle();
  }

  /** Bring the context in line with muted/active/volume. */
  function settle() {
    if (!ctx) return;
    clearTimeout(sleeping);
    if (!muted && active && gesture) {
      if (!context && ctx.state !== 'running') ctx.resume().catch(() => {});
      master.to(loudness(volume), 0.35);
      if (last?.pending) replay();
    } else {
      master.to(0, 0.2);
      if (!context) sleeping = setTimeout(() => { if (muted || !active) ctx.suspend().catch(() => {}); }, 450);
    }
  }

  // ── State ──
  const audible = () => ctx && gesture && !muted;
  /** No air, no sound: the Moon, and any place whose design says so. */
  const airless = (place) => place?.body === 'moon';

  function request(kind, ...args) {
    // The shell repeats its last request after unmuting; a place that is already sounding just carries on.
    if (scene && scene.place === args[0] && last && !last.pending && audible()) return;
    near = kind === 'orbit' ? null : kind === 'leave' ? near : args.find((a) => a?.id) ?? near;
    last = { kind, args, at: performance.now(), pending: !audible() };
    if (!last.pending) states[kind](false, ...args);
    // Moving on in silence: what was sounding belongs to somewhere else and must not be there when sound returns.
    else if (journey) { dismiss(0.1); journey.orbit(false, 0.1); journey.hush(0.1); }
    emit(kind, args[0]);
  }
  function replay() {
    const { kind, args } = last;
    last.pending = false;
    if (kind === 'descend') {
      // The first gesture often starts the descent itself, while the audio service is still waking up: join the fall.
      // One that began long ago is as good as over, and the state after it takes care of itself.
      const left = args[0] - (performance.now() - last.at);
      return states.descend(left < 1200, left, args[1]);
    }
    states[kind](true, ...args);
  }

  function retire(old, seconds) {
    for (const s of leaving) s.close(0.2);           // impatient visitors: never more than two places at once
    leaving.clear();
    leaving.add(old);
    old.close(seconds);
    setTimeout(() => leaving.delete(old), seconds * 1000 + 200);
  }
  function release(seconds) {
    clearTimeout(holding);
    if (held) retire(held, seconds);
    held = null;
  }
  function dismiss(seconds) {
    token++;
    release(seconds);
    if (scene) retire(scene, seconds);
    scene = null;
  }
  /** Keep the current place sounding for a moment longer: a hop must cross-fade, not leave a hole while loading. */
  function hold(seconds) {
    if (scene && !scene.opened) { const unheard = scene; scene = null; unheard.dispose(); }
    const old = scene ?? held;
    if (scene) release(0.2);
    clearTimeout(holding);
    scene = null; held = old; token++;
    if (old) holding = setTimeout(() => release(seconds), HOLD * 1000);
  }

  async function enter(place, { fade, tone, hop }) {
    if (hop) hold(fade); else dismiss(fade);
    const mine = ++token;
    await library.open();
    if (mine !== token) return;
    const design = designFor(place);
    if (design.silent) return silence(fade);
    const files = library.files(design);
    library.abandon(library.pinned = new Set(files.flatMap((f) => [f, f.head].filter(Boolean).map(library.url))));
    view = { yaw: place.pano?.yaw ?? 0, pitch: 0, ...(view.fresh && view) };
    const next = scene = createScene(ctx, design, library, { model, reverb: !weak, frugal: thrifty(), listener: view, output: mix });
    next.place = place;
    next.start().then((r) => emit('loaded', { place, results: r }));
    const heard = await Promise.race([next.ready, new Promise((r) => setTimeout(r, PATIENCE * 1000, 'late'))]);
    if (mine !== token) return;
    next.open(fade);
    release(fade);
    journey.land(heard === true ? fade * 1.2 : 5);
    if (tone) journey.tone();
    emit('open', { place, heard });
  }
  /** Everything stops, and nothing is fetched. */
  function silence(seconds) {
    dismiss(seconds);
    library.abandon(library.pinned = new Set());
    journey.orbit(false, seconds);
    journey.hush(seconds);
  }
  const designFor = (place) => library.book.places[place.id] ?? library.book.fallback[place.ambience] ?? library.book.fallback.wind;
  const oops = (err) => { console.warn('[sound]', err); release(3); journey.hush(3); };

  const states = {
    orbit() { dismiss(2.5); journey.hush(3); journey.orbit(true, 6); },
    descend(late, ms, place) {
      dismiss(1);
      if (late) return;
      // Towards the Moon there is no air to build up. The warmth of orbit thins out over the whole fall instead.
      if (airless(place)) { journey.orbit(false, ms / 1000); return; }
      journey.descend(ms);
      library.open().catch(() => {});
    },
    arrive(late, place) {
      if (airless(place)) return silence(1.5);
      journey.orbit(false, 1.5);
      enter(place, { fade: 2.2, tone: !late }).catch(oops);
    },
    hop(late, place) {
      if (airless(place)) return silence(2.6);
      journey.orbit(false, 1.5);
      enter(place, { fade: 2.6, hop: true }).catch(oops);
    },
    leave(late) { dismiss(1.8); if (late || airless(near)) journey.hush(1); else journey.leave(); },
  };

  if (context) { gesture = true; build(); }

  return {
    /** Call from any user gesture, as often as you like. */
    unlock() {
      gesture = true;
      if (muted || !active) return;
      if (ctx) { if (ctx.state !== 'running' || last?.pending) settle(); return; }
      // Chrome lets a page start audio any time after a gesture, so the warm-up may finish first. Safari insists on now.
      if (chromium) warmUp().then(() => { if (!muted) build(); });
      else build();
    },
    enterOrbit: () => request('orbit'),
    descend: (ms = 2200, place = null) => request('descend', ms, place),
    arrive: (place) => { view.fresh = false; request('arrive', place); },
    hop: (place) => { view.fresh = false; request('hop', place); },
    leave: () => request('leave'),
    setListener({ yaw, pitch }) {
      if (!Number.isFinite(yaw)) return;
      const from = view;
      view = { yaw, pitch: Number.isFinite(pitch) ? pitch : 0, fresh: true };
      if (Math.abs(from.yaw - view.yaw) + Math.abs(from.pitch - view.pitch) > 0.05) scene?.turn(view);
    },
    setVolume(v) { volume = v; if (audible() && active) master.to(loudness(v), 0.12); },
    setMuted(on) { muted = Boolean(on); if (!muted) warmUp(); settle(); if (muted && library.stats().pending) { library.abandon(new Set()); if (last) last.pending = true; } },
    /** False while the tab is hidden. */
    setActive(on) { active = Boolean(on); settle(); },
    /** Warm a place the visitor is likely to visit. Only the first seconds are decoded; the rest just reaches the cache. */
    preload(place) {
      if (!audible() || thrifty() || airless(place)) return;
      library.open().then(() => {
        const [bed] = library.files(designFor(place));
        return bed && library.get(ctx, bed.head ?? bed, { priority: 'low' });
      }).catch(() => {});
    },
    // For the dev page and the tests.
    get debug() { return { ctx, scene, held, library, mix, journey, model, leaving: leaving.size, last }; },
    dispose() { scene?.dispose(); held?.dispose(); clearTimeout(holding); for (const s of leaving) s.dispose(); library.clear(); if (!context) ctx?.close(); },
  };
}
