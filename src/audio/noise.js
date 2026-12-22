// Raw material for the ambience beds, rendered once. Runs as a module worker, or inline as a fallback.
const RATE = 44100;
const rand = (a, b) => a + Math.random() * (b - a);
const randLog = (a, b) => a * Math.pow(b / a, Math.random());

/** Stereo loop; `fill(data, n)` writes n samples, whose tail is folded over the start so it repeats cleanly. */
function loop(seconds, fill) {
  const n = Math.floor(seconds * RATE), x = Math.floor(0.25 * RATE);
  return [0, 1].map(() => {
    const tmp = new Float32Array(n + x);
    fill(tmp, n + x);
    const out = tmp.slice(0, n);
    for (let i = 0; i < x; i++) out[i] = tmp[i] * Math.sqrt(i / x) + tmp[n + i] * Math.sqrt(1 - i / x);
    const dc = out.reduce((a, v) => a + v, 0) / n;
    return out.map((v) => v - dc);
  });
}

function white(d, n) { for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; }

function pink(d, n) { // Paul Kellet's economy filter
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    a = 0.99765 * a + w * 0.0990460; b = 0.96300 * b + w * 0.2965164; c = 0.57000 * c + w * 1.0526913;
    d[i] = (a + b + c + w * 0.1848) * 0.16;
  }
}

function brown(d, n) {
  let a = 0;
  for (let i = 0; i < n; i++) { a = 0.996 * a + (Math.random() * 2 - 1) * 0.089; d[i] = a * 0.22; }
}

/** Running water: hundreds of small air bubbles, each a decaying sine whose pitch rises as it closes. */
function bubbles(d, n) {
  const count = Math.floor((n / RATE) * 46);
  for (let k = 0; k < count; k++) {
    const f = randLog(380, 2600), tau = rand(4, 14) / f, amp = Math.pow(Math.random(), 2.2) * 0.32 * Math.sqrt(500 / f);
    const rise = rand(0.02, 0.22) / tau, len = Math.floor(tau * 7 * RATE);
    const at = Math.floor(Math.random() * Math.max(1, n - len));
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / RATE;
      ph += (2 * Math.PI * f * (1 + rise * t)) / RATE;
      d[at + i] += Math.sin(ph) * amp * Math.exp(-t / tau) * Math.min(1, t * 1500);
    }
  }
}

/** Impulse response of open air: a dark, short diffuse tail. */
function air() {
  const n = Math.floor(RATE * 2.2);
  return [0, 1].map(() => {
    const d = new Float32Array(n);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      lp += ((Math.random() * 2 - 1) - lp) * (0.7 - 0.55 * t);
      d[i] = lp * Math.exp(-t * 6) * Math.min(1, i / 300);
    }
    return d;
  });
}

/** One second of cricket: four wing strokes, then rest. Drives a gain, played back at the insect's tempo. */
function chirp() {
  const d = new Float32Array(RATE);
  [0, 0.085, 0.17, 0.255].forEach((at, i) => {
    const n = Math.floor(0.062 * RATE), o = Math.floor((at + 0.05) * RATE);
    for (let j = 0; j < n; j++) d[o + j] = Math.pow(Math.sin((Math.PI * j) / n), 1.4) * (0.55 + 0.15 * i);
  });
  return [d];
}

export function renderMaterial() {
  return {
    rate: RATE,
    tracks: {
      white: loop(7.3, white), pink: loop(13.1, pink), brown: loop(11.7, brown),
      bubbles: loop(9.7, bubbles), air: air(), chirp: chirp(),
    },
  };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = () => {
    const out = renderMaterial();
    self.postMessage(out, Object.values(out.tracks).flat().map((d) => d.buffer));
  };
}
