// The designed part of the journey: a barely-there warmth in orbit, air that thickens on the way down, the muffled
// moment inside cloud, and one soft tone on landing. Everything recorded belongs to the places.
import { between, db, ramp } from './space.js';

/** Stereo pink-ish noise, made in slices so that no single task is long. Loops without a seam. */
async function makeAir(ctx, seconds = 7) {
  const rate = ctx.sampleRate, n = Math.floor(seconds * rate), fold = Math.floor(rate * 0.8);
  const buffer = new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: rate });
  const slice = Math.floor(rate / 2);
  for (let c = 0; c < 2; c++) {
    const raw = new Float32Array(n + fold);
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      raw[i] = (b0 + b1 + b2 + w * 0.1848) * 0.11;
      if (i % slice === slice - 1) await new Promise((r) => setTimeout(r));
    }
    const d = buffer.getChannelData(c);
    d.set(raw.subarray(0, n));
    for (let i = 0; i < fold; i++) {
      const x = (i / fold) * Math.PI / 2;
      d[i] = raw[i] * Math.sin(x) + raw[n + i] * Math.cos(x);
    }
  }
  return buffer;
}

export function createJourney(ctx, output) {
  // ── Orbit: a wide, low fifth. Each voice drifts on its own, so it is never quite the same and never pulses. ──
  let pad = null;
  function buildPad() {
    const out = new GainNode(ctx, { gain: 0 }), tone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 420, Q: 0.3 });
    tone.connect(out).connect(output);
    const voices = [[73.42, 0.5, 0], [110, 0.42, -0.5], [146.83, 0.3, 0.45], [220, 0.14, -0.7], [293.66, 0.07, 0.7]].map(([f, g, pan]) => {
      const osc = new OscillatorNode(ctx, { type: 'triangle', frequency: f }), amp = new GainNode(ctx, { gain: g }), side = new StereoPannerNode(ctx, { pan });
      osc.connect(amp).connect(side).connect(tone);
      osc.start();
      return { osc, amp, g };
    });
    const drift = () => {
      for (const v of voices) {
        v.amp.gain.setTargetAtTime(v.g * between(0.25, 1), ctx.currentTime, between(5, 9));
        v.osc.detune.setTargetAtTime(between(-4, 4), ctx.currentTime, 6);
      }
    };
    drift();
    const timer = setInterval(drift, 11000);
    return { level: ramp(ctx, out.gain, 0), stop() { clearInterval(timer); voices.forEach((v) => v.osc.stop()); out.disconnect(); } };
  }
  let padOff = 0;
  function orbit(on, seconds) {
    clearTimeout(padOff);
    if (on) { pad ??= buildPad(); pad.level.to(db(-33), seconds); return; }
    if (!pad) return;
    pad.level.to(0, seconds);
    padOff = setTimeout(() => { pad?.stop(); pad = null; }, seconds * 1000 + 200);
  }

  // ── Air ──
  const lp = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 160, Q: 0.4 });
  const lp2 = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 160, Q: 0.4 });
  const body = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 45, Q: 0.5 });
  const gain = new GainNode(ctx, { gain: 0 });
  lp.connect(lp2).connect(body).connect(gain).connect(output);
  const level = ramp(ctx, gain.gain, 0), tone = ramp(ctx, lp.frequency, 160), tone2 = ramp(ctx, lp2.frequency, 160);
  const colour = (list) => { tone.path(list); tone2.path(list); };
  let buffer = null, node = null, wanted = false, idle = 0;
  const making = makeAir(ctx).then((b) => { buffer = b; if (wanted) blow(); });
  function blow() {
    wanted = true;
    clearTimeout(idle);
    if (node || !buffer) return;
    node = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    node.connect(lp);
    node.start(0, Math.random() * buffer.duration);
  }
  function calm(seconds) {
    level.to(0, seconds);
    clearTimeout(idle);
    idle = setTimeout(() => { wanted = false; node?.stop(); node?.disconnect(); node = null; }, seconds * 1000 + 200);
  }

  return {
    prepared: making,
    orbit,
    /** Thin air, thicker air, then into cloud: darker and closer. It waits there until something calls `land`. */
    descend(ms) {
      const s = Math.max(0.8, ms / 1000), cloud = s * 0.74, muffle = Math.min(0.5, s * 0.14);
      blow();
      orbit(false, s * 0.6);
      level.path([[s * 0.3, db(-19)], [cloud, db(-8.5)], [cloud + muffle, db(-13)], [s + 1, db(-14)], [s + 6, db(-18)]]);
      colour([[s * 0.3, 320], [cloud, 1500], [cloud + muffle, 300], [s + 6, 260]]);
    },
    /** Out of the cloud: the veil lifts while the place opens underneath. */
    land(seconds) {
      colour([[seconds * 0.35, 1300], [seconds, 700]]);
      calm(seconds);
    },
    /** Lifting off: one breath of air, dark again by the time the planet is small. */
    leave() {
      blow();
      level.path([[0.9, db(-14)], [2.6, db(-24)], [4.2, 0]]);
      colour([[0.9, 900], [3.6, 140]]);
      clearTimeout(idle);
      idle = setTimeout(() => calm(0.5), 4300);
    },
    hush: calm,
    /** The only designed sound that says anything: you have arrived. */
    tone() {
      const t = ctx.currentTime + 0.05;
      for (const [f, g, pan, d] of [[293.66, 1, -0.2, 2.6], [440, 0.5, 0.25, 2.1], [587.33, 0.16, 0, 1.4]]) {
        const osc = new OscillatorNode(ctx, { frequency: f }), amp = new GainNode(ctx, { gain: 0 }), side = new StereoPannerNode(ctx, { pan });
        osc.connect(amp).connect(side).connect(output);
        amp.gain.setValueAtTime(0, t);
        amp.gain.linearRampToValueAtTime(g * db(-31), t + 0.12);
        amp.gain.setTargetAtTime(0, t + 0.12, d / 4);
        osc.start(t); osc.stop(t + d * 2);
        osc.onended = () => side.disconnect();
      }
    },
  };
}
