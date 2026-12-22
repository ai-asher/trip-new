// The Moon of the orbit scene: where it hangs, how the camera frames it, and the flight to it.
// Lengths here are Moon radii, directions are world space, angles are radians.
import * as THREE from '../../vendor/three/three.module.min.js';
import { RAD, clamp, lerp, smooth, smoother, nearestTurn } from './math.js';

export const SITE_SPAN = 24 * RAD;            // extent of moon-tl.webp; keep in step with tools/earth/moon.py
const ANGULAR_RADIUS = 0.26 * RAD * 1.5;      // half as large again as the real one, else it is lost among the stars
const DISTANCE = 1 / Math.sin(ANGULAR_RADIUS);
const TELE = 7 * RAD;                         // field of view of the long lens
const REST_YAW = -4 * RAD;                    // framed a little towards the lit side of the limb
const ARRIVE = 0.16;                          // where the flight ends, above the valley
const FLIGHT_FOV = 36 * RAD;

const X = new THREE.Vector3(), Y = new THREE.Vector3(), N = new THREE.Vector3();
const site = new THREE.Vector3(), look = new THREE.Vector3(), p0 = new THREE.Vector3();

/** lon/lat: selenographic position of the destination, radians. */
export function createMoon(lon, lat, startLon) {
  let rate = 0.5, yaw0 = 0, high = 0.5, lensY = 0, aspect = 1, fov0 = 0.5, restPitch = 0.27;
  const wrap = (a) => a - Math.round(a / (2 * Math.PI)) * 2 * Math.PI;
  const moon = {
    dir: new THREE.Vector3(0, 0, -1),         // from the camera in orbit
    centre: new THREE.Vector3(),              // from the camera, now
    site: new THREE.Vector3(),                // the valley, from the camera, now
    toMoon: new THREE.Matrix3(),              // rows: lon 0, north, east
    yaw: 0, pitch: 0, fov: 0, travel: 0,      // camera attitude; Earth radii flown
    rest: { lon: 0, lat: 0 },
    anchor: startLon,                         // view longitude from which it waits just outside the right edge

    /** Seen from the anchor it waits just outside the right edge. */
    layout({ home, fov, width, height, lensX, lensY: ly, tall }) {
      aspect = width / height; fov0 = fov;
      rate = lerp(0.3, 0.18, tall);           // slow enough to be caught after a flick of the globe
      yaw0 = Math.atan((1 - lensX) * Math.tan(fov / 2) * aspect) + 6 * RAD;
      lensY = ly;
      // Height on the screen, ndc. Tall: in the open sky above the limb. Wide: it sets behind the globe and rises again.
      const top = ly + Math.tan(Math.asin(1 / home)) / Math.tan(fov / 2) * 1.08;
      high = lerp(0.55, clamp(top + 0.2, 0.48, 0.74), tall);
    },
    /** It drifts against the globe like anything far behind it, and passes once per turn, whatever the latitude. */
    hang(view, gaze) {
      this.yawSky = rate * wrap(view.lon - this.anchor + yaw0 / rate);
      const y = high + 0.05 * Math.sin(view.lat);
      const level = Math.atan((y - lensY) * Math.tan(fov0 / 2) * Math.max(Math.cos(this.yawSky), 0.2));
      this.pitchSky = lerp(level, restPitch, gaze);        // under the long lens it stands closer to the limb
      const c = Math.cos(this.pitchSky);
      this.dir.set(Math.sin(this.yawSky) * c, Math.sin(this.pitchSky), -Math.cos(this.yawSky) * c);
      // tidally locked: the near side faces the orbit we look from
      N.copy(this.dir).negate();
      X.set(0, 1, 0).cross(N).normalize(); Y.crossVectors(N, X);
      this.toMoon.set(N.x, N.y, N.z, Y.x, Y.y, Y.z, X.x, X.y, X.z);
      site.copy(N).multiplyScalar(Math.cos(lat) * Math.cos(lon)).addScaledVector(X, Math.cos(lat) * Math.sin(lon)).addScaledVector(Y, Math.sin(lat));
    },
    /** View centre that brings the Moon over the limb, the Earth's edge still in shot. */
    frame(home, ty, view) {
      const r = Math.asin(1 / home) + Math.max((ty + 0.55) * TELE / 2, ANGULAR_RADIUS * 1.8);
      restPitch = Math.sqrt(Math.max(r * r - REST_YAW * REST_YAW, 0));
      this.rest.lon = nearestTurn(this.anchor + (REST_YAW - yaw0) / rate, view.lon);
      this.rest.lat = clamp(view.lat, -35 * RAD, 35 * RAD);
      return this.rest;
    },
    /** gaze 0..1: wide shot to long lens. t 0..1: the flight. tx, ty: where the Moon belongs, ndc. */
    pose(gaze, t, tx, ty) {
      this.centre.copy(this.dir).multiplyScalar(DISTANCE);
      p0.copy(this.centre).add(site);
      this.site.copy(p0);
      this.fov = Math.exp(lerp(Math.log(fov0), Math.log(TELE), gaze));
      this.travel = 0;
      let hold = 1;                           // how much of the off-centre framing is left
      look.copy(this.centre);
      if (t > 0) {
        const far = p0.length(), e = t * t * (2 - t);
        const d = Math.exp(lerp(Math.log(far), Math.log(ARRIVE), e));
        p0.multiplyScalar(1 / far);           // straight down one line, towards the valley
        this.centre.addScaledVector(p0, d - far);
        this.site.copy(p0).multiplyScalar(d);
        const w = smooth(0, 0.55, t);
        look.copy(this.centre).lerp(this.site, w);
        hold = 1 - w;
        this.fov = Math.exp(lerp(Math.log(this.fov), Math.log(FLIGHT_FOV), smooth(0.12, 0.95, t)));
        this.travel = 10 * smoother(clamp(t / 0.5, 0, 1));
      }
      const th = Math.tan(this.fov / 2);
      look.normalize();
      this.yaw = gaze * (Math.atan2(look.x, -look.z) - hold * Math.atan(tx * th * aspect));
      this.pitch = gaze * (Math.asin(clamp(look.y, -1, 1)) - hold * Math.atan(ty * th));
    },
  };
  return moon;
}
