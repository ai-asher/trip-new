// Orbital Earth: the opening shot, living points of light, and the descent.
// Interface: CONTRACT.md + docs/V2.md. Shaders live in ./globe/shaders.js.
import * as THREE from '../vendor/three/three.module.min.js';
import * as S from './globe/shaders.js';
import { createMoon, SITE_SPAN } from './globe/moon.js';
import { loadTexture, solidTexture, noiseTexture, loadStars, uploadInStrips } from './globe/assets.js';
import {
  RAD, clamp, lerp, smooth, smoother, damp, nearestTurn, dirFromLonLat, setOrbitBasis, solveView, monotone,
} from './globe/math.js';

const BASE = new URL('../assets/earth/', import.meta.url).href;
const FOV = 30;
const HOME = { lon: 114, lat: 9 };           // Asia above, open water where the sun strikes
const ALT_END = 0.0023;                      // last altitude of the descent, Earth radii
const MIN_ALT = 0.55;
const IDLE_RESUME = 5;                       // seconds
const SPIN = 0.016;                          // rad/s
const OPENING = { full: 3.4, short: 1.1, none: 0.35 };
// Where each cue falls in the full shot, as a fraction of its length
const CUES = [['limb', 0.04], ['sunrise', 0.24], ['reveal', 0.50], ['settled', 1]];

/**
 * Where to slide the procedural cloud field so that one modest cloud hangs exactly over the
 * destination, with open air around it. Mirrors tops() in the shader; same answer every visit.
 */
function deckOffset(noise) {
  // GLSL mat2 is column-major: (a, b, -b, a) * (x, y) = (a x - b y, b x + a y)
  const turned = (x, y, a, b, k, o) => noise((a * x - b * y) * k + o, (b * x + a * y) * k + o);
  const top = (x, y) => (turned(x, y, 0.966, 0.259, 14, 0.41) * 0.46 + turned(x, y, 0.799, 0.602, 74, 0.77) * 0.34 + 0.10 - 0.48) * 3.4;
  let best = -1e9, bx = 0, by = 0;
  for (let i = 1; i < 6000; i++) {
    const x = (i * 0.754877) % 1, y = (i * 0.569840) % 1;
    const c = top(x, y);
    if (c < 0.8) continue;
    let near = 0, far = 0;
    for (let k = 0; k < 6; k++) {
      const s = Math.sin(k * 1.0472), o = Math.cos(k * 1.0472);
      near += Math.min(top(x + o * 0.0014, y + s * 0.0014), 1); far += Math.max(top(x + o * 0.0055, y + s * 0.0055), -0.4);
    }
    const score = near * 1.4 - far;
    if (score > best) { best = score; bx = x; by = y; }
  }
  return new THREE.Vector2(bx, by);
}

export async function createGlobe(container, places, options = {}) {
  const { onSelect, onHover, onReady, onInteract, onCue } = options;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = options.coarse ?? matchMedia('(pointer: coarse)').matches;

  // ------------------------------------------------------------------ renderer
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none;'
    + 'user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;cursor:grab';
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;   // shaders encode sRGB themselves
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const lateScene = new THREE.Scene();       // holds the descent shader until it has compiled
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.0001, 50);
  camera.matrixAutoUpdate = false;
  scene.matrixAutoUpdate = false;
  const maxAniso = Math.min(coarse ? 4 : 8, renderer.capabilities.getMaxAnisotropy());

  // three polls compiling materials on a timer and throws if they are disposed meanwhile: dispose() waits.
  let compiling = Promise.resolve();
  const compile = (...args) => {
    const done = renderer.compileAsync(...args);
    compiling = Promise.allSettled([compiling, done]);
    return done;
  };

  // ------------------------------------------------------------------ uniforms
  const val = (value) => ({ value });
  const u = {
    cam: val(new THREE.Vector3(0, 0, 4)), right: val(new THREE.Vector3()), up: val(new THREE.Vector3()),
    fwd: val(new THREE.Vector3()), shift: val(new THREE.Vector2()), sun: val(new THREE.Vector3(0, 0, -1)),
    fromEarth: val(new THREE.Matrix3()), toEarth: val(new THREE.Matrix3()),
    fromSky: val(new THREE.Matrix3()), toSky: val(new THREE.Matrix3()), viewProj: val(new THREE.Matrix4()),
    time: val(0), fade: val(0), dpr: val(1), noise: val(noiseTexture()), aspect: val(1), sky: val(0),
  };
  const tex = {
    tDay: val(solidTexture(10, 22, 46)), tNight: val(solidTexture(0, 0, 0)), tClouds: val(solidTexture(0, 0, 0)),
    tRelief: val(solidTexture(128, 0, 128)), tMilky: val(solidTexture(0, 0, 0)),
    tRegA: val(solidTexture(0, 0, 0)), tRegB: val(solidTexture(0, 0, 0)),
    tMoon: val(solidTexture(170, 168, 164)), tMoonRelief: val(solidTexture(128, 128, 128)),
    tSite: val(solidTexture(170, 168, 164)), tSiteRelief: val(solidTexture(128, 128, 128)),
  };

  const material = (vert, frag, uniforms, blending, defines = {}) => {
    const m = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, vertexShader: vert, fragmentShader: frag, uniforms, defines,
      depthTest: false, depthWrite: false, transparent: blending !== THREE.NoBlending, blending,
    });
    if (blending === THREE.CustomBlending) {   // premultiplied over
      m.blendSrc = THREE.OneFactor;
      m.blendDst = THREE.OneMinusSrcAlphaFactor;
    }
    return m;
  };
  const add = (Ctor, geometry, mat, order, to = scene) => {
    const o = new Ctor(geometry, mat);
    o.frustumCulled = false; o.matrixAutoUpdate = false; o.renderOrder = order;
    to.add(o);
    return o;
  };
  const OVER = THREE.CustomBlending;

  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

  const sky = add(THREE.Mesh, tri, material(S.FULLSCREEN_VERT, S.SKY_FRAG, {
    uRight: u.right, uUp: u.up, uFwd: u.fwd, uToSky: u.toSky, tMilky: tex.tMilky, uFade: u.fade, uSky: u.sky,
  }, THREE.NoBlending), 0);

  const starGeo = new THREE.BufferGeometry();
  const stars = add(THREE.Points, starGeo, material(S.STAR_VERT, S.STAR_FRAG, {
    uViewProj: u.viewProj, uFromSky: u.fromSky, uDpr: u.dpr, uFade: u.fade,
  }, OVER), 1);
  stars.visible = false;

  const planetU = {
    uCam: u.cam, uRight: u.right, uUp: u.up, uFwd: u.fwd, uShift: u.shift, uSun: u.sun, uToEarth: u.toEarth,
    uPixel: val(0.001), uDrift: val(0.6), uDetail: val(0), uExposure: val(0), uTime: u.time,
    uPlaceE: val(new THREE.Vector3(1, 0, 0)), uPlaceEast: val(new THREE.Vector3(0, 0, -1)),
    uPlaceNorth: val(new THREE.Vector3(0, 1, 0)), uDeck: val(0), uFrame: val(0), uDeckAt: val(deckOffset(u.noise.value.userData.sample)), uNight: val(1),
    uRegion: val(new THREE.Vector4(0, 0, 1, 0)), uRegionMix: val(new THREE.Vector2(0, 0)),
    tDay: tex.tDay, tNight: tex.tNight, tClouds: tex.tClouds, tRelief: tex.tRelief, tNoise: u.noise,
    tRegA: tex.tRegA, tRegB: tex.tRegB,
  };
  const base = { STEPS: coarse ? 6 : 12, ...(coarse ? {} : { RICH: 1 }) };
  const planet = add(THREE.Mesh, tri, material(S.FULLSCREEN_VERT, S.PLANET_FRAG, planetU, OVER, base), 2);
  // The descent adds a volumetric cloud deck; orbit never pays for it.
  const planetDive = add(THREE.Mesh, tri, material(S.FULLSCREEN_VERT, S.PLANET_FRAG, planetU, OVER,
    { ...base, STEPS: coarse ? 6 : 10, DIVE: 1, CLOUD_STEPS: coarse ? 11 : 26 }), 2, lateScene);

  planetDive.visible = false;
  const armDescent = () => { if (planetDive.parent !== scene) scene.add(planetDive); };

  /** Draw one pixel with the descent shader so the driver finishes building it before it is needed. */
  function warmDescent() {
    armDescent();
    if (dive > 0 || lost) return;
    planetDive.visible = true; planet.visible = false;
    renderer.setScissorTest(true); renderer.setScissor(0, 0, 1, 1);
    renderer.render(scene, camera);
    renderer.setScissorTest(false);
    planetDive.visible = false; planet.visible = true;
  }

  // ------------------------------------------------------------------ places
  const count = places.length;
  const index = new Map(places.map((p, i) => [p.id, i]));
  const placePos = new Float32Array(count * 3);
  const placeState = new Float32Array(count * 4);   // phase, highlight, birth, visited
  const visited = new Uint8Array(count);
  const screen = new Float32Array(count * 3);       // x, y (css px), facing
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), nrm = new THREE.Vector3();
  const aim = { lon: 0, lat: 0 };
  // A place with `body: 'moon'` has lunar coordinates: its ember burns on the Moon, not here.
  const away = places.map((p) => !!p.body && p.body !== 'earth');
  const lunar = away.indexOf(true);
  const moon = lunar < 0 ? null : createMoon(places[lunar].lon * RAD, places[lunar].lat * RAD, HOME.lon * RAD);
  /** At a pole every longitude is the same place: keep the heading we have rather than spin to it. */
  const lonOf = (i) => (Math.abs(places[i].lat) > 88 ? view.lon : places[i].lon * RAD);
  places.forEach((p, i) => {
    dirFromLonLat(p.lon * RAD, p.lat * RAD, tmp).multiplyScalar(1.002).toArray(placePos, i * 3);
    placeState[i * 4] = (i * 0.61803) % 1;
  });
  const placeGeo = new THREE.BufferGeometry();
  placeGeo.setAttribute('position', new THREE.BufferAttribute(placePos, 3));
  const stateAttr = new THREE.BufferAttribute(placeState, 4).setUsage(THREE.DynamicDrawUsage);
  placeGeo.setAttribute('aState', stateAttr);
  const placeU = {
    uViewProj: u.viewProj, uFromEarth: u.fromEarth, uCam: u.cam, uTime: u.time, uDpr: u.dpr,
    uScale: val(1), uFade: val(1), uFocusAny: val(0),
  };
  const points = add(THREE.Points, placeGeo, material(S.PLACE_VERT, S.PLACE_FRAG, placeU, OVER), 5);

  const moonU = {
    uRight: u.right, uUp: u.up, uFwd: u.fwd, uShift: u.shift, uSun: u.sun, uDpr: u.dpr, uFade: u.fade, uTime: u.time,
    uPixel: planetU.uPixel, uCentre: val(new THREE.Vector3()), uSite: val(new THREE.Vector3()), uToMoon: val(new THREE.Matrix3()),
    uBox: val(new THREE.Vector4(0, 0, 1, 1)), uEmber: val(new THREE.Vector3()), uSiteMix: val(0), uSiteMap: val(new THREE.Vector3()),
    tMoon: tex.tMoon, tMoonRelief: tex.tMoonRelief, tSite: tex.tSite, tSiteRelief: tex.tSiteRelief,
  };
  let moonMesh = null;
  if (moon) {
    moonU.uSiteMap.value.set(places[lunar].lon * RAD, places[lunar].lat * RAD, SITE_SPAN);
    const quad = new THREE.BufferGeometry();
    quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    quad.setIndex([0, 1, 2, 0, 2, 3]);
    moonMesh = add(THREE.Mesh, quad, material(S.MOON_VERT, S.MOON_FRAG, moonU, OVER), 1.5);   // behind the Earth
  }
  const moonDisc = { x: 0, y: 0, r: 0 };        // css px

  const beaconGeo = new THREE.BufferGeometry();
  beaconGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1]), 3));
  beaconGeo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const beaconU = {
    uViewProj: u.viewProj, uCam: u.cam, uTime: u.time, uPos: val(new THREE.Vector3(0, 0, 1)),
    uEastW: val(new THREE.Vector3(1, 0, 0)), uNorthW: val(new THREE.Vector3(0, 1, 0)), uRing: val(0.1),
    uHeight: val(0.3), uPxWorld: val(0.001), uAlpha: val(0), uPulse: val(0),
  };
  const beacon = add(THREE.Mesh, beaconGeo, material(S.BEACON_VERT, S.BEACON_FRAG, beaconU, OVER), 4);
  beacon.material.side = THREE.DoubleSide;
  beacon.visible = false;

  const ARC_SEGMENTS = 72, arcXY = new Float32Array((ARC_SEGMENTS + 1) * 4), arcIdx = [];
  for (let i = 0; i <= ARC_SEGMENTS; i++) {
    arcXY.set([i / ARC_SEGMENTS, -1, i / ARC_SEGMENTS, 1], i * 4);
    if (i < ARC_SEGMENTS) arcIdx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const arcGeo = new THREE.BufferGeometry();
  arcGeo.setAttribute('position', new THREE.BufferAttribute(arcXY, 2));
  arcGeo.setIndex(arcIdx);
  arcGeo.boundingSphere = new THREE.Sphere();   // never culled; spares three a pointless estimate
  const arcU = {
    uViewProj: u.viewProj, uFromEarth: u.fromEarth, uCam: u.cam, uA: val(new THREE.Vector3(1, 0, 0)),
    uB: val(new THREE.Vector3(0, 1, 0)), uAngle: val(1), uLift: val(0.05), uPxWorld: beaconU.uPxWorld,
    uHead: val(0), uAlpha: val(0),
  };
  const arc = add(THREE.Mesh, arcGeo, material(S.ARC_VERT, S.ARC_FRAG, arcU, OVER), 3);
  arc.material.side = THREE.DoubleSide;
  arc.visible = false;

  const sunU = { uSunNdc: val(new THREE.Vector2()), uAspect: u.aspect, uGlare: val(0), uDisc: val(1), uTint: val(new THREE.Color(1, 0.8, 0.55)) };
  const sunMat = material(S.FULLSCREEN_VERT, S.SUN_FRAG, sunU, OVER);
  sunMat.blendDst = THREE.OneMinusSrcColorFactor;           // screen
  const sunGlare = add(THREE.Mesh, tri, sunMat, 6);
  sunGlare.visible = false;

  const veilU = { tNoise: u.noise, uCover: val(0), uFall: val(0), uAspect: u.aspect, uPlain: val(0), uInk: val(0) };
  const veil = add(THREE.Mesh, tri, material(S.FULLSCREEN_VERT, S.VEIL_FRAG, veilU, OVER), 7);
  veil.visible = false;

  // ------------------------------------------------------------------ state
  const view = { lon: HOME.lon * RAD, lat: HOME.lat * RAD, dist: 4, distGoal: 4, vLon: 0, vLat: 0 };
  const lens = { x: 0, y: 0 };                 // where the Earth's centre sits, ndc (y up)
  const offset = { x: null, y: null };         // setFocusOffset, css sense (y down)
  const sunFinal = new THREE.Vector3(), sunSide = { x: -1, y: 0, alpha: 2 };
  let home = 4, width = 1, height = 1, quality = 1, diveRes = 1;
  let active = true, disposed = false, lost = false, raf = 0, last = 0, clock = 0, idleSince = 0;
  let spin = 0, lastTouch = -1e3;
  let focused = -1, hovered = -1, beaconIndex = -1, beaconLevel = 0, focusAny = 0, birth = 0, focusGoal = null;
  let arcFrom = -1, arcAge = 9, lastFocus = -1;
  let tween = null;                            // { t, dur, step(k), done() }
  let dive = 0, diveIndex = -1, plainDive = false, diveKind = 'full', skipping = 0, queued = null;
  let leaving = false;                          // the running dive goes to the Moon
  let anchored = false;                         // the Moon's place in the sky is settled
  let gaze = 0, gazing = false;                 // 1: the long lens is on the Moon
  let altitudeAt = null;                       // s -> ln(altitude)
  const from = { lat: 0, lon: 0, dist: 4 };
  // opening shot
  const opening = { t: 0, dur: OPENING.full, kind: 'full', cue: 0, start: 0, rate: 1, finish: null, on: true, free: false };
  const opened = new Promise((r) => { opening.finish = r; });
  let dayReady = false;

  // ------------------------------------------------------------------ composition
  function applySize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    const resized = w !== width || h !== height;
    width = w; height = h;
    const budget = Math.sqrt((coarse ? 2.6e6 : 8.3e6) / (w * h));
    const dpr = Math.max(0.7, Math.min(window.devicePixelRatio || 1, 2, budget) * quality * diveRes);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    u.dpr.value = dpr;
    const aspect = u.aspect.value = w / h;
    if (resized) {
      const prevHome = home;
      // wide: Earth low and right of centre, upper left left to the sky.
      // tall: a great cropped disc rising from the bottom edge, as from a low window.
      const tall = 1 - smooth(0.72, 1.15, aspect);
      const fill = lerp(Math.min(0.96, 0.80 * aspect), 1.30 * aspect, tall);   // disc radius / half-height
      lens.x = lerp(0.27 * smooth(1.0, 1.5, aspect), 0.10, tall);
      lens.y = lerp(-0.20, -0.44, tall);
      const ang = lerp(157, 118, tall) * RAD;                                   // where on the limb the sun rises
      sunSide.x = Math.cos(ang); sunSide.y = Math.sin(ang);
      sunSide.alpha = lerp(123, 116, tall) * RAD;                               // final angle from the view axis
      sunDirection(sunSide.alpha, sunFinal);
      home = 1 / Math.sin(Math.atan(fill * Math.tan(FOV * RAD / 2)));
      moon?.layout({ home, fov: FOV * RAD, width: w, height: h, lensX: lens.x, lensY: lens.y, tall });
      const k = home / prevHome;
      view.dist = clamp(view.dist * k, 1 + MIN_ALT, home * 1.4);
      view.distGoal = clamp(view.distGoal * k, 1 + MIN_ALT, home * 1.4);
      from.dist = clamp(from.dist * k, 1 + MIN_ALT, home * 1.4);
      if (focused >= 0 && dive === 0 && !tween && !opening.on) refocus(0);
    }
    placeU.uScale.value = coarse || Math.min(w, h) < 520 ? 0.98 : 1.05;
  }
  const sunDirection = (alpha, out) => out.set(sunSide.x * Math.sin(alpha), sunSide.y * Math.sin(alpha), -Math.cos(alpha));

  /** World direction of the surface point under an ndc position; false when it misses the globe. */
  function groundAt(nx, ny, dist, out) {
    const th = Math.tan(FOV * RAD / 2), a = width / height;
    tmp2.set((nx - lens.x) * th * a, (ny - lens.y) * th, -1).normalize();
    const b = dist * tmp2.z, c = b * b - dist * dist + 1;
    if (c <= 0) { // nearest point of the limb
      out.set(tmp2.x * -b, tmp2.y * -b, dist + tmp2.z * -b).normalize();
      return false;
    }
    const t = -b - Math.sqrt(c);
    out.set(tmp2.x * t, tmp2.y * t, dist + tmp2.z * t);
    return true;
  }

  /** Where a chosen place belongs, ndc. Writes `spotNdc`. */
  const spotNdc = { x: 0, y: 0 };
  function focusSpot() {
    const tall = 1 - smooth(0.72, 1.15, width / height);
    spotNdc.x = offset.x ?? lerp(0.16, 0.0, tall); spotNdc.y = -(offset.y ?? lerp(-0.04, 0.14, tall));
    return spotNdc;
  }
  const moonRest = () => moon.frame(home, focusSpot().y, view);

  /** View centre that puts place i at the focus offset, seen from `dist`. Writes `aim`. */
  function aimAt(i, dist) {
    const { x: fx, y: fy } = focusSpot();
    groundAt(fx, fy, dist, nrm);
    // never let a chosen place sit on the limb
    const side = Math.hypot(nrm.x, nrm.y), most = Math.sin(52 * RAD);
    if (side > most) { nrm.x *= most / side; nrm.y *= most / side; nrm.z = Math.cos(52 * RAD); }
    if (Math.abs(places[i].lat) > 88) { aim.lon = view.lon; aim.lat = places[i].lat * RAD - Math.atan2(nrm.y, nrm.z); }
    else solveView(places[i].lon * RAD, places[i].lat * RAD, nrm, aim);
    aim.lat = clamp(aim.lat, -88 * RAD, 88 * RAD);
    return aim;
  }

  // ------------------------------------------------------------------ camera
  const AXIS_X = new THREE.Vector3(1, 0, 0), AXIS_Y = new THREE.Vector3(0, 1, 0);
  function updateCamera() {
    const s = plainDive || leaving ? 0 : dive;
    let fov = FOV, tilt = 0, roll = 0, k = 0, d = view.dist, shift = 1, yaw = 0;
    if (s > 0) {
      const alt = Math.exp(altitudeAt(s)), short = diveKind === 'short';
      k = smooth(0.0, 0.55, s);
      d = alt + (1 - k);
      tilt = (short ? 46 : 63) * RAD * smooth(0.06, 0.50, s) * (1 - smooth(0.52, 0.80, s));
      roll = (short ? -3 : -7) * RAD * smooth(0.10, 0.48, s) * (1 - smooth(0.50, 0.82, s));
      fov = FOV + 27 * smooth(0.04, 0.70, s);
      shift = 1 - smooth(0.0, 0.42, s);
      // buffet: thin air getting thicker, gone once we are through the deck
      const buffet = smooth(0.62, 0.80, s) * (1 - smooth(0.88, 0.97, s)) * 0.0045;
      tilt += buffet * (Math.sin(clock * 41) + 0.6 * Math.sin(clock * 67 + 1));
      yaw = buffet * (Math.sin(clock * 37 + 2) + 0.6 * Math.sin(clock * 59));
    } else if (plainDive && !leaving) {
      d = 1 + (view.dist - 1) * (1 - 0.35 * dive);
    }
    if (moon) {
      if (opening.on && !opening.free) moon.anchor = openTo.lon;
      moon.hang(view, gaze);
      const at = focusSpot();
      moon.pose(gaze, leaving && !plainDive ? dive : 0, at.x, at.y);
      if (gaze > 0) { fov = s > 0 ? lerp(fov, moon.fov / RAD, gaze) : moon.fov / RAD; shift *= 1 - gaze; }
    }
    u.shift.value.set(lens.x * shift, lens.y * shift);
    const st = Math.sin(tilt), ct = Math.cos(tilt);
    u.cam.value.set(0, -d * st, k + d * ct);
    const th = Math.tan(fov * RAD / 2), aspect = width / height;
    const f = u.fwd.value.set(yaw, st, -ct);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const r = u.right.value.set(cr, ct * sr, st * sr);
    const p = u.up.value.set(-sr, ct * cr, st * cr);
    if (gaze > 0) {
      const a = moon.pitch, b = -moon.yaw;
      for (const v of [f, r, p]) v.applyAxisAngle(AXIS_X, a).applyAxisAngle(AXIS_Y, b);
      u.cam.value.addScaledVector(moon.dir, moon.travel);     // out past the limb
    }

    const c = u.cam.value, m = camera.matrixWorldInverse;
    m.set(r.x, r.y, r.z, -r.dot(c), p.x, p.y, p.z, -p.dot(c), -f.x, -f.y, -f.z, f.dot(c), 0, 0, 0, 1);
    camera.fov = fov; camera.aspect = aspect; camera.updateProjectionMatrix();
    const pe = camera.projectionMatrix.elements;
    pe[8] -= u.shift.value.x; pe[9] -= u.shift.value.y;      // lens shift
    u.viewProj.value.multiplyMatrices(camera.projectionMatrix, m);
    r.multiplyScalar(th * aspect); p.multiplyScalar(th);

    setOrbitBasis(u.fromEarth.value, view.lon, view.lat);
    u.toEarth.value.copy(u.fromEarth.value).transpose();
    // the star field trails the globe at a third of its speed: the camera feels like it orbits
    const swing = opening.on ? (1 - openEase()) * 0.55 : 0;
    setOrbitBasis(u.fromSky.value, (view.lon - HOME.lon * RAD) * 0.33 + 2.05 + swing, (view.lat - HOME.lat * RAD) * 0.33 + 0.42);
    u.toSky.value.copy(u.fromSky.value).transpose();

    const altitude = c.length() - 1;
    planetU.uPixel.value = 2 * th / (height * u.dpr.value);
    planetU.uDetail.value = 0.85 * smooth(2.4, 0.7, altitude) * (1 - smooth(0.35, 0.6, s));
    planetU.uDeck.value = plainDive || leaving ? 0 : smooth(0.26, 0.56, s);
    beaconU.uPxWorld.value = 2 * th / height * Math.max(altitude, 0.01);
  }

  /** Place the Moon's quad and its spot on the screen. Ends with the ember's visibility in `screen`. */
  function updateMoon() {
    if (!moon) return;
    const j = lunar * 3, c = moon.centre, s = moon.site, f = u.fwd.value, r = u.right.value, p = u.up.value;
    const rr = r.lengthSq(), pp = p.lengthSq(), ff = f.length();
    const nx = (v, z) => v.dot(r) / rr / z + u.shift.value.x, ny = (v, z) => v.dot(p) / pp / z + u.shift.value.y;
    const zc = c.dot(f) / (ff * ff), zs = s.dot(f) / (ff * ff);
    moonU.uCentre.value.copy(c); moonU.uSite.value.copy(s); moonU.uToMoon.value.copy(moon.toMoon);
    const close = zc < 2.5, x = nx(c, zc), y = ny(c, zc), ry = 1.12 / zc / Math.sqrt(pp), rx = 1.12 / zc / Math.sqrt(rr);
    const bx = rx + 52 / width, by = ry + 52 / height;
    if (close) moonU.uBox.value.set(0, 0, 1, 1); else moonU.uBox.value.set(x, y, bx, by);
    moonMesh.visible = sky.visible && (close || (zc > 0 && Math.abs(x) < 1 + bx && Math.abs(y) < 1 + by));
    moonDisc.x = (x * 0.5 + 0.5) * width; moonDisc.y = (0.5 - y * 0.5) * height; moonDisc.r = ry / 1.12 * height / 2;
    screen[j] = (nx(s, zs) * 0.5 + 0.5) * width; screen[j + 1] = (0.5 - ny(s, zs) * 0.5) * height;
    // behind the Earth?
    tmp.copy(s).normalize();
    const b = u.cam.value.dot(tmp), off = tmp2.copy(u.cam.value).addScaledVector(tmp, -b).length();
    screen[j + 2] = zs > 0 && !(b < 0 && off < 1.012) && dive < 0.5 ? 1 : -1;
  }

  function updateScreen() {
    const e = u.viewProj.value.elements, m = u.fromEarth.value.elements, c = u.cam.value;
    for (let i = 0; i < count; i++) {
      const j = i * 3, x = placePos[j], y = placePos[j + 1], z = placePos[j + 2];
      const wx = m[0] * x + m[3] * y + m[6] * z, wy = m[1] * x + m[4] * y + m[7] * z, wz = m[2] * x + m[5] * y + m[8] * z;
      const cw = e[3] * wx + e[7] * wy + e[11] * wz + e[15];
      screen[j] = ((e[0] * wx + e[4] * wy + e[8] * wz + e[12]) / cw * 0.5 + 0.5) * width;
      screen[j + 1] = (0.5 - (e[1] * wx + e[5] * wy + e[9] * wz + e[13]) / cw * 0.5) * height;
      const vx = c.x - wx, vy = c.y - wy, vz = c.z - wz;
      screen[j + 2] = cw > 0 && !away[i] ? (wx * vx + wy * vy + wz * vz) / Math.hypot(vx, vy, vz) : -1;
    }
  }

  function updateSun() {
    // Glare exists only while the sun is in front of us; the limb occludes and reddens it.
    const dir = u.sun.value, alpha = Math.acos(clamp(-dir.z, -1, 1));
    const limb = Math.asin(clamp(1 / view.dist, 0, 1));
    const up = (alpha - limb) / 0.012;
    const vis = dive > 0 || alpha > 1.2 ? 0 : smooth(-0.9, 1.6, up);
    sunGlare.visible = vis > 0.001;
    if (!sunGlare.visible) return;
    const th = Math.tan(FOV * RAD / 2), a = width / height;
    sunU.uSunNdc.value.set(dir.x / -dir.z / (th * a) + lens.x, dir.y / -dir.z / th + lens.y);
    const off = Math.max(Math.abs(sunU.uSunNdc.value.x), Math.abs(sunU.uSunNdc.value.y));
    sunU.uGlare.value = vis * u.fade.value * (1 - 0.85 * smooth(1.0, 2.6, off));
    sunU.uDisc.value = smooth(-0.2, 1.8, up);
    const w = smooth(0, 5, up);
    sunU.uTint.value.setRGB(1, lerp(0.56, 0.90, w), lerp(0.24, 0.76, w));
  }

  function pick(x, y, radius) {
    let best = -1, bestD = radius * radius;
    for (let i = 0; i < count; i++) {
      if (screen[i * 3 + 2] < 0.06) continue;
      const dx = screen[i * 3] - x, dy = screen[i * 3 + 1] - y;
      let dd = dx * dx + dy * dy;
      if (i === lunar) dd = Math.max(0, Math.hypot(moonDisc.x - x, moonDisc.y - y) - moonDisc.r) ** 2;   // anywhere on the disc, or near it
      if (dd < bestD) { bestD = dd; best = i; }
    }
    return best;
  }

  // ------------------------------------------------------------------ tweens
  function stopTween() { const t = tween; tween = null; if (t) t.done(); }
  function run(dur, step) {
    stopTween();
    return new Promise((resolve) => {
      if (!active || lost || disposed) { step(1); draw(0); resolve(); return; }
      tween = { t: 0, dur, step, done: resolve };
      step(0);
    });
  }
  function finishTween() { if (tween) { const t = tween; tween = null; t.step(1); t.done(); } }

  /** Great-circle path for the view centre, north kept up; falls back to lon/lat near the poles. */
  function makePath(lon1, lat1) {
    const lon0 = view.lon, lat0 = view.lat;
    lon1 = nearestTurn(lon1, lon0);
    const a = dirFromLonLat(lon0, lat0, new THREE.Vector3()), b = dirFromLonLat(lon1, lat1, new THREE.Vector3());
    const angle = a.angleTo(b), sin = Math.sin(angle);
    const mid = a.clone().add(b).normalize();
    const polar = Math.max(Math.abs(lat0), Math.abs(lat1), Math.abs(Math.asin(clamp(mid.y, -1, 1))));
    const flat = sin < 1e-3 ? 1 : smooth(58 * RAD, 74 * RAD, polar);
    return {
      angle,
      at(k) {
        const lonF = lerp(lon0, lon1, k), latF = lerp(lat0, lat1, k);
        if (flat >= 1 || k <= 0 || k >= 1) { view.lon = lonF; view.lat = latF; return; }
        tmp.copy(a).multiplyScalar(Math.sin((1 - k) * angle) / sin).addScaledVector(b, Math.sin(k * angle) / sin);
        const lonG = nearestTurn(Math.atan2(-tmp.z, tmp.x), lonF), latG = Math.asin(clamp(tmp.y, -1, 1));
        view.lon = lerp(lonG, lonF, flat); view.lat = lerp(latG, latF, flat);
      },
    };
  }

  /** Ease the long lens on or off over the first part of a move. */
  function gazeTo(to, over) {
    const g0 = gaze;
    gazing = to > 0;
    return (t) => { gaze = lerp(g0, to, smoother(clamp(t / over, 0, 1))); };
  }

  function touchView() { lastTouch = clock; spin = 0; view.vLon = view.vLat = 0; anchor.on = false; }

  /** Point the shader's local frame (cloud sea, regional imagery) at a place. */
  let framed = -1;
  function setPlaceFrame(i) {
    if (framed === i) return;
    framed = i;
    const p = places[i], lon = p.lon * RAD;
    dirFromLonLat(lon, p.lat * RAD, planetU.uPlaceE.value);
    planetU.uPlaceEast.value.set(-Math.sin(lon), 0, -Math.cos(lon));
    planetU.uPlaceNorth.value.crossVectors(planetU.uPlaceE.value, planetU.uPlaceEast.value);
    planetU.uRegion.value.set(p.lon / 360 + 0.5, 0.5 - p.lat / 180, 1 / Math.max(Math.cos(p.lat * RAD), 0.12), 0);
    planetU.uRegionMix.value.set(0, 0);
    region.want(i);
  }

  // ------------------------------------------------------------------ public motion
  function setFocused(i) {
    if (i === focused) return;
    if (i >= 0 && away[i]) lastFocus = -1;
    else if (i >= 0) {
      if (lastFocus >= 0 && lastFocus !== i && !reduced.matches) startArc(lastFocus, i);
      lastFocus = i;
    }
    focused = i;
  }
  function startArc(a, b) {
    arcU.uA.value.fromArray(placePos, a * 3).normalize();
    arcU.uB.value.fromArray(placePos, b * 3).normalize();
    const angle = arcU.uA.value.angleTo(arcU.uB.value);
    if (angle < 0.05 || angle > 3.05) { arcAge = 9; return; }
    arcU.uAngle.value = angle;
    arcU.uLift.value = 0.012 + 0.055 * angle * angle / 2;
    arcAge = 0;
    arcFrom = a;
  }

  function focus(id, { duration } = {}) {
    if (id == null) { queued = null; setFocused(-1); focusGoal = null; lastTouch = clock; return Promise.resolve(); }
    const i = index.get(id);
    if (i === undefined) return Promise.resolve();
    if (dive > 0) {                               // ascending: go there once we are back in orbit
      if (!rising) return Promise.resolve();
      return new Promise((resolve) => { queued?.resolve(); queued = { id, duration, resolve }; });
    }
    setFocused(i);
    if (away[i] && opening.on) return opened.then(() => (focused === i && dive === 0 ? refocus(duration) : undefined));
    if (opening.on && !opening.free) {            // the opening simply ends on this place
      aimAt(i, home); openTo.lon = nearestTurn(aim.lon, HOME.lon * RAD); openTo.lat = aim.lat;
      region.dwell(i);
      return opened;
    }
    return refocus(duration);
  }

  function refocus(duration) {
    const i = focused;
    touchView();
    const d0 = view.dist, d1 = clamp(view.distGoal, 1 + MIN_ALT * 1.6, home * 0.93);
    if (away[i]) {                                // swing round until the Moon stands over the limb, and go to the long lens
      const to = moonRest(), path = makePath(to.lon, to.lat), lens_ = gazeTo(1, 1);
      moonMaps.now();
      const dur = duration === 0 ? 0.01 : reduced.matches ? 0.7 : Math.min(1.7 + path.angle * 0.45, 2.8);
      return run(dur, (t) => { path.at(smoother(clamp(t / 0.85, 0, 1))); lens_(t); view.dist = view.distGoal = lerp(d0, home, smoother(t)); });
    }
    aimAt(i, d1);
    // The first place of the visit decides where the Moon waits, unless it is already in the picture.
    if (moon && !anchored) { anchored = true; if (!moonMesh.visible) moon.anchor = aim.lon; }
    const path = makePath(aim.lon, aim.lat);
    const lift = 0.13 * smooth(0.5, 2.2, path.angle) * (home - 1);
    // seconds; values above 20 are taken as milliseconds
    let dur = duration ? (duration > 20 ? duration / 1000 : duration) : 1.05 + path.angle * 0.55;
    if (duration === 0) dur = 0.01;
    if (reduced.matches) dur = Math.min(dur, 0.7);
    region.dwell(i);
    const lens_ = gazeTo(0, 0.7);
    return run(dur, (t) => {
      const k = smoother(t);
      lens_(t);
      path.at(k);
      view.dist = view.distGoal = lerp(d0, d1, k) + lift * Math.sin(Math.PI * k);
    });
  }

  // One curve of ln(altitude) per speed: gather, plunge, level off under the cloud base.
  function planDescent(kind) {
    const a0 = Math.log(from.dist - 1), end = Math.log(ALT_END);
    altitudeAt = kind === 'short'
      ? monotone([0, 0.30, 0.56, 0.76, 0.87, 1], [a0, Math.min(Math.log(0.70), a0 - 0.5), -2.6, -4.80, -5.46, end], rising ? 0 : -0.6)
      : monotone([0, 0.30, 0.55, 0.735, 0.82, 0.885, 1], [a0, Math.min(Math.log(1.0), a0 - 0.6), -2.2, -4.35, -5.06, -5.50, end], rising ? 0 : -0.35);
  }

  let rising = false;
  /** Everything a descent needs under it; the Moon needs other maps. */
  function prepare(i, speed) {
    leaving = away[i];
    if (leaving) { moonMaps.now(); return; }
    setPlaceFrame(i); region.now(i);
    planDescent(speed); armDescent();
  }
  function descend(id, { speed = 'full' } = {}) {
    const i = index.get(id);
    if (i === undefined) return Promise.resolve();
    if (dive > 0) { finishTween(); if (dive >= 1 && i === diveIndex) return Promise.resolve(); }
    endOpening();
    setHover(-1);
    setFocused(i); arcAge = 9;
    touchView();
    ptr.clear(); drag = null;
    diveIndex = i; rising = false; skipping = 0; diveKind = speed;
    plainDive = reduced.matches;
    const p = places[i];
    from.dist = view.dist;
    if (!away[i]) { aimAt(i, from.dist); from.lon = aim.lon; from.lat = aim.lat; }
    prepare(i, speed);
    if (leaving) {
      if (plainDive) { gazing = gaze > 0; return run(0.7, (t) => { dive = Math.max(t, 1e-4); }); }
      const to = moonRest(), path = makePath(to.lon, to.lat), lens_ = gazeTo(1, 0.32), d0 = view.dist;
      return run(speed === 'short' ? 2.0 : 4.2, (t) => {
        const k = smoother(clamp(t / 0.32, 0, 1));
        path.at(k); lens_(t); view.dist = view.distGoal = lerp(d0, home, k);
        dive = Math.max(t, 1e-4);
      });
    }
    const path = makePath(lonOf(i), p.lat * RAD), lens_ = gazeTo(0, 0.35);
    const far = smooth(0.7, 2.6, path.angle);
    const dur = plainDive ? 0.7 : speed === 'short' ? 2.0 : 4.2;       // far places turn faster, not longer
    const turn = speed === 'short' ? 0.55 : lerp(0.44, 0.55, far);
    return run(dur, (t) => {
      path.at(plainDive ? 1 : smoother(clamp(t / turn, 0, 1)));
      lens_(plainDive ? 1 : t);
      dive = Math.max(t, 1e-4);
    });
  }

  function ascend(id, { speed = 'full' } = {}) {
    const i = id != null && index.has(id) ? index.get(id) : diveIndex;
    stopTween();
    endOpening();
    if (i < 0) { dive = 0; return Promise.resolve(); }
    const p = places[i];
    from.dist = home * (away[i] ? 1 : 0.93);
    gazing = away[i]; gaze = away[i] ? 1 : 0;
    if (away[i]) { const to = moonRest(); from.lon = to.lon; from.lat = to.lat; }
    else { aimAt(i, from.dist); from.lon = nearestTurn(aim.lon, view.lon); from.lat = aim.lat; }
    diveIndex = i; rising = true; skipping = 0; diveKind = speed;
    lastFocus = away[i] ? -1 : i;                 // no thread back to where we already were
    setFocused(i);
    touchView();
    plainDive = reduced.matches;
    prepare(i, speed);
    const lon0 = leaving ? from.lon : nearestTurn(lonOf(i), from.lon), lat0 = leaving ? from.lat : p.lat * RAD;
    view.lon = lon0; view.lat = lat0; view.dist = view.distGoal = from.dist;
    dive = 1;
    return run(plainDive ? 0.7 : speed === 'short' ? 1.9 : 3.4, (t) => {
      dive = 1 - t * (1.18 - 0.18 * t * t);       // leaves briskly, arrives gently
      const k = smooth(0, 0.5, dive);
      view.lon = lerp(from.lon, lon0, k); view.lat = lerp(from.lat, lat0, k);
      if (t >= 1) {
        dive = 0; rising = false; lastTouch = clock;
        const q = queued; queued = null;
        if (q) Promise.resolve().then(() => focus(q.id, q).then(q.resolve));
      }
    });
  }

  /** Finish whatever shot is running, smoothly, in about a quarter of a second. */
  function skip() {
    if (opening.on) { opening.rate = Math.max(opening.rate, (1 - opening.t) * opening.dur / 0.3); return opened; }
    if (dive > 0 && tween) {
      const t = tween;
      if (rising) t.dur = Math.min(t.dur, 0.32 / Math.max(1 - t.t, 0.01));
      else if (!skipping) skipping = 1e-3;
      const done = t.done;
      return new Promise((resolve) => { t.done = () => { done(); resolve(); }; });
    }
    return Promise.resolve();
  }

  // ------------------------------------------------------------------ opening shot
  const openTo = { lon: HOME.lon * RAD, lat: HOME.lat * RAD };
  const openEase = () => { const t = clamp((opening.t - 0.20) / 0.80, 0, 1); return 1 - Math.pow(1 - smooth(0, 1, t), 1.6); };
  function stepOpening(dt) {
    const o = opening;
    let rate = o.rate / o.dur;
    // the night limb needs no map; wait there, still creeping, until the day side can be shown
    if (!dayReady && o.t > 0.30) rate *= clamp((0.48 - o.t) / 0.18, 0.02, 1);
    o.t = Math.min(1, o.t + dt * rate);
    const t = o.t, e = openEase();
    const dist = o.free ? view.dist : home * lerp(0.90, 1, e), limb = Math.asin(1 / dist);
    // the sun climbs out from behind the limb, then the camera swings round to the lit side
    const rise = lerp(limb * 0.80, limb * 1.055, smooth(0.0, 0.42, t));
    const alpha = lerp(rise, sunSide.alpha, Math.pow(smooth(0.26, 1.0, t), 1.25));
    sunDirection(alpha, u.sun.value);
    if (!o.free) {
      view.dist = view.distGoal = dist;
      if (focused >= 0 && !away[focused]) { aimAt(focused, dist); openTo.lon = nearestTurn(aim.lon, openTo.lon); openTo.lat = aim.lat; }
      view.lon = openTo.lon + (1 - e) * 0.62; view.lat = openTo.lat + (1 - e) * 0.10;
    }
    while (o.cue < CUES.length && t >= CUES[o.cue][1]) {
      const [name, at] = CUES[o.cue++];
      onCue?.(name, { at: at * o.dur * 1000, remaining: (1 - t) * o.dur * 1000 });
    }
    if (t >= 1) endOpening();
  }
  /** Advance first: arguments of an absent optional callback are never evaluated. */
  function cue(info) {
    const [name] = CUES[opening.cue++];
    onCue?.(name, info);
  }
  /** A hand on the globe during the opening: it obeys at once, while the daylight hurries to catch up. */
  function takeOver() {
    if (!opening.on || opening.free) return;
    opening.free = true;
    view.distGoal = home; view.vLon = view.vLat = 0;
    skip();
  }
  function endOpening() {
    if (!opening.on) return;
    opening.on = false; opening.t = 1;
    u.sun.value.copy(sunFinal);
    if (moon && !opening.free) { moon.anchor = openTo.lon; anchored = focused >= 0; }
    if (!opening.free) { view.lon = openTo.lon; view.lat = openTo.lat; view.dist = view.distGoal = home; }
    lastTouch = clock;
    while (opening.cue < CUES.length) cue({ at: opening.dur * 1000, remaining: 0 });
    opening.finish();
  }

  // ------------------------------------------------------------------ input
  const ptr = new Map();
  const grab = { on: false, lon: 0, lat: 0 };   // ground point held under the finger
  const anchor = { on: false, lon: 0, lat: 0, nx: 0, ny: 0 };   // ground point kept under the zoom centre
  const goal = { lon: 0, lat: 0 };
  let drag = null, pinch = 0, mouseX = -1, mouseY = -1, mouseIn = false, lastTap = { i: -1, t: 0 }, vZoom = 0;
  const locked = () => dive > 0;
  const local = (ev, out) => { const r = canvas.getBoundingClientRect(); out.x = ev.clientX - r.left; out.y = ev.clientY - r.top; return out; };
  const toNdcX = (x) => x / width * 2 - 1, toNdcY = (y) => 1 - y / height * 2;

  function groundUnder(x, y, out) {
    if (gaze > 0.01 || !groundAt(toNdcX(x), toNdcY(y), view.dist, nrm) || nrm.z < 0.22) return false;
    tmp.copy(nrm).applyMatrix3(u.toEarth.value);
    out.lon = Math.atan2(-tmp.z, tmp.x); out.lat = Math.asin(clamp(tmp.y, -1, 1));
    return Math.abs(out.lat) < 66 * RAD;        // near the poles lon/lat grabbing whips round
  }
  function centroid(out) {
    let n = 0; out.x = out.y = 0;
    for (const p of ptr.values()) { out.x += p.x; out.y += p.y; n++; }
    out.x /= n || 1; out.y /= n || 1;
    return out;
  }
  const mid = { x: 0, y: 0 }, spot = { x: 0, y: 0 };
  function regrab() {
    centroid(mid);
    grab.on = groundUnder(mid.x, mid.y, grab);
    if (drag) { drag.x = mid.x; drag.y = mid.y; }
    goal.lon = view.lon; goal.lat = view.lat;
    pinch = pinchSpan();
  }
  function onDown(ev) {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (locked()) { skip(); return; }
    const early = opening.on;
    takeOver();
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* synthetic events */ }
    local(ev, spot);
    ptr.set(ev.pointerId, { x: spot.x, y: spot.y });
    stopTween(); touchView();
    view.distGoal = view.dist; vZoom = 0;
    if (ptr.size === 1) {
      drag = { x0: spot.x, y0: spot.y, x: spot.x, y: spot.y, t0: performance.now(), moved: 0, told: false, early };
      canvas.style.cursor = 'grabbing';
    } else if (drag) drag.moved = 1e3;
    regrab();
  }
  function pinchSpan() {
    let a = null, s = 0;
    for (const p of ptr.values()) { if (a) { s = Math.hypot(p.x - a.x, p.y - a.y); break; } a = p; }
    return s;
  }
  function interacted() { onInteract?.(); }
  function onMove(ev) {
    local(ev, spot);
    if (ev.pointerType === 'mouse') { mouseX = spot.x; mouseY = spot.y; mouseIn = true; }
    const q = ptr.get(ev.pointerId);
    if (!q) return;
    q.x = spot.x; q.y = spot.y;
    if (locked() || !drag) return;
    lastTouch = clock;
    drag.moved = Math.max(drag.moved, Math.hypot(spot.x - drag.x0, spot.y - drag.y0));
    if (drag.moved > 4 && !drag.told) { drag.told = true; interacted(); }
    if (ptr.size > 1) {
      const span = pinchSpan();
      if (pinch > 0 && span > 0) zoomBy(pinch / span);
      pinch = span;
    }
  }
  /** Turn the globe so the held ground point is under the finger again. */
  function followFinger() {
    centroid(mid);
    const dx = mid.x - drag.x, dy = mid.y - drag.y;
    drag.x = mid.x; drag.y = mid.y;
    if (grab.on && groundAt(toNdcX(mid.x), toNdcY(mid.y), view.dist, nrm) && nrm.z > 0.16) {
      solveView(grab.lon, grab.lat, nrm, aim);
      goal.lon = nearestTurn(aim.lon, goal.lon); goal.lat = aim.lat;
    } else {
      const k = 2 * Math.tan(FOV * RAD / 2) * (view.dist - 1) / height;
      goal.lon -= dx * k * 1.15 / Math.max(Math.cos(goal.lat), 0.4); goal.lat += dy * k * 1.15;
      if (dx || dy) grab.on = false;
      if (!grab.on && (dx || dy)) grab.on = groundUnder(mid.x, mid.y, grab) && Math.abs(view.lon - goal.lon) + Math.abs(view.lat - goal.lat) < 0.004;
    }
    goal.lat = softLat(goal.lat);
  }
  const LIM = 76 * RAD;
  const softLat = (l) => (Math.abs(l) > LIM ? Math.sign(l) * (LIM + (1 - Math.exp(-(Math.abs(l) - LIM) * 3)) * 0.12) : l);
  function onUp(ev) {
    if (!ptr.delete(ev.pointerId)) return;
    lastTouch = clock;
    if (ptr.size) { regrab(); return; }
    const g = drag; drag = null; pinch = 0; grab.on = false;
    canvas.style.cursor = hovered >= 0 ? 'pointer' : 'grab';
    if (!g || ev.type === 'pointercancel') return;
    const touch = ev.pointerType !== 'mouse', now = performance.now();
    if (!g.early && g.moved < (touch ? 12 : 5) && now - g.t0 < 500) {
      view.vLon = view.vLat = 0;
      const i = pick(g.x0, g.y0, touch ? 44 : 26);
      if (i < 0) { lastTap.i = -1; return; }
      const double = lastTap.i === i && now - lastTap.t < 420;
      lastTap.i = i; lastTap.t = now;
      onSelect?.(places[i], { double });
    } else if (now - g.t0 > 120 && clock - (g.lastMove ?? clock) > 0.09) view.vLon = view.vLat = 0;   // held still, then let go
  }
  function onLeave(ev) { if (ev.pointerType === 'mouse') mouseIn = false; }
  const minAlt = () => (region.sharp && focused >= 0 ? 0.30 : MIN_ALT);
  function zoomBy(k) {
    view.distGoal = 1 + clamp((view.distGoal - 1) * k, minAlt(), home * 1.3 - 1);
  }
  function onWheel(ev) {
    ev.preventDefault();
    if (locked()) return;
    takeOver();
    stopTween();
    gazing = false;
    lastTouch = clock; spin = 0;
    const unit = ev.deltaMode === 1 ? 18 : ev.deltaMode === 2 ? 240 : 1;
    zoomBy(Math.exp(clamp(ev.deltaY * unit, -160, 160) * (ev.ctrlKey ? 0.010 : 0.0019)));
    // zooming in happens around the cursor; zooming out simply backs away
    local(ev, spot);
    if (ev.deltaY < 0 && !anchor.on && groundUnder(spot.x, spot.y, anchor)) {
      anchor.on = true; anchor.nx = toNdcX(spot.x); anchor.ny = toNdcY(spot.y);
    } else if (ev.deltaY > 0) anchor.on = false;
    interacted();
  }
  function setHover(i) {
    if (i === hovered) return;
    hovered = i;
    if (!drag) canvas.style.cursor = i >= 0 ? 'pointer' : 'grab';
    if (i >= 0) onHover?.(places[i], { x: screen[i * 3], y: screen[i * 3 + 1] });
    else onHover?.(null, null);
  }
  const listeners = [
    [canvas, 'pointerdown', onDown], [canvas, 'pointermove', onMove], [canvas, 'pointerup', onUp],
    [canvas, 'pointercancel', onUp], [canvas, 'pointerleave', onLeave], [canvas, 'wheel', onWheel, { passive: false }],
    [document, 'visibilitychange', schedule], [window, 'resize', resize],
    [canvas, 'webglcontextlost', () => { lost = true; finishTween(); }],
    [canvas, 'webglcontextrestored', onRestored],
  ];
  for (const [t, n, f, o] of listeners) t.addEventListener(n, f, o);

  // ------------------------------------------------------------------ frame
  let restless = true;                          // false when only embers breathe and the globe creeps
  function step(dt) {
    clock += dt;
    u.time.value = clock % 3600;
    planetU.uFrame.value = (planetU.uFrame.value + 1) % 64;
    planetU.uDrift.value = (planetU.uDrift.value + dt * 0.000055) % 1;

    if (skipping > 0 && tween) {
      skipping = Math.min(1, skipping + dt / 0.24);
      if (skipping >= 1) finishTween();
    }
    if (tween) {
      const t = tween;
      t.t = Math.min(1, t.t + dt / t.dur);
      t.step(t.t);
      if (t.t >= 1 && tween === t) { tween = null; t.done(); }
    }
    if (opening.on) stepOpening(dt);

    const lit = opening.on ? smooth(0.0, 0.10, opening.t) : 1;
    u.fade.value = lit;
    // pupils: open for the thin blue arc, stopped down once the day side arrives
    planetU.uExposure.value = lit * (opening.on ? lerp(1.75, 1.10, smooth(0.30, 0.72, opening.t)) : 1.10);
    if (tex.tMilky.value.userData.url) u.sky.value += (1 - u.sky.value) * damp(0.9, dt);
    planetU.uNight.value = opening.on ? lerp(smooth(0.10, 0.34, opening.t) * 0.85, 1, smooth(0.5, 1, opening.t)) : 1;
    birth = opening.on ? opening.t * 3.2 - 2.0 : birth + dt;

    if ((!opening.on || opening.free) && !tween && dive === 0) {
      const before = view.dist;
      view.dist += (view.distGoal - view.dist) * damp(0.13, dt);
      const zooming = Math.abs(view.distGoal - view.dist) > 1e-4;
      if (drag?.moved > 4) gazing = false;       // a hand on the sky lets the Moon go
      const held = gazing && focused >= 0 && away[focused] ? 1 : 0;
      gaze += (held - gaze) * damp(0.28, dt);
      if (Math.abs(held - gaze) < 0.0015) gaze = held;
      if (drag) {
        const lon0 = view.lon, lat0 = view.lat;
        followFinger();
        // a few hundredths of lag: mass without latency
        const a = damp(coarse ? 0.022 : 0.035, dt);
        view.lon += (goal.lon - view.lon) * a; view.lat += (goal.lat - view.lat) * a;
        if (dt > 0) {
          const v = damp(0.055, dt);
          view.vLon += ((view.lon - lon0) / dt - view.vLon) * v;
          view.vLat += ((view.lat - lat0) / dt - view.vLat) * v;
          if (Math.abs(view.lon - lon0) + Math.abs(view.lat - lat0) > 1e-4) drag.lastMove = clock;
        }
      } else {
        const speed = Math.hypot(view.vLon, view.vLat);
        if (speed > 3.2) { view.vLon *= 3.2 / speed; view.vLat *= 3.2 / speed; }
        view.lon += view.vLon * dt; view.lat += view.vLat * dt;
        const f = Math.exp(-dt / 0.95);          // a heavy thing on a good bearing
        view.vLon *= f; view.vLat *= f;
        if (anchor.on && before > view.dist) {
          groundAt(anchor.nx, anchor.ny, view.dist, nrm);
          solveView(anchor.lon, anchor.lat, nrm, aim);
          const pull = damp(0.03, dt);
          view.lon += (nearestTurn(aim.lon, view.lon) - view.lon) * pull; view.lat += (softLat(aim.lat) - view.lat) * pull;
        }
        if (!zooming) anchor.on = false;
        const idle = clock - lastTouch > IDLE_RESUME && focused < 0 && hovered < 0 && !reduced.matches;
        spin += ((idle ? 1 : 0) - spin) * damp(idle ? 1.6 : 0.35, dt);
        view.lon -= SPIN * spin * dt;
        if (idle) view.lat += (clamp(view.lat, -35 * RAD, 35 * RAD) - view.lat) * damp(6, dt);
        if (Math.abs(view.lat) > LIM && focused < 0) { view.lat += (Math.sign(view.lat) * LIM - view.lat) * damp(0.18, dt); view.vLat *= 0.8; }
      }
      view.lat = clamp(view.lat, -88 * RAD, 88 * RAD);
      restless = zooming || !!drag || gaze !== held || Math.hypot(view.vLon, view.vLat) > 0.004 || clock - lastTouch < 1.2;
    } else restless = true;

    // embers
    const a = damp(0.16, dt);
    for (let i = 0; i < count; i++) {
      const j = i * 4, to = i === focused ? 1 : i === hovered ? 0.6 : 0;
      placeState[j + 1] += (to - placeState[j + 1]) * a;
      placeState[j + 2] = away[i] ? 0 : smooth(0, 0.9, birth - ((i * 0.38197) % 1) * 1.0);
      placeState[j + 3] += (visited[i] - placeState[j + 3]) * a;
    }
    stateAttr.needsUpdate = true;
    if (moon) {
      const j = lunar * 4, hot = placeState[j + 1];
      moonU.uEmber.value.set(lit * smooth(0, 1, birth) * lerp(0.62, 1, hot) * (1 - smooth(0.42, 0.66, dive)), hot, placeState[j + 3] * (1 - hot));
      moonU.uSiteMix.value += ((moonMaps.site ? 1 : 0) - moonU.uSiteMix.value) * damp(0.3, dt);
    }
    focusAny += ((focused >= 0 ? 1 : 0) - focusAny) * a;
    placeU.uFocusAny.value = focusAny;
    placeU.uFade.value = 1 - smooth(0.22, 0.42, dive);

    // beacon: goes out where it was before it lights up elsewhere
    if (beaconIndex !== focused) {
      beaconLevel -= dt / 0.16;
      if (beaconLevel <= 0) { beaconLevel = 0; beaconIndex = focused; beaconU.uPulse.value = 0; }
    } else if (focused >= 0 && birth > 0) beaconLevel = Math.min(1, beaconLevel + dt / 0.9);
    beaconU.uPulse.value = (beaconU.uPulse.value + dt * 0.24) % 1;

    arcAge += dt;
    arc.visible = arcAge < 4.6 && dive === 0 && !opening.on;
    if (arc.visible) {
      arcU.uHead.value = smoother(clamp(arcAge / 1.5, 0, 1));
      arcU.uAlpha.value = (1 - smooth(2.6, 4.6, arcAge)) * 0.9;
    }

    region.fade(dt);

    // light at the bottom of the fall
    const late = diveKind === 'short' ? 0.84 : 0.905;
    const cover = Math.max(plainDive ? smooth(0.15, 1, dive) : leaving ? smooth(0.78, 0.985, dive) : smooth(late, 0.995, dive), smooth(0, 0.92, skipping));
    veil.visible = cover > 0 && dive > 0;
    veilU.uCover.value = cover;
    veilU.uPlain.value = plainDive ? 1 : 0;
    veilU.uInk.value = leaving ? 1 : 0;
    veilU.uFall.value = 4.0 * dive;
    const covered = cover >= 1 && dive > 0;
    const sea = dive > 0.2 && !plainDive && !leaving;
    const behind = leaving && !plainDive && dive > 0.46;       // flown past, out of sight
    planet.visible = !covered && !sea && !behind;
    planetDive.visible = !covered && sea;
    sky.visible = !covered;
    stars.visible = !covered && starGeo.attributes.position !== undefined;
    points.visible = dive < 0.44;

    // cloud is soft: phones trade pixels for steps while inside the descent shader
    const res = sea && !covered ? (coarse ? 0.72 : 0.9) : 1;
    if (res !== diveRes) { diveRes = res; applySize(); }
  }

  function placeBeacon() {
    const i = beaconIndex;
    beacon.visible = i >= 0 && !away[i] && beaconLevel > 0 && dive < 0.4;
    if (!beacon.visible) return;
    const lon = places[i].lon * RAD, m = u.fromEarth.value;
    const n = beaconU.uPos.value.fromArray(placePos, i * 3).applyMatrix3(m).normalize();
    beaconU.uEastW.value.set(-Math.sin(lon), 0, -Math.cos(lon)).applyMatrix3(m);
    beaconU.uNorthW.value.crossVectors(n, beaconU.uEastW.value);
    const facing = screen[i * 3 + 2], alt = u.cam.value.length() - 1;
    const grow = 1 - Math.pow(1 - beaconLevel, 3);
    beaconU.uRing.value = clamp(0.026 * alt, 0.010, 0.08);
    beaconU.uHeight.value = clamp(0.20 * alt, 0.05, 0.5) * grow;
    beaconU.uAlpha.value = beaconLevel * smooth(0.0, 0.2, facing) * (1 - smooth(0.14, 0.36, dive));
  }

  function draw(dt) {
    if (disposed || lost) return;
    step(dt);
    updateCamera();
    updateScreen();
    updateMoon();
    updateSun();
    placeBeacon();
    if (!coarse || mouseIn) setHover(mouseIn && !drag && dive === 0 && !opening.on ? pick(mouseX, mouseY, 26) : -1);
    renderer.render(scene, camera);
  }

  // Drops resolution when the GPU cannot keep up; undone if it did not help (e.g. 30 Hz power saving).
  const perf = { n: 0, sum: 0, before: 0, off: false, skip: 30, fast: 0 };
  function govern(ms) {
    if (perf.off || ms > 250) return;
    if (dive > 0) {                              // no time to be careful: a few slow frames are enough
      perf.fast = ms > 24 ? perf.fast + 1 : Math.max(0, perf.fast - 0.5);
      if (perf.fast >= 5 && u.dpr.value > 0.75) { perf.fast = 0; quality *= 0.8; applySize(); }
      return;
    }
    if (perf.skip > 0) { perf.skip--; return; }
    perf.sum += ms;
    if (++perf.n < 40) return;
    const avg = perf.sum / perf.n;
    perf.n = perf.sum = 0;
    if (perf.before) {
      if (avg > perf.before * 0.92) { quality /= 0.8; perf.off = true; applySize(); return; }
      perf.before = 0;
    }
    if (avg > 21 && u.dpr.value > 1.0) { perf.before = avg; perf.skip = 8; quality *= 0.8; applySize(); }
  }

  let slack = 0;
  function frame(now) {
    raf = 0;
    if (!active || disposed || document.hidden) return;
    raf = requestAnimationFrame(frame);
    const ms = last ? now - last : 16.7;
    // Nothing is moving but breath and drift: thirty frames a second is plenty, and the phone stays cool.
    if (!restless && arcAge > 4.6 && beaconLevel !== 0.5) {
      if (last && ms < 30) return;              // last = 0: first frame after a pause, draw it or the clock never starts
      last = now; slack = 2;
    } else {
      last = now;
      if (slack > 0) slack--; else govern(ms);
    }
    stats.frames++;
    draw(Math.min(ms, 50) / 1000);
  }
  const stats = { frames: 0 };
  function schedule() {
    if (!raf && active && !disposed && !document.hidden) { last = 0; perf.skip = 20; raf = requestAnimationFrame(frame); }
  }

  function resize() {
    if (disposed) return;
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    if (w === width && h === height) return;
    applySize();
    draw(0);                                    // the drawing buffer was cleared: repaint now rather than flash
  }
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  observer?.observe(container);

  // ------------------------------------------------------------------ streaming
  let generation = 0, streaming = true, waiters = [], abort = new AbortController();
  const gate = () => (streaming || disposed ? Promise.resolve() : new Promise((r) => waiters.push(r)));
  const calm = async () => {
    while (!disposed && !((!tween && !drag && !opening.on && dive === 0) || !active)) await new Promise((r) => setTimeout(r, 120));
  };
  function setStreaming(on) {
    if (on === streaming) return;
    streaming = on;
    if (on) { abort = new AbortController(); for (const w of waiters.splice(0)) w(); } else { abort.abort(); region.cancel(); }
  }
  function adopt(slot, t) { const old = tex[slot].value; tex[slot].value = t; old.dispose(); t.userData.release?.(); }

  /** Fetch, upload in slices, swap in. Pauses and retries across setStreaming(false). */
  async function stream(gen, slot, file, opts) {
    for (;;) {
      await gate(); await calm();
      if (disposed || gen !== generation) return;
      try {
        const t = await loadTexture(BASE + file, { anisotropy: maxAniso, ...opts, signal: abort.signal });
        const alive = () => !disposed && gen === generation;
        await uploadInStrips(renderer, t, { anisotropy: opts.anisotropy ?? maxAniso, gate, alive });
        if (!alive()) { t.dispose(); return; }
        adopt(slot, t);
        perf.skip = 12;
        return;
      } catch (err) {
        if (disposed || gen !== generation) return;
        if (err.name === 'AbortError') continue;
        console.warn('[globe] texture unavailable:', file, err);
        return;
      }
    }
  }
  async function first(gen, slot, file, opts) {
    try {
      const t = await loadTexture(BASE + file, { anisotropy: maxAniso, ...opts });
      if (disposed || gen !== generation) return;
      renderer.initTexture(t);
      adopt(slot, t);
    } catch (err) { console.warn('[globe] texture unavailable:', file, err); }
  }
  const MOON_RELIEF = { grey: true, clamp: true };
  const DAY = { srgb: true }, GREY = { grey: true }, DATA = {};
  const loadFirst = (gen) => Promise.all([
    first(gen, 'tDay', 'day-2k.webp', DAY), first(gen, 'tClouds', 'clouds-2k.webp', GREY),
    first(gen, 'tNight', 'night-3k.webp', GREY), first(gen, 'tRelief', 'relief-1k.webp', DATA),
  ]).then(() => { dayReady = true; });
  async function loadSharp(gen) {
    await stream(gen, 'tMilky', 'milkyway-4k.webp', { anisotropy: 1 });
    if (moon && !moonMaps.near) {
      await stream(gen, 'tMoon', 'moon-s.webp', { clamp: true });
      await stream(gen, 'tMoonRelief', 'moon-s-relief.webp', MOON_RELIEF);
    }
    const max = renderer.capabilities.maxTextureSize, mem = navigator.deviceMemory || 8;
    if (navigator.connection?.saveData || max < 4096 || mem < 2) return;
    await stream(gen, 'tDay', 'day-4k.webp', DAY);
    await stream(gen, 'tClouds', 'clouds-4k.webp', GREY);
    await stream(gen, 'tNight', 'night-4k.webp', GREY);
    await stream(gen, 'tRelief', coarse ? 'relief-2k.webp' : 'relief-4k.webp', DATA);
    if (coarse || max < 8192 || mem < 8 || width * u.dpr.value < 1100) return;
    await stream(gen, 'tDay', 'day-8k.webp', DAY);
    await stream(gen, 'tClouds', 'clouds-8k.webp', GREY);
    await stream(gen, 'tNight', 'night-8k.webp', GREY);
  }

  // Close-up maps of the Moon: only for those who go and look.
  const moonMaps = {
    near: false, site: false, busy: false,
    async now() {
      if (this.busy || (this.near && this.site)) return;
      this.busy = true;
      const gen = generation, alive = () => !disposed && gen === generation;
      const one = async (slot, file, opts) => {
        const t = await loadTexture(BASE + file, { clamp: true, anisotropy: maxAniso, ...opts });
        await uploadInStrips(renderer, t, { anisotropy: maxAniso, rows: 512, alive });
        if (alive()) adopt(slot, t); else t.dispose();
      };
      try {
        await Promise.all([one('tSite', 'moon-tl.webp'), one('tSiteRelief', 'moon-tl-relief.webp', MOON_RELIEF)]);
        if (alive()) this.site = true;
        await Promise.all([one('tMoon', 'moon-l.webp'), one('tMoonRelief', 'moon-l-relief.webp', MOON_RELIEF)]);
        if (alive()) this.near = true;
      } catch (err) { if (alive()) console.warn('[globe] no close-up of the Moon', err); }
      if (alive()) this.busy = false;
    },
    reset() { this.near = this.site = this.busy = false; },
  };

  // Satellite imagery of one place at a time, for the last stretch of the fall and for close looks.
  const region = {
    index: null, wanted: -1, loaded: -1, busy: null, timer: 0, a: 0, b: 0, hasA: false, hasB: false,
    get sharp() { return this.hasA && this.loaded === focused; },
    async manifest() {
      if (!this.index) this.index = fetch(BASE + 'region/index.json').then((r) => (r.ok ? r.json() : null)).then((j) => j?.places ?? {}).catch(() => ({}));
      return this.index;
    },
    want(i) { if (this.loaded !== i) { this.hasA = this.hasB = false; this.a = this.b = 0; } },
    /** Load after the visitor has lingered: flicking through places costs nothing. */
    dwell(i) {
      clearTimeout(this.timer);
      if (this.loaded === i && this.hasB) return;
      this.timer = setTimeout(() => {
        if (!disposed && streaming && focused === i && dive === 0 && !navigator.connection?.saveData) { setPlaceFrame(i); this.now(i); }
      }, 900);
    },
    cancel() { clearTimeout(this.timer); if (dive === 0 || dive >= 1) { this.busy?.abort(); this.busy = null; this.wanted = -1; } },
    async now(i) {
      clearTimeout(this.timer);
      if (this.wanted === i && (this.busy || this.hasB)) return;
      this.busy?.abort();
      const job = this.busy = new AbortController();
      this.wanted = i; this.loaded = i; this.hasA = this.hasB = false; this.a = this.b = 0;
      const gen = generation, alive = () => !disposed && gen === generation && this.busy === job && !job.signal.aborted;
      const id = places[i].id, known = await this.manifest();
      if (!known[id] || !alive()) return;
      const one = async (key, slot, file, rows) => {
        const t = await loadTexture(BASE + file, { srgb: true, clamp: true, anisotropy: maxAniso, signal: job.signal });
        await uploadInStrips(renderer, t, { anisotropy: maxAniso, rows, alive });
        if (!alive()) { t.dispose(); return; }
        adopt(slot, t);
        this[key] = true;
      };
      try {
        await Promise.all([one('hasA', 'tRegA', `region/${id}.a.webp`, 512), one('hasB', 'tRegB', `region/${id}.b.webp`, 512)]);
        if (this.busy === job) this.busy = null;
      } catch (err) {
        if (err.name !== 'AbortError' && err.message !== 'superseded') console.warn('[globe] no regional imagery for', id, err);
        if (this.busy === job) { this.busy = null; this.wanted = -1; }
      }
    },
    fade(dt) {
      const k = damp(0.22, dt);
      this.a += ((this.hasA && this.loaded === framed ? 1 : 0) - this.a) * k;
      this.b += ((this.hasB && this.loaded === framed ? 1 : 0) - this.b) * k;
      planetU.uRegionMix.value.set(this.a, this.b);
    },
  };

  function onRestored() {
    // image bitmaps were released after upload, so rebuild from the HTTP cache
    lost = false;
    const gen = ++generation;
    for (const k of Object.keys(tex)) tex[k].value = k === 'tRelief' ? solidTexture(128, 0, 128) : /^t(Moon|Site)/.test(k) ? solidTexture(128, 128, 128) : solidTexture(6, 10, 24);
    moonMaps.reset();
    region.busy?.abort(); region.busy = null; region.wanted = region.loaded = -1; region.hasA = region.hasB = false;
    loadFirst(gen).then(() => loadSharp(gen));
    applySize();
    schedule();
  }

  // ------------------------------------------------------------------ boot
  const asked = options.intro ?? options.opening;
  const kind = reduced.matches ? 'none' : asked in OPENING ? asked : 'full';
  opening.kind = kind; opening.dur = OPENING[kind];
  opening.t = kind === 'full' ? 0 : kind === 'short' ? 0.24 : 0.9;
  opening.rate = 1 - opening.t;                 // the shorter cuts join the shot part-way
  applySize();
  view.dist = view.distGoal = from.dist = home;
  loadStars(BASE + 'stars.bin').then(({ position, color }) => {
    starGeo.setAttribute('position', position);
    starGeo.setAttribute('color', color);
  }).catch((err) => console.warn('[globe] stars unavailable', err));
  const firstMaps = loadFirst(generation);
  if (kind !== 'full') await firstMaps;          // only the full shot opens on the night side
  await (renderer.compileAsync ? compile(scene, camera).catch(() => {}) : null);
  if (disposed) return null;
  draw(0);
  schedule();
  onReady?.();
  Promise.all([firstMaps, opened]).then(async () => {
    if (disposed) return;
    await (renderer.compileAsync ? compile(lateScene, camera).catch(() => {}) : null);
    if (disposed) return;
    warmDescent();
    loadSharp(generation);
  });

  return {
    focus,
    dive: descend,
    ascend,
    skip,
    /** Resolves when the opening shot has settled and the visitor has the controls. */
    opened,
    setStreaming,
    setFocusOffset({ x, y } = {}) {
      if (x === offset.x && y === offset.y) return;
      offset.x = x ?? null; offset.y = y ?? null;
      if (focused >= 0 && dive === 0 && !opening.on && !drag && active) refocus(0.7);
    },
    get focusedId() { return focused < 0 ? null : places[focused].id; },
    setVisited(ids) { visited.fill(0); for (const id of ids) { const i = index.get(id); if (i !== undefined) visited[i] = 1; } },
    /** Screen position of a place in CSS px relative to the container. */
    project(id) {
      const i = index.get(id);
      if (i === undefined) return { x: 0, y: 0, visible: false };
      const x = screen[i * 3], y = screen[i * 3 + 1];
      return { x, y, visible: screen[i * 3 + 2] > 0.12 && dive < 0.25 && birth > 0 && x > 0 && y > 0 && x < width && y < height };
    },
    setActive(on) {
      if (on === active) return;
      if (!on) { finishTween(); endOpening(); setHover(-1); ptr.clear(); drag = null; }
      active = on;
      canvas.style.pointerEvents = on ? 'auto' : 'none';
      if (on) schedule();
      else {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
        draw(0);
      }
    },
    resize,
    dispose() {
      if (disposed) return;
      finishTween(); endOpening();
      disposed = true; active = false; generation++;
      abort.abort(); region.cancel(); for (const w of waiters.splice(0)) w();
      cancelAnimationFrame(raf);
      for (const [t, n, f, o] of listeners) t.removeEventListener(n, f, o);
      observer?.disconnect();
      for (const k of Object.keys(tex)) tex[k].value.dispose();
      u.noise.value.dispose();
      canvas.remove();
      compiling.then(() => {
        for (const root of [scene, lateScene]) root.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
        renderer.dispose();
        renderer.forceContextLoss();
      });
    },
    /** Development hooks for dev/globe.html; not part of the contract. */
    debug: {
      renderer, view, opening, region, stats,
      look(lon, lat, alt) { stopTween(); endOpening(); setFocused(-1); gaze = 0; view.lon = lon * RAD; view.lat = lat * RAD; view.vLon = view.vLat = 0; if (alt) view.dist = view.distGoal = 1 + alt; lastTouch = clock; },
      drift(v) { planetU.uDrift.value = v; },
      /** Hold the opening at t (0..1), or the descent to a place at s (0..1). */
      hold(t) { opening.on = true; opening.free = false; opening.rate = 0; opening.t = t; },
      scrub(id, s, speed = 'full') {
        const i = index.get(id), p = places[i];
        stopTween(); endOpening(); setFocused(i); arcAge = 9; diveIndex = i; diveKind = speed;
        if (dive === 0) { from.dist = view.dist; from.lon = view.lon; from.lat = view.lat; if (!away[i]) { aimAt(i, from.dist); from.lon = nearestTurn(aim.lon, p.lon * RAD); from.lat = aim.lat; } }
        prepare(i, speed);
        if (leaving) { const to = moonRest(); view.lon = to.lon; view.lat = to.lat; view.dist = view.distGoal = home; gaze = 1; gazing = true; dive = s; return Promise.resolve(); }
        gaze = 0;
        const k = smoother(clamp(s / 0.44, 0, 1));
        view.lon = lerp(from.lon, lonOf(i), k); view.lat = lerp(from.lat, p.lat * RAD, k); dive = s;
        return region.now(i);
      },
      info: () => ({
        dpr: u.dpr.value, quality, home, dive, focused: focused < 0 ? null : places[focused].id, restless, frames: stats.frames, gaze, travel: moon?.travel, moon: { ...moonDisc, near: moonMaps.near, site: moonMaps.site },
        alt: u.cam.value.length() - 1, day: tex.tDay.value.userData.url, region: [region.hasA, region.hasB], off: perf.off,
      }),
    },
  };
}
