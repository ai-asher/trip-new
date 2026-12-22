// One place, sounding: a bed that stays put when the head turns, up to three positioned sources, sparse events.
import { between, createBedRig, createPoint, createRoom, db, ramp, reach } from './space.js';

const OPEN = 2.2;                            // seconds for a place to open up
const HANDOVER = 4;                          // short opening loop -> full bed

export function createScene(ctx, design, library, { model, reverb, frugal, listener, output }) {
  const out = new GainNode(ctx), level = ramp(ctx, out.gain, 0);
  const trim = new GainNode(ctx, { gain: db(design.level ?? 0) });
  trim.connect(out).connect(output);
  const room = reverb ? createRoom(ctx, design.room ?? 'open') : null;
  room?.output.connect(trim);

  const turning = new Set(), playing = new Set(), timers = new Set();
  let view = listener, dead = false, sounding = false, opened = false;
  const layers = {};                         // name -> { gate: ramp } for solo/mute in the dev page

  function later(fn, seconds) {
    const id = setTimeout(() => { timers.delete(id); if (!dead) fn(); }, seconds * 1000);
    timers.add(id);
  }
  function layer(name) {
    const node = new GainNode(ctx);
    node.connect(trim);
    layers[name] = { node, gate: ramp(ctx, node.gain, 1) };
    return node;
  }
  /** Loop the periodic part of a file, from a random point. */
  function loop(buffer, item, offset = Math.random()) {
    const node = new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: item.start, loopEnd: item.start + item.loop });
    node.start(0, item.start + (offset % 1) * item.loop);
    playing.add(node);
    return node;
  }
  function stop(node) { playing.delete(node); try { node.stop(); } catch { /* never started */ } node.disconnect(); }

  /** Wind never holds one level. Slow, small, and different for every layer. */
  function breathe(param, depth) {
    if (!depth) return;
    const step = () => {
      const s = between(3, 7);
      param.setTargetAtTime(db(between(-depth, depth * 0.6)), ctx.currentTime, s / 2.5);
      later(step, s);
    };
    step();
  }

  /** The place fades in as a whole. Something that arrives after that needs a fade of its own. */
  const entrance = () => (opened ? OPEN : 0.05);

  // ── Bed ──
  async function startBed() {
    const spec = design.bed, item = library.item(spec.file);
    const rig = createBedRig(ctx, spec, view);
    turning.add(rig);
    const tone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: spec.lowpass ?? 20000, Q: 0.5 });
    const gain = new GainNode(ctx, { gain: db(spec.gain ?? 0) }), air = new GainNode(ctx);
    rig.output.connect(tone).connect(gain).connect(air).connect(layer('bed'));
    breathe(air.gain, spec.breath ?? 0);
    const start = (buffer, it, fade) => {
      const at = Math.random();
      const pair = [0, 0.45].map((shift, i) => {
        const node = loop(buffer, it, at + shift), gate = new GainNode(ctx), own = ramp(ctx, gate.gain, 0);
        rig.plug(node.connect(gate), i);
        return { node, own };
      });
      pair.forEach((p) => p.own.to(1, fade));
      return () => { pair.forEach((p) => p.own.to(0, HANDOVER)); later(() => pair.forEach((p) => stop(p.node)), HANDOVER + 0.2); };
    };
    let endHead = null, full = false;
    const head = item.head && library.get(ctx, item.head, { priority: 'high' }).then((b) => {
      if (dead || full) return;
      endHead = start(b, item.head, entrance());
      sound();
    });
    if (frugal && head) return head;
    const buffer = await library.get(ctx, item).catch(async (err) => { if (head) await head; if (!endHead) throw err; return null; });
    if (dead || !buffer) return;
    full = true;
    start(buffer, item, endHead ? HANDOVER : entrance());
    endHead?.();
    sound();
  }

  // ── Positioned sources ──
  function place(spec, node, gainDb, dest) {
    const r = reach(spec.distance ?? 10);
    const far = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: Math.min(r.cutoff, spec.lowpass ?? 20000), Q: 0.5 });
    const gain = new GainNode(ctx, { gain: db(gainDb) * r.gain });
    const point = createPoint(ctx, spec, model, view);
    node.connect(far).connect(gain).connect(point.input);
    point.output.connect(dest);
    if (room) { const send = new GainNode(ctx, { gain: r.send }); gain.connect(send).connect(room.input); }
    turning.add(point);
    return { point, gain };
  }
  async function startSource(spec, index) {
    const item = library.item(spec.file), dest = layer(`source${index}`);
    const buffer = await library.get(ctx, item);
    if (dead) return;
    // A wide source (a shoreline, a broad fall) is two points playing different moments of the same water.
    const wide = (spec.spread ?? 0) >= 20, at = Math.random();
    for (const side of wide ? [-0.5, 0.5] : [0]) {
      const gate = new GainNode(ctx), air = new GainNode(ctx), g = ramp(ctx, gate.gain, 0);
      loop(buffer, item, at + (side > 0 ? 0.47 : 0)).connect(gate).connect(air);
      place({ ...spec, yaw: spec.yaw + side * (spec.spread ?? 0) }, air, (spec.gain ?? 0) - (wide ? 3 : 0), dest);
      breathe(air.gain, spec.breath ?? 0);
      g.to(1, OPEN);
    }
    if (design.bed) partial = true; else sound();
  }

  // ── Events ──
  function schedule(spec, index) {
    const dest = layer(`shot${index}`), item = library.item(spec.file), [lo, hi] = spec.every;
    const fire = async () => {
      later(fire, between(lo, hi));
      if (ctx.state !== 'running') return;
      const buffer = await library.get(ctx, item).catch(() => null);
      if (!buffer || dead) return;
      const node = new AudioBufferSourceNode(ctx, { buffer, playbackRate: 1 + between(-1, 1) * (spec.vary ?? 0) });
      const pick = (v) => (Array.isArray(v) ? between(...v) : v ?? 0);
      const { point } = place({ ...spec, yaw: pick(spec.yaw), pitch: pick(spec.pitch) }, node, (spec.gain ?? 0) + between(-2, 1), dest);
      playing.add(node);
      node.onended = () => { playing.delete(node); turning.delete(point); point.output.disconnect(); };
      node.start();
    };
    later(fire, between(lo * 0.35, lo));
  }

  // The bed is the place. A lone detail does not count as having arrived, unless the bed turns out to be unavailable.
  let announce, partial = false;
  const ready = new Promise((r) => { announce = r; });
  function sound() { if (!sounding) { sounding = true; announce(true); } }

  return {
    design, layers,
    /** Resolves true when there is something to hear, false if nothing could be loaded. */
    ready,
    start() {
      const jobs = [];
      if (design.bed) jobs.push(startBed());
      (design.sources ?? []).slice(0, frugal ? 1 : 3).forEach((s, i) => jobs.push(startSource(s, i)));
      if (!frugal) (design.shots ?? []).forEach(schedule);
      return Promise.allSettled(jobs).then((r) => { announce(sounding || partial); return r; });
    },
    turn(v) { view = v; for (const t of turning) t.turn(v); },
    open(seconds = OPEN) { opened = true; level.to(1, seconds); },
    get opened() { return opened; },
    close(seconds) { level.to(0, seconds); setTimeout(() => this.dispose(), seconds * 1000 + 150); },
    dispose() {
      if (dead) return;
      dead = true;
      announce(false);
      for (const t of timers) clearTimeout(t);
      for (const n of [...playing]) { n.onended = null; stop(n); }
      turning.clear();
      out.disconnect(); trim.disconnect(); room?.input.disconnect(); room?.output.disconnect();
    },
    get nodes() { return playing.size; },
  };
}
