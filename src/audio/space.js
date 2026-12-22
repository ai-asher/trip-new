// Geometry and small graph helpers shared by the journey layers and the places.
// Directions use the panorama's convention: yaw in degrees from the image's left edge, growing to the right; pitch up.

const RAD = Math.PI / 180;
export const db = (x) => 10 ** (x / 20);
export const wrap = (deg) => ((deg % 360) + 540) % 360 - 180;
export const between = (lo, hi) => lo + (hi - lo) * Math.random();

/**
 * An AudioParam that can be redirected at any moment without a jump. It remembers its own schedule, because
 * reading `param.value` in the middle of a ramp is not reliable in every browser.
 */
export function ramp(ctx, param, initial) {
  let points = [[0, initial]];
  param.value = initial;
  const at = (t) => {
    let i = points.length - 1;
    while (i > 0 && points[i][0] > t) i--;
    const [t0, v0] = points[i], next = points[i + 1];
    return next ? v0 + (next[1] - v0) * Math.max(0, (t - t0) / (next[0] - t0)) : v0;
  };
  /** Follow [[secondsFromNow, value], …] in straight lines, starting from wherever it is now. */
  function path(list) {
    const now = ctx.currentTime, from = at(now);
    points = [[now, from], ...list.map(([s, v]) => [now + Math.max(0.005, s), v])];
    param.cancelScheduledValues(0);
    param.setValueAtTime(from, now);
    for (const [t, v] of points.slice(1)) param.linearRampToValueAtTime(v, t);
  }
  /** Equal-power move: two of these in opposite directions keep the loudness of unrelated sounds constant. */
  function to(value, seconds, delay = 0) {
    const from = at(ctx.currentTime), n = 10, list = delay ? [[delay, from]] : [];
    const up = value > from;
    for (let i = 1; i <= n; i++) {
      const x = (i / n) * Math.PI / 2;
      list.push([delay + (seconds * i) / n, i === n ? value : from + (value - from) * (up ? Math.sin(x) : 1 - Math.cos(x))]);
    }
    path(list);
  }
  return { to, path, get value() { return at(ctx.currentTime); } };
}

/** Direction of a source as heard by a listener, as a unit vector: x right, y up, z behind. */
export function direction(yaw, pitch, listener) {
  const a = (yaw - listener.yaw) * RAD, p = pitch * RAD, l = listener.pitch * RAD;
  const x = Math.sin(a) * Math.cos(p), y = Math.sin(p), z = -Math.cos(a) * Math.cos(p);
  return [x, y * Math.cos(l) + z * Math.sin(l), z * Math.cos(l) - y * Math.sin(l)];
}

const GLIDE = 0.035;                        // seconds; hides the steps between view events, too short to feel late

/** A point in the world. Output is stereo. */
export function createPoint(ctx, { yaw, pitch = 0 }, model, listener) {
  const panner = new PannerNode(ctx, { panningModel: model, rolloffFactor: 0, distanceModel: 'linear', channelCount: 1, channelCountMode: 'explicit' });
  const params = [panner.positionX, panner.positionY, panner.positionZ];
  // Sound from behind loses a little of its edge. HRTFs measured on other people's heads under-deliver on this cue.
  const shade = new BiquadFilterNode(ctx, { type: 'highshelf', frequency: 3000, gain: 0 });
  shade.connect(panner);
  const shadeFor = (v) => -4 * Math.max(0, v[2]) ** 1.5;
  const start = direction(yaw, pitch, listener);
  params.forEach((p, i) => { p.value = start[i]; try { p.automationRate = 'k-rate'; } catch { /* fixed rate */ } });
  shade.gain.value = shadeFor(start);
  return {
    input: shade, output: panner,
    turn(l) {
      const v = direction(yaw, pitch, l), t = ctx.currentTime;
      params.forEach((p, i) => p.setTargetAtTime(v[i], t, GLIDE));
      shade.gain.setTargetAtTime(shadeFor(v), t, GLIDE);
    },
  };
}

/**
 * A stereo ambience fixed to the world instead of to the head. Four virtual loudspeakers stand around the listener:
 * the recording's two channels in front of `yaw`, and the same recording, taken from a distant moment so that it is
 * unrelated, behind. Turning the head re-mixes them, so the room stays where it is. No HRTF: a bed should be wide.
 */
const WIDTH = 0.75;
export function createBedRig(ctx, { yaw = 0, rear = -4 }, listener) {
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
  const speakers = [[-45, 0], [45, 0], [-135, rear], [135, rear]].map(([offset, level]) => {
    const l = new GainNode(ctx), r = new GainNode(ctx);
    l.connect(merger, 0, 0); r.connect(merger, 0, 1);
    const gains = (view) => {
      const a = (yaw + offset - view.yaw) * RAD, behind = db(-0.75 * (1 - Math.cos(a)));
      const s = WIDTH * Math.sin(a), g = db(level) * behind;
      return [g * Math.sqrt(0.5 * (1 - s)), g * Math.sqrt(0.5 * (1 + s))];
    };
    [l.gain.value, r.gain.value] = gains(listener);
    return { l, r, gains };
  });
  /** Connect a playing stereo buffer source as the front (0) or rear (1) pair. */
  function plug(node, pair) {
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 2 });
    node.connect(split);
    for (const ch of [0, 1]) { const s = speakers[pair * 2 + ch]; split.connect(s.l, ch); split.connect(s.r, ch); }
  }
  return {
    plug, output: merger,
    turn(view) {
      const t = ctx.currentTime;
      for (const s of speakers) { const [l, r] = s.gains(view); s.l.gain.setTargetAtTime(l, t, GLIDE); s.r.gain.setTargetAtTime(r, t, GLIDE); }
    },
  };
}

/** Rooms, as decaying noise: seconds to -60 dB, brightness (Hz), delay before the first reflection, wet level (dB). */
const ROOMS = {
  open: { time: 1.4, tone: 1600, pre: 0.045, wet: -15 },
  valley: { time: 2.8, tone: 1100, pre: 0.11, wet: -12 },
  stone: { time: 1.1, tone: 3200, pre: 0.012, wet: -9 },
  cathedral: { time: 4.2, tone: 1800, pre: 0.03, wet: -8 },
  water: { time: 0.9, tone: 900, pre: 0.008, wet: -12 },
};
const impulses = new Map();
function impulse(ctx, name) {
  const key = `${name}@${ctx.sampleRate}`;
  if (impulses.has(key)) return impulses.get(key);
  const { time, tone, pre } = ROOMS[name], rate = ctx.sampleRate, n = Math.ceil((time + pre) * rate), skip = Math.floor(pre * rate);
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: rate });
  const k = 1 - Math.exp((-2 * Math.PI * tone) / rate), decay = Math.exp(-6.9 / (time * rate));
  for (let c = 0; c < 2; c++) {
    const d = buffer.getChannelData(c);
    let lp = 0, env = 1;
    for (let i = skip; i < n; i++) {
      lp += k * (Math.random() * 2 - 1 - lp);
      d[i] = lp * env * Math.min(1, (i - skip) / (0.01 * rate));
      env *= decay;
    }
  }
  impulses.set(key, buffer);
  return buffer;
}
export function createRoom(ctx, name) {
  const room = ROOMS[name] ? name : 'open';
  const convolver = new ConvolverNode(ctx, { buffer: impulse(ctx, room) });
  const wet = new GainNode(ctx, { gain: db(ROOMS[room].wet) });
  convolver.connect(wet);
  return { input: convolver, output: wet };
}

/** What air and ground do to a sound on its way here. Softer than 1/r: these recordings already contain distance. */
export function reach(distance) {
  const d = Math.max(1, distance);
  return {
    gain: db(-3 * Math.log2(Math.max(d, 5) / 5)),
    cutoff: Math.min(18000, Math.max(700, 18000 / (1 + d / 90))),
    send: Math.min(1, 0.12 + 0.22 * Math.log10(d)),
  };
}
