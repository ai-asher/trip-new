// Small camera maths shared by the globe. No allocations in anything called per frame.
export const RAD = Math.PI / 180;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);
export const damp = (tau, dt) => 1 - Math.exp(-dt / tau);
export const nearestTurn = (lon, ref) => lon + Math.round((ref - lon) / (2 * Math.PI)) * 2 * Math.PI;

export function dirFromLonLat(lon, lat, out) {
  const c = Math.cos(lat);
  return out.set(c * Math.cos(lon), Math.sin(lat), -c * Math.sin(lon));
}

/** Rows of the returned matrix are view right / up / outward, so M * earth = world. */
export function setOrbitBasis(m, lon, lat) {
  const cl = Math.cos(lon), sl = Math.sin(lon), cp = Math.cos(lat), sp = Math.sin(lat);
  return m.set(-sl, 0, -cl, -sp * cl, cp, sp * sl, cp * cl, sp, -cp * sl);
}

/** View centre (north up) that puts the ground point lon/lat at the world direction n. */
export function solveView(lon, lat, n, out) {
  const cp = Math.cos(lat), sp = Math.sin(lat);
  const d = Math.asin(clamp(n.x / Math.max(cp, 0.06), -0.97, 0.97));
  out.lon = lon - d;
  out.lat = Math.atan2(sp, cp * Math.cos(d)) - Math.atan2(n.y, n.z);
  return out;
}

/** Monotone cubic through (x, y): one unbroken speed curve, no overshoot. */
export function monotone(xs, ys, startSlope) {
  const n = xs.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = startSlope ?? d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i]);
  return (x) => {
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = clamp((x - xs[i]) / h, 0, 1), t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}
