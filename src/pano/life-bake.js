// CPU-side preparation for living scenes: noise, wave spectrum and caustics (once per session), and the
// per-place hint maps rasterised from the recipe's marks. Runs as a module worker, or inline as a fallback.

export const HINT_W = 512, HINT_H = 256;
const RAD = Math.PI / 180;

function rng(seed) { // mulberry32: the same visit always gets the same sea
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable 3D gradient noise, 48^3, four independent channels, each two octaves. */
function noise3D() {
  const N = 48, out = new Uint8Array(N * N * N * 4), rand = rng(11);
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const layer = (P) => {
    const g = new Float32Array(P * P * P * 3);
    for (let i = 0; i < g.length; i += 3) {
      const z = rand() * 2 - 1, a = rand() * 2 * Math.PI, r = Math.sqrt(1 - z * z);
      g[i] = r * Math.cos(a); g[i + 1] = r * Math.sin(a); g[i + 2] = z;
    }
    const k = P / N;
    const cell = Array.from({ length: N }, (_, i) => { const f = i * k, c = Math.floor(f); return [c, (c + 1) % P, f - c, fade(f - c)]; });
    return (x, y, z) => {
      const [x0, x1, fx, u] = cell[x], [y0, y1, fy, v] = cell[y], [z0, z1, fz, w] = cell[z];
      const d = (ix, iy, iz, dx, dy, dz) => { const i = (iz * P * P + iy * P + ix) * 3; return g[i] * dx + g[i + 1] * dy + g[i + 2] * dz; };
      const mix = (a, b, t) => a + (b - a) * t;
      return mix(
        mix(mix(d(x0, y0, z0, fx, fy, fz), d(x1, y0, z0, fx - 1, fy, fz), u), mix(d(x0, y1, z0, fx, fy - 1, fz), d(x1, y1, z0, fx - 1, fy - 1, fz), u), v),
        mix(mix(d(x0, y0, z1, fx, fy, fz - 1), d(x1, y0, z1, fx - 1, fy, fz - 1), u), mix(d(x0, y1, z1, fx, fy - 1, fz - 1), d(x1, y1, z1, fx - 1, fy - 1, fz - 1), u), v), w);
    };
  };
  for (let c = 0; c < 4; c++) {
    const a = layer(6), b = layer(12);
    let i = c;
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, i += 4) {
      out[i] = Math.max(0, Math.min(255, 127.5 + 150 * (a(x, y, z) + 0.5 * b(x, y, z))));
    }
  }
  return { size: N, data: out };
}

/** One tile of water: RG = slope, B = height, A = caustic focus of that same surface. Integer wave numbers, so it tiles. */
function waves() {
  const N = 256, rand = rng(5), modes = [];
  for (let i = 0; i < 90; i++) {
    const k = 2 + 30 * Math.pow(rand(), 1.8), a = (rand() - 0.5) * 2.7; // spread about +x
    const kx = Math.round(k * Math.cos(a)), ky = Math.round(k * Math.sin(a));
    const m = Math.hypot(kx, ky);
    if (m < 1.5) continue;
    modes.push([kx, ky, rand() * 2 * Math.PI, Math.pow(m, -1.35)]);
  }
  const h = new Float32Array(N * N), sx = new Float32Array(N * N), sy = new Float32Array(N * N);
  const tab = Float32Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * i) / N));
  for (const [kx, ky, ph, amp] of modes) {
    const p0 = Math.round((ph / (2 * Math.PI)) * N);
    for (let y = 0, i = 0; y < N; y++) for (let x = 0; x < N; x++, i++) {
      const p = kx * x + ky * y + p0;
      h[i] += amp * tab[p & 255];
      const c = amp * tab[(p + 64) & 255];
      sx[i] += c * kx; sy[i] += c * ky;
    }
  }
  const rms = (a) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  const sr = Math.hypot(rms(sx), rms(sy)), hr = rms(h);
  // Caustics: let parallel light through the surface and count where it lands.
  const light = new Float32Array(N * N), focus = 2.2 / sr;
  const S = 3;
  for (let y = 0; y < N * S; y++) for (let x = 0; x < N * S; x++) {
    const i = Math.floor(y / S) * N + Math.floor(x / S), j = Math.floor(y / S) * N + ((Math.floor(x / S) + 1) & 255), l = ((Math.floor(y / S) + 1) & 255) * N + Math.floor(x / S);
    const fx = (x % S) / S, fy = (y % S) / S;
    const gx = sx[i] + (sx[j] - sx[i]) * fx + (sx[l] - sx[i]) * fy, gy = sy[i] + (sy[j] - sy[i]) * fx + (sy[l] - sy[i]) * fy;
    const px = x / S - gx * focus * 2.4, py = y / S - gy * focus * 2.4;
    const ix = Math.floor(px), iy = Math.floor(py), u = px - ix, v = py - iy;
    light[(iy & 255) * N + (ix & 255)] += (1 - u) * (1 - v); light[(iy & 255) * N + ((ix + 1) & 255)] += u * (1 - v);
    light[((iy + 1) & 255) * N + (ix & 255)] += (1 - u) * v; light[((iy + 1) & 255) * N + ((ix + 1) & 255)] += u * v;
  }
  const data = new Uint8Array(N * N * 4), q = (v) => Math.max(0, Math.min(255, Math.round(v)));
  for (let i = 0; i < N * N; i++) {
    data[i * 4] = q(127.5 + (sx[i] / sr) * 36);
    data[i * 4 + 1] = q(127.5 + (sy[i] / sr) * 36);
    data[i * 4 + 2] = q(127.5 + (h[i] / hr) * 40);
    data[i * 4 + 3] = q(Math.sqrt(light[i] / (S * S)) * 110);
  }
  return { size: N, data };
}

export const renderCommon = () => ({ noise: noise3D(), waves: waves() });

// ── Hint maps ─────────────────────────────────────────

const angDist = (y1, p1, y2, p2) => { // small-angle metric in degrees, good enough for painting
  const dy = ((y1 - y2 + 540) % 360) - 180;
  return [dy * Math.cos(((p1 + p2) / 2) * RAD), p1 - p2];
};

/** Visit every texel near a mark: fn(index, distance / width, tangentEast, tangentNorth). */
function paint(mark, reach, fn) {
  const pts = mark.path.length > 1 ? mark.path : [mark.path[0], mark.path[0]];
  const half = mark.width / 2, r = half * reach;
  const best = new Map();
  for (let s = 0; s < pts.length - 1; s++) {
    const [ay, ap] = pts[s], [by, bp] = pts[s + 1];
    const mid = (ap + bp) / 2, cosM = Math.max(0.05, Math.cos(mid * RAD));
    let dy = ((by - ay + 540) % 360) - 180;
    const ex = dy * cosM, ey = bp - ap, len2 = ex * ex + ey * ey, len = Math.sqrt(len2);
    const v0 = Math.max(0, Math.floor(((90 - Math.max(ap, bp) - r) / 180) * HINT_H)), v1 = Math.min(HINT_H - 1, Math.ceil(((90 - Math.min(ap, bp) + r) / 180) * HINT_H));
    for (let v = v0; v <= v1; v++) {
      const pitch = 90 - ((v + 0.5) / HINT_H) * 180, cosP = Math.max(0.03, Math.cos(pitch * RAD));
      const spanY = Math.min(180, Math.abs(dy) / 2 + r / cosP), midY = ay + dy / 2;
      const u0 = Math.floor(((midY - spanY) / 360) * HINT_W), u1 = Math.ceil(((midY + spanY) / 360) * HINT_W);
      for (let uu = u0; uu <= Math.min(u1, u0 + HINT_W - 1); uu++) {
        const u = ((uu % HINT_W) + HINT_W) % HINT_W, yaw = ((u + 0.5) / HINT_W) * 360;
        const [qx, qy] = angDist(yaw, pitch, ay, ap);
        const t = len2 > 1e-6 ? Math.max(0, Math.min(1, (qx * ex + qy * ey) / len2)) : 0;
        const d = Math.hypot(qx - ex * t, qy - ey * t) / half;
        if (d > reach) continue;
        const i = v * HINT_W + u, old = best.get(i);
        if (!old || d < old[0]) best.set(i, [d, len > 1e-3 ? ex / len : 0, len > 1e-3 ? ey / len : 0]);
      }
    }
  }
  best.forEach(([d, tx, ty], i) => fn(i, d, tx, ty));
}

const soft = (d) => { const t = Math.max(0, Math.min(1, (1.25 - d) / 0.85)); return t * t * (3 - 2 * t); };

/**
 * a: RGBA float = flow east, flow north (rad/s), mist, drift.  b: RGBA8 = stillness, cloud sea, aurora, 0
 * water: Uint8Array HINT_W x HINT_H, or null.
 */
export function renderHints(recipe, water) {
  const n = HINT_W * HINT_H, a = new Float32Array(n * 4), b = new Uint8Array(n * 4);
  const area = (list, out, stride, at, scale) => list?.forEach((m) => paint(m, 1.25, (i, d) => {
    out[i * stride + at] = Math.max(out[i * stride + at], soft(d) * m.strength * scale);
  }));
  area(recipe.still, b, 4, 0, 255);
  area(recipe.clouds?.below, b, 4, 1, 255);
  area(recipe.aurora?.at, b, 4, 2, 255);
  area(recipe.mist?.at, a, 4, 2, 1);
  area(recipe.drift?.at, a, 4, 3, 1);
  if (recipe.stream?.flow.length) solveFlow(recipe.stream.flow, water, a);
  return { w: HINT_W, h: HINT_H, a, b };
}

function solveFlow(strokes, water, out) {
  const n = HINT_W * HINT_H, W = HINT_W;
  let vx = new Float32Array(n), vy = new Float32Array(n);
  const sum = new Float32Array(n);
  for (const m of strokes) {
    paint(m, 4, (i, d, tx, ty) => {
      const w = Math.exp(-d * d * 1.6) + 2e-3 / (1 + d * d * d);
      vx[i] += tx * m.speed * w; vy[i] += ty * m.speed * w; sum[i] += w;
    });
  }
  for (let i = 0; i < n; i++) if (sum[i] > 0) {
    const f = Math.max(0, Math.min(1, (sum[i] - 0.0015) / 0.03)); // no strokes nearby, no flow
    vx[i] *= f / sum[i]; vy[i] *= f / sum[i];
  }

  // Bend around obstacles: near a bank remove the part of the velocity that points into it, then relax.
  if (water) {
    let m = Float32Array.from(water, (v) => v / 255);
    for (let pass = 0; pass < 2; pass++) { // widen the banks a little
      const s = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const u = i % W, l = i - u + ((u + W - 1) % W), r = i - u + ((u + 1) % W), t = i >= W ? i - W : i, d = i < n - W ? i + W : i;
        s[i] = (m[i] * 2 + m[l] + m[r] + m[t] + m[d]) / 6;
      }
      m = s;
    }
    const cos = Float32Array.from({ length: HINT_H }, (_, v) => Math.max(0.05, Math.cos((90 - ((v + 0.5) / HINT_H) * 180) * RAD)));
    for (let it = 0; it < 24; it++) {
      const nx = new Float32Array(n), ny = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        if (sum[i] === 0) continue;
        const u = i % W, l = i - u + ((u + W - 1) % W), r = i - u + ((u + 1) % W), t = i >= W ? i - W : i, d = i < n - W ? i + W : i;
        const wl = m[l] * (sum[l] > 0), wr = m[r] * (sum[r] > 0), wt = m[t] * (sum[t] > 0), wd = m[d] * (sum[d] > 0), w0 = 4;
        const ws = w0 + wl + wr + wt + wd;
        let x = (vx[i] * w0 + vx[l] * wl + vx[r] * wr + vx[t] * wt + vx[d] * wd) / ws;
        let y = (vy[i] * w0 + vy[l] * wl + vy[r] * wr + vy[t] * wt + vy[d] * wd) / ws;
        const gx = (m[r] - m[l]) / cos[(i / W) | 0], gy = m[t] - m[d], g = Math.hypot(gx, gy);
        if (g > 0.02) {
          const ux = gx / g, uy = gy / g, into = x * ux + y * uy, k = Math.min(1, g * 2.5);
          if (into < 0) {
            const before = Math.hypot(x, y);
            x -= ux * into * k; y -= uy * into * k;
            const after = Math.hypot(x, y);
            if (after > 1e-4) { const keep = Math.min(1.6, (0.55 * before + 0.45 * after) / after); x *= keep; y *= keep; } // squeezed water keeps its pace
          }
        }
        nx[i] = x; ny[i] = y;
      }
      vx = nx; vy = ny;
    }
  }
  for (let i = 0; i < n; i++) { out[i * 4] = vx[i] * RAD; out[i * 4 + 1] = vy[i] * RAD; }
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) {
  self.onmessage = ({ data: { id, job, recipe, water } }) => {
    try {
      const r = job === 'common' ? renderCommon() : renderHints(recipe, water);
      self.postMessage({ id, r }, job === 'common' ? [r.noise.data.buffer, r.waves.data.buffer] : [r.a.buffer, r.b.buffer]);
    } catch (err) { self.postMessage({ id, error: String(err) }); }
  };
}
