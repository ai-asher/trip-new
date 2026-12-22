// Procedural ambience: one continuous bed per kind, built from filtered noise with slow random
// modulation plus sparse synthesised detail. No audio files.

const FADE_IN = 3, FADE_OUT = 1.8;  // s
const LOOKAHEAD = 6;                // s of automation kept scheduled ahead of the clock
const MASTER = 0.9;

const rand = (a, b) => a + Math.random() * (b - a);

// ── Source material ───────────────────────────────────
// Synthesised once in a worker (it is a few hundred ms of arithmetic), then wrapped in AudioBuffers.
let raw = null;
const wrapped = new WeakMap();

function synthesise() {
  raw ??= new Promise((resolve, reject) => {
    const inline = () => import('./audio/noise.js').then((m) => m.renderMaterial()).then(resolve, reject);
    try {
      const w = new Worker(new URL('./audio/noise.js', import.meta.url), { type: 'module', name: 'ambience-noise' });
      w.onmessage = ({ data }) => { resolve(data); w.terminate(); };
      w.onerror = (ev) => { ev.preventDefault?.(); w.terminate(); inline(); };
      w.postMessage('render');
    } catch { inline(); }
  });
  return raw;
}

/** Make the shared buffers available to a context. Must resolve before buildBed(). */
export async function prepare(ctx) {
  if (wrapped.has(ctx)) return;
  const { rate, tracks } = await synthesise();
  const m = {};
  for (const [name, channels] of Object.entries(tracks)) {
    // A convolver only accepts impulses at the context's own rate; a slightly shorter tail is fine.
    const buf = ctx.createBuffer(channels.length, channels[0].length, name === 'air' ? ctx.sampleRate : rate);
    channels.forEach((d, ch) => buf.copyToChannel(d, ch));
    m[name] = buf;
  }
  wrapped.set(ctx, m);
}
const white = (ctx) => wrapped.get(ctx).white;
const pink = (ctx) => wrapped.get(ctx).pink;
const brown = (ctx) => wrapped.get(ctx).brown;
const bubbles = (ctx) => wrapped.get(ctx).bubbles;
const chirp = (ctx) => wrapped.get(ctx).chirp;

/** Short diffuse tail for things that should sound far away. */
function airReverb(ctx) {
  const c = ctx.createConvolver();
  c.buffer = wrapped.get(ctx).air;
  return c;
}

// ── Bed toolkit ───────────────────────────────────────
function createKit(ctx, out) {
  const sources = new Set(), planners = [];
  const kit = {
    ctx, out,
    gain(value, to = out) { const g = ctx.createGain(); g.gain.value = value; g.connect(to); return g; },
    pan(value, to = out) {
      if (!ctx.createStereoPanner) return kit.gain(1, to);
      const p = ctx.createStereoPanner(); p.pan.value = value; p.connect(to); return p;
    },
    filter(type, freq, q, to) {
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q; f.connect(to);
      return f;
    },
    loop(buffer, to, rate = 1) {
      const s = ctx.createBufferSource();
      s.buffer = buffer; s.loop = true; s.playbackRate.value = rate;
      s.connect(to); s.start(0, Math.random() * buffer.duration);
      sources.add(s);
      s.addEventListener('ended', () => sources.delete(s));
      return s;
    },
    track(node) { sources.add(node); return node; },
    /** One-shot oscillator, cleaned up when it ends. */
    tone(type, to, t0, t1) {
      const o = ctx.createOscillator();
      o.type = type; o.connect(to); o.start(t0); o.stop(t1);
      sources.add(o);
      o.onended = () => { sources.delete(o); o.disconnect(); };
      return o;
    },
    /** Endless smooth random walk of a parameter between lo and hi. `shape` > 1 favours the low end. */
    wander(param, lo, hi, minS, maxS, { log = false, shape = 1 } = {}) {
      const pick = () => { const r = Math.pow(Math.random(), shape); return log ? lo * Math.pow(hi / lo, r) : lo + (hi - lo) * r; };
      let t = ctx.currentTime;
      param.setValueAtTime(pick(), t);
      planners.push((until) => {
        while (t < until) { t += rand(minS, maxS); param.linearRampToValueAtTime(pick(), t); }
      });
    },
    /** Call fn(time) at random intervals. */
    every(minS, maxS, fn, first = rand(0, maxS * 0.6)) {
      let t = ctx.currentTime + first;
      planners.push((until) => { while (t < until) { fn(t); t += rand(minS, maxS); } });
    },
    plan(until) { planners.forEach((p) => p(until)); },
    dispose() { sources.forEach((s) => { try { s.stop(); } catch { /* not started */ } s.disconnect(); }); sources.clear(); },
  };
  return kit;
}

/** A gust: every listed gain swells together, brighter layers a little later and shorter. */
function gusts(kit, minS, maxS, layers) {
  kit.every(minS, maxS, (t) => {
    const size = rand(0.35, 1), rise = rand(1.6, 3.6), fall = rand(2.5, 5.5);
    layers.forEach(({ param, amount, lag = 0 }) => {
      const peak = amount * size;
      param.setTargetAtTime(peak, t + lag, rise / 3);
      param.setTargetAtTime(0, t + lag + rise, fall / 3);
    });
  }, rand(1, 4));
}

// ── The beds ──────────────────────────────────────────
const BEDS = {
  wind(k) {
    const low = k.gain(0.5);
    k.loop(brown(k.ctx), k.filter('lowpass', 190, 0.4, low));
    k.wander(low.gain, 0.28, 0.6, 3, 7);
    const pan = k.pan(0);
    k.wander(pan.pan, -0.45, 0.45, 4, 9);
    const body = k.gain(0.3, pan), bodyF = k.filter('bandpass', 420, 0.7, body);
    k.loop(pink(k.ctx), bodyF);
    k.wander(bodyF.frequency, 260, 760, 2, 5, { log: true });
    k.wander(body.gain, 0.26, 0.62, 2, 5);
    const gust = k.gain(0, pan), gustF = k.filter('bandpass', 900, 1.1, gust);
    k.loop(pink(k.ctx), gustF, 0.93);
    k.wander(gustF.frequency, 600, 1500, 1.5, 4, { log: true });
    const howl = k.gain(0, pan), howlF = k.filter('bandpass', 620, 14, howl);
    k.loop(pink(k.ctx), howlF, 1.07);
    k.wander(howlF.frequency, 430, 820, 1.5, 3.5, { log: true });
    gusts(k, 7, 15, [{ param: gust.gain, amount: 0.85 }, { param: howl.gain, amount: 0.5, lag: 0.6 }]);
  },

  desert(k) {
    const low = k.gain(0.35);
    k.loop(brown(k.ctx), k.filter('lowpass', 140, 0.4, low));
    k.wander(low.gain, 0.2, 0.42, 4, 9);
    const air = k.gain(0.12), airF = k.filter('bandpass', 700, 0.6, air);
    k.loop(pink(k.ctx), airF);
    k.wander(airF.frequency, 480, 1100, 3, 7, { log: true });
    k.wander(air.gain, 0.12, 0.3, 3, 7);
    const pan = k.pan(0);
    k.wander(pan.pan, -0.6, 0.6, 5, 10);
    const sweep = k.gain(0, pan), sweepF = k.filter('bandpass', 1100, 0.9, sweep);
    k.loop(pink(k.ctx), sweepF, 0.9);
    k.wander(sweepF.frequency, 800, 1700, 2, 4, { log: true });
    // Grains hissing over the dune crest.
    const sand = k.gain(0, pan);
    k.loop(white(k.ctx), k.filter('highpass', 3800, 0.5, k.filter('lowpass', 8200, 0.4, sand)));
    gusts(k, 10, 22, [{ param: sweep.gain, amount: 0.5 }, { param: sand.gain, amount: 0.034, lag: 0.9 }]);
  },

  ocean(k) {
    const far = k.gain(0.4);
    k.loop(brown(k.ctx), k.filter('lowpass', 260, 0.3, far));
    k.wander(far.gain, 0.3, 0.52, 4, 8);
    const wash = k.gain(0.07);
    k.loop(pink(k.ctx), k.filter('bandpass', 900, 0.4, wash));
    k.wander(wash.gain, 0.045, 0.1, 4, 8);
    // Three voices take turns, so a new swell can build while the last one drains away.
    const voices = [-0.35, 0.3, 0].map((p, i) => {
      const pan = k.pan(p);
      const roar = k.gain(0, pan), roarF = k.filter('lowpass', 300, 0.3, roar);
      k.loop(pink(k.ctx), roarF, 0.9 + i * 0.07);
      const foam = k.gain(0, pan), foamF = k.filter('highpass', 1800, 0.3, k.filter('lowpass', 9000, 0.3, foam));
      k.loop(white(k.ctx), foamF, 1 - i * 0.06);
      return { roar, roarF, foam, foamF };
    });
    let n = 0;
    k.every(5.6, 8.6, (t) => {
      const v = voices[n++ % voices.length], size = rand(0.5, 1), rise = rand(2.2, 3.2), crash = t + rise;
      v.roar.gain.setTargetAtTime(0.5 * size, t, rise / 2.4);
      v.roarF.frequency.setTargetAtTime(500 + 1300 * size, t + rise * 0.5, rise / 4);
      v.roar.gain.setTargetAtTime(0, crash + 0.3, 1.5);
      v.roarF.frequency.setTargetAtTime(280, crash + 0.4, 1.3);
      v.foam.gain.setTargetAtTime(0.08 * size, crash - 0.9, 0.6);
      v.foam.gain.setTargetAtTime(0.03 * size, crash + 0.7, 0.8);
      v.foam.gain.setTargetAtTime(0, crash + 2.6, 1.7);
      v.foamF.frequency.setTargetAtTime(1400, crash - 0.5, 0.3);
      v.foamF.frequency.setTargetAtTime(3600, crash + 1, 2);
    }, 0.4);
  },

  water(k) {
    const bed = k.gain(0.17);
    k.loop(pink(k.ctx), k.filter('bandpass', 620, 0.5, bed));
    k.wander(bed.gain, 0.13, 0.22, 2, 5);
    const splash = k.gain(0.028);
    k.loop(white(k.ctx), k.filter('bandpass', 3000, 0.5, splash));
    k.wander(splash.gain, 0.018, 0.04, 0.8, 2.5);
    const low = k.gain(0.12);
    k.loop(brown(k.ctx), k.filter('lowpass', 220, 0.4, low));
    [[-0.4, 1, 0.42], [0.45, 0.79, 0.36]].forEach(([p, rate, g]) => {
      const drops = k.gain(g, k.pan(p));
      k.loop(bubbles(k.ctx), k.filter('lowpass', 3200, 0.3, drops), rate);
      k.wander(drops.gain, g * 0.55, g, 1.2, 3.5);
    });
  },

  forest(k) {
    const air = k.gain(0.16);
    k.loop(brown(k.ctx), k.filter('lowpass', 240, 0.4, air));
    k.wander(air.gain, 0.1, 0.2, 4, 8);
    // Leaves: two canopies left and right, each moving on its own.
    [[-0.5, 2300, 1], [0.5, 3100, 0.91]].forEach(([p, f, rate]) => {
      const leaves = k.gain(0.05, k.pan(p)), leavesF = k.filter('bandpass', f, 0.55, leaves);
      k.loop(pink(k.ctx), leavesF, rate);
      k.wander(leaves.gain, 0.06, 0.34, 1.6, 4.5, { shape: 1.7 });
      k.wander(leavesF.frequency, f * 0.75, f * 1.3, 2, 5, { log: true });
    });
    // A few birds, far off: mostly reverb, never the same phrase twice.
    const verb = airReverb(k.ctx);
    verb.connect(k.gain(0.5));
    const far = k.gain(0.9, verb);
    k.every(4, 11, (t) => {
      const pan = k.pan(rand(-0.8, 0.8), far); pan.connect(k.gain(0.14));
      const base = rand(2300, 4100), notes = Math.floor(rand(2, 6)), step = rand(0.12, 0.24), level = rand(0.07, 0.18);
      const bend = rand(-0.18, 0.22);
      for (let i = 0; i < notes; i++) {
        const at = t + i * step * rand(0.92, 1.08), len = step * rand(0.45, 0.75), f = base * (1 + rand(-0.07, 0.07));
        const g = k.gain(0, pan), o = k.tone('sine', g, at, at + len + 0.05);
        o.frequency.setValueAtTime(f, at);
        o.frequency.exponentialRampToValueAtTime(f * (1 + bend), at + len);
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(level, at + len * 0.3);
        g.gain.linearRampToValueAtTime(0, at + len);
      }
    }, 3);
  },

  city(k) {
    const hum = k.gain(0.55);
    k.loop(brown(k.ctx), k.filter('lowpass', 170, 0.5, hum));
    k.wander(hum.gain, 0.42, 0.62, 5, 10);
    const mid = k.gain(0.12), midF = k.filter('bandpass', 480, 0.5, mid);
    k.loop(pink(k.ctx), midF);
    k.wander(mid.gain, 0.15, 0.26, 3, 7);
    k.wander(midF.frequency, 380, 640, 4, 9, { log: true });
    // Traffic passing a few streets away.
    k.every(6, 14, (t) => {
      const dur = rand(5, 9), dir = Math.random() < 0.5 ? -1 : 1, level = rand(0.16, 0.34);
      const pan = k.pan(-0.8 * dir), g = k.gain(0, pan), f = k.filter('bandpass', 260, 0.6, g);
      const s = k.loop(pink(k.ctx), f, rand(0.8, 1));
      s.stop(t + dur + 0.1);
      s.onended = () => { s.disconnect(); f.disconnect(); g.disconnect(); pan.disconnect(); };
      pan.pan?.setValueAtTime(-0.8 * dir, t);
      pan.pan?.linearRampToValueAtTime(0.8 * dir, t + dur);
      const bell = Float32Array.from({ length: 48 }, (_, i) => level * Math.pow(Math.sin((Math.PI * i) / 47), 2.4));
      bell[47] = 0;
      g.gain.setValueCurveAtTime(bell, t, dur);
      f.frequency.setValueAtTime(230, t);
      f.frequency.linearRampToValueAtTime(rand(480, 760), t + dur * 0.48);
      f.frequency.linearRampToValueAtTime(210, t + dur);
    }, 2);
  },

  snow(k) {
    // Fresh snow swallows everything above a few hundred hertz: keep it low, slow and nearly silent.
    const hush = k.gain(0.3);
    k.loop(brown(k.ctx), k.filter('lowpass', 210, 0.3, hush));
    k.wander(hush.gain, 0.2, 0.36, 5, 11);
    const pan = k.pan(0);
    k.wander(pan.pan, -0.4, 0.4, 6, 12);
    const air = k.gain(0.05, pan), airF = k.filter('bandpass', 380, 0.7, air);
    k.loop(pink(k.ctx), airF);
    k.wander(airF.frequency, 280, 560, 4, 9, { log: true });
    const gust = k.gain(0, pan);
    k.loop(pink(k.ctx), k.filter('bandpass', 560, 0.8, gust), 0.9);
    gusts(k, 14, 28, [{ param: gust.gain, amount: 0.2 }]);
  },

  night(k) {
    const air = k.gain(0.22);
    k.loop(brown(k.ctx), k.filter('lowpass', 200, 0.4, air));
    k.wander(air.gain, 0.15, 0.27, 5, 10);
    const breeze = k.gain(0.04);
    k.loop(pink(k.ctx), k.filter('bandpass', 700, 0.5, breeze));
    k.wander(breeze.gain, 0.02, 0.07, 4, 9);
    // Crickets: each its own pitch, tempo and distance, falling silent now and then.
    const verb = airReverb(k.ctx);
    verb.connect(k.gain(0.35));
    [[-0.7, 4150, 1.9, 0.05], [0.6, 4480, 2.3, 0.036], [0.1, 3920, 1.6, 0.022], [-0.2, 4720, 2.05, 0.016]]
      .forEach(([p, f, tempo, level]) => {
        const pan = k.pan(p); pan.connect(verb);
        const presence = k.gain(level, pan), am = k.gain(0, presence);
        k.wander(presence.gain, level * 0.15, level, 4, 11);
        const o = k.track(k.ctx.createOscillator());
        o.frequency.value = f;
        o.connect(am);
        o.start();
        k.loop(chirp(k.ctx), am.gain, tempo);
      });
  },
};

/** Build a bed into `dest`. Exported so it can be rendered through an OfflineAudioContext. */
export function buildBed(ctx, kind, dest) {
  const kit = createKit(ctx, dest);
  (BEDS[kind] ?? BEDS.wind)(kit);
  kit.plan(ctx.currentTime + LOOKAHEAD);
  return kit;
}
export const KINDS = Object.keys(BEDS);

// ── Player ────────────────────────────────────────────
export function createAmbience() {
  let ctx = null, master = null, muted = false, timer = 0, sleepTimer = 0;
  let wanted = null;    // kind that should be sounding
  let current = null;   // { kind, gain, kit }
  const dying = new Set();
  let ready = false;    // noise material wrapped for ctx
  synthesise().catch(() => {}); // head start, off the main thread

  function ensureContext() {
    if (ctx) return true;
    // Creating a context before any gesture only earns a console warning and a silent context.
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) { waitForGesture(); return false; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC({ latencyHint: 'playback' });
    master = ctx.createGain();
    master.gain.value = muted ? 0 : MASTER;
    const limiter = ctx.createDynamicsCompressor(); // safety net only; beds sit far below it
    limiter.threshold.value = -8; limiter.ratio.value = 12; limiter.attack.value = 0.004; limiter.release.value = 0.3;
    master.connect(limiter).connect(ctx.destination);
    document.addEventListener('visibilitychange', wake);
    prepare(ctx).then(() => { ready = true; sync(); }, (err) => console.warn('[ambience] unavailable:', err));
    return true;
  }

  let waiting = false;
  function waitForGesture() {
    if (waiting) return;
    waiting = true;
    const types = ['pointerup', 'keydown', 'touchend'];
    const go = () => {
      waiting = false;
      types.forEach((t) => window.removeEventListener(t, go, true));
      // Opening the audio device can take a couple of hundred ms: spend it on the visitor's first tap,
      // not at the start of a dive. It stays suspended until something should be heard.
      if (wanted && !muted) unlock();
      else setTimeout(() => { if (ensureContext()) wake(); }, 0);
    };
    types.forEach((t) => window.addEventListener(t, go, true));
  }

  /** Run the context only while there is something to hear. */
  function wake() {
    if (!ctx) return;
    clearTimeout(sleepTimer);
    if (document.hidden) { ctx.suspend(); return; }
    if (!muted && (wanted || dying.size)) {
      ctx.resume().then(() => { if (ctx.state !== 'running') waitForGesture(); }, waitForGesture);
    } else sleepTimer = setTimeout(() => ctx.suspend(), 700);
  }

  function unlock() {
    if (!ensureContext()) return;
    ctx.resume().catch(() => {});
    const blip = ctx.createBufferSource(); // iOS only opens the output once something has played in a gesture
    blip.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    blip.connect(ctx.destination);
    blip.start();
    sync();
  }

  function retire(bed) {
    const t = ctx.currentTime;
    bed.gain.gain.cancelScheduledValues(t);
    bed.gain.gain.setTargetAtTime(0, t, FADE_OUT / 4);
    dying.add(bed);
    setTimeout(() => {
      bed.kit.dispose();
      bed.gain.disconnect();
      dying.delete(bed);
      wake();
    }, FADE_OUT * 1000 + 300);
  }

  function sync() {
    if (!ctx || !ready) return;
    if (current && current.kind !== wanted) { retire(current); current = null; }
    if (wanted && !muted && !current) {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(master);
      gain.gain.setTargetAtTime(1, ctx.currentTime, FADE_IN / 3.5);
      current = { kind: wanted, gain, kit: buildBed(ctx, wanted, gain) };
    }
    clearInterval(timer);
    if (current) timer = setInterval(() => { if (ctx.state === 'running') current?.kit.plan(ctx.currentTime + LOOKAHEAD); }, 1000);
    wake();
  }

  waitForGesture();

  return {
    start(kind) { wanted = BEDS[kind] ? kind : 'wind'; if (!muted) ensureContext(); sync(); },
    stop() { wanted = null; sync(); },
    setMuted(on) {
      muted = !!on;
      if (!muted && wanted) ensureContext();
      if (!ctx) return;
      master.gain.setTargetAtTime(muted ? 0 : MASTER, ctx.currentTime, muted ? 0.12 : 0.4);
      sync();
    },
    unlock,
    /** For the dev page. */
    state: () => ({ context: ctx?.state ?? null, kind: current?.kind ?? null, wanted, muted, fading: dying.size }),
  };
}
