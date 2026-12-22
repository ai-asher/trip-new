// Minimal quaternion helpers, [x, y, z, w]. World: +y up, yaw 0 looks along -z, yaw grows to the right.
export const DEG = Math.PI / 180;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const smoother = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };

export const qAxis = (x, y, z, a) => { const s = Math.sin(a / 2); return [x * s, y * s, z * s, Math.cos(a / 2)]; };
export const qMul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export function qSlerp(a, b, t) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const sign = dot < 0 ? -1 : 1;
  dot = Math.min(1, dot * sign);
  let ka = 1 - t, kb = t;
  if (dot < 0.9995) {
    const th = Math.acos(dot), s = Math.sin(th);
    ka = Math.sin((1 - t) * th) / s;
    kb = Math.sin(t * th) / s;
  }
  const q = a.map((v, i) => v * ka + b[i] * kb * sign);
  const n = Math.hypot(...q);
  return q.map((v) => v / n);
}
/** Column-major 3x3 for gl.uniformMatrix3fv. */
export function qMat3([x, y, z, w], out) {
  out[0] = 1 - 2 * (y * y + z * z); out[1] = 2 * (x * y + w * z); out[2] = 2 * (x * z - w * y);
  out[3] = 2 * (x * y - w * z); out[4] = 1 - 2 * (x * x + z * z); out[5] = 2 * (y * z + w * x);
  out[6] = 2 * (x * z + w * y); out[7] = 2 * (y * z - w * x); out[8] = 1 - 2 * (x * x + y * y);
  return out;
}
export const qFromYawPitch = (yaw, pitch) => qMul(qAxis(0, 1, 0, -yaw), qAxis(1, 0, 0, pitch));

/** Heading and pitch of a camera orientation; the heading stays stable looking straight up or down. */
export function yawPitchOf(q) {
  const m = qMat3(q, new Array(9));
  const f = [-m[6], -m[7], -m[8]], up = [m[3], m[4], m[5]];
  const hx = f[0] - up[0] * f[1], hz = f[2] - up[2] * f[1];
  return { yaw: Math.atan2(hx, -hz), pitch: Math.asin(clamp(f[1], -1, 1)) };
}

const Q_CAMERA = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]; // the camera looks out of the back of the phone
/** DeviceOrientation angles (degrees) to a camera orientation. */
export function qFromDevice(alpha, beta, gamma, screenAngle) {
  const e = qMul(qMul(qAxis(0, 1, 0, alpha * DEG), qAxis(1, 0, 0, beta * DEG)), qAxis(0, 0, 1, -gamma * DEG));
  return qMul(qMul(e, Q_CAMERA), qAxis(0, 0, 1, -screenAngle * DEG));
}
