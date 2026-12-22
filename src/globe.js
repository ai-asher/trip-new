// Orbital Earth: photoreal globe, living points of light, and the dive.
// Interface is defined in CONTRACT.md. Shaders live in ./globe/shaders.js.
import * as THREE from '../vendor/three/three.module.min.js';
import * as S from './globe/shaders.js';
import { loadTexture, solidTexture, noiseTexture, loadStars, uploadInStrips } from './globe/assets.js';

const BASE = new URL('../assets/earth/', import.meta.url).href;
const RAD = Math.PI / 180;
const FOV = 30;
const HOME = { lon: 101, lat: 23 };          // Asia first: this site speaks Chinese
const SUN = new THREE.Vector3(-0.78, 0.38, 0.47).normalize();
const FOCUS_TILT = 13 * RAD;                 // focused place sits a little above centre so its pillar rises
const DIVE_ALT = 0.014;
const MIN_ALT = 0.62;
const IDLE_RESUME = 4;                       // seconds
const SPIN = 0.018;                          // rad/s

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const smoother = (t) => t * t * t * (t * (t * 6 - 15) + 10);
const damp = (tau, dt) => 1 - Math.exp(-dt / tau);
const nearestTurn = (lon, ref) => lon + Math.round((ref - lon) / (2 * Math.PI)) * 2 * Math.PI;

function dirFromLonLat(lon, lat, out) {
  const c = Math.cos(lat);
  return out.set(c * Math.cos(lon), Math.sin(lat), -c * Math.sin(lon));
}

/** Rows of the returned matrix are view right / up / outward, so M * earth = world. */
function setOrbitBasis(m, lon, lat) {
  const cl = Math.cos(lon), sl = Math.sin(lon), cp = Math.cos(lat), sp = Math.sin(lat);
  return m.set(
    -sl, 0, -cl,
    -sp * cl, cp, sp * sl,
    cp * cl, sp, -cp * sl,
  );
}

export async function createGlobe(container, places, { onSelect, onHover, onReady } = {}) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = matchMedia('(pointer: coarse)').matches;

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
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.001, 50);
  camera.matrixAutoUpdate = false;
  scene.matrixAutoUpdate = false;

  const maxAniso = Math.min(coarse ? 4 : 8, renderer.capabilities.getMaxAnisotropy());

  // ------------------------------------------------------------------ uniforms
  const u = {
    cam: { value: new THREE.Vector3(0, 0, 4) },
    right: { value: new THREE.Vector3() },
    up: { value: new THREE.Vector3() },
    fwd: { value: new THREE.Vector3() },
    fromEarth: { value: new THREE.Matrix3() },
    toEarth: { value: new THREE.Matrix3() },
    fromSky: { value: new THREE.Matrix3() },
    toSky: { value: new THREE.Matrix3() },
    viewProj: { value: new THREE.Matrix4() },
    time: { value: 0 },
    fade: { value: 0 },
    dpr: { value: 1 },
    noise: { value: noiseTexture() },
  };
  const tex = {
    tDay: { value: solidTexture(10, 22, 46) },
    tNight: { value: solidTexture(0, 0, 0) },
    tClouds: { value: solidTexture(0, 0, 0) },
    tRelief: { value: solidTexture(128, 0, 128) },
    tMilky: { value: solidTexture(0, 0, 0) },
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
  const add = (Ctor, geometry, mat, order) => {
    const o = new Ctor(geometry, mat);
    o.frustumCulled = false; o.matrixAutoUpdate = false; o.renderOrder = order;
    scene.add(o);
    return o;
  };

  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

  const skyLevel = { value: 0 };
  const sky = add(THREE.Mesh, tri, material(S.FULLSCREEN_VERT, S.SKY_FRAG, {
    uRight: u.right, uUp: u.up, uFwd: u.fwd, uToSky: u.toSky, tMilky: tex.tMilky, uFade: u.fade, uSky: skyLevel,
  }, THREE.NoBlending), 0);

  const starGeo = new THREE.BufferGeometry();
  const stars = add(THREE.Points, starGeo, material(S.STAR_VERT, S.STAR_FRAG, {
    uViewProj: u.viewProj, uFromSky: u.fromSky, uDpr: u.dpr, uFade: u.fade,
  }, THREE.CustomBlending), 1);
  stars.visible = false;

  const planetU = {
    uCam: u.cam, uRight: u.right, uUp: u.up, uFwd: u.fwd, uSun: { value: SUN }, uToEarth: u.toEarth,
    uPixel: { value: 0.001 }, uDrift: { value: 0.6 }, uDetail: { value: 0 }, uExposure: { value: 0 },
    uDeck: { value: 0 }, uTime: u.time,
    uPlaceE: { value: new THREE.Vector3(1, 0, 0) }, uPlaceEast: { value: new THREE.Vector3(0, 0, -1) },
    uPlaceNorth: { value: new THREE.Vector3(0, 1, 0) },
    tDay: tex.tDay, tNight: tex.tNight, tClouds: tex.tClouds, tRelief: tex.tRelief, tNoise: u.noise,
  };
  const planet = add(THREE.Mesh, tri, material(S.FULLSCREEN_VERT, S.PLANET_FRAG, planetU,
    THREE.CustomBlending, { STEPS: coarse ? 6 : 12 }), 2);

  // ------------------------------------------------------------------ places
  const count = places.length;
  const index = new Map(places.map((p, i) => [p.id, i]));
  const placePos = new Float32Array(count * 3);
  const placeState = new Float32Array(count * 3);
  const screen = new Float32Array(count * 3);     // x, y (css px), facing
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  places.forEach((p, i) => {
    dirFromLonLat(p.lon * RAD, p.lat * RAD, tmp).multiplyScalar(1.002).toArray(placePos, i * 3);
    placeState[i * 3] = (i * 0.61803) % 1;
  });
  const placeGeo = new THREE.BufferGeometry();
  placeGeo.setAttribute('position', new THREE.BufferAttribute(placePos, 3));
  const stateAttr = new THREE.BufferAttribute(placeState, 3).setUsage(THREE.DynamicDrawUsage);
  placeGeo.setAttribute('aState', stateAttr);
  const placeU = {
    uViewProj: u.viewProj, uFromEarth: u.fromEarth, uCam: u.cam, uTime: u.time, uDpr: u.dpr,
    uScale: { value: 1 }, uFade: { value: 1 }, uFocusAny: { value: 0 },
  };
  const points = add(THREE.Points, placeGeo, material(S.PLACE_VERT, S.PLACE_FRAG, placeU, THREE.CustomBlending), 4);

  const beaconGeo = new THREE.BufferGeometry();
  beaconGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    -1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0, -1, -1, 1, 1, -1, 1, 1, 1, 1, -1, 1, 1]), 3));
  beaconGeo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  const beaconU = {
    uViewProj: u.viewProj, uCam: u.cam, uTime: u.time,
    uPos: { value: new THREE.Vector3(0, 0, 1) }, uEastW: { value: new THREE.Vector3(1, 0, 0) },
    uNorthW: { value: new THREE.Vector3(0, 1, 0) }, uRing: { value: 0.1 }, uHeight: { value: 0.3 },
    uPxWorld: { value: 0.001 }, uAlpha: { value: 0 }, uPulse: { value: 0 },
  };
  const beacon = add(THREE.Mesh, beaconGeo, material(S.BEACON_VERT, S.BEACON_FRAG, beaconU, THREE.CustomBlending), 3);
  beacon.material.side = THREE.DoubleSide;
  beacon.visible = false;

  const veilU = {
    tNoise: u.noise, uCover: { value: 0 }, uFall: { value: 0 }, uAspect: { value: 1 }, uPlain: { value: 0 },
  };
  const veil = add(THREE.Mesh, tri, material(S.FULLSCREEN_VERT, S.VEIL_FRAG, veilU, THREE.CustomBlending), 5);
  veil.visible = false;

  // ------------------------------------------------------------------ state
  const view = { lon: HOME.lon * RAD, lat: HOME.lat * RAD, dist: 4, distGoal: 4, vLon: 0, vLat: 0 };
  let home = 4, width = 1, height = 1, quality = 1;
  let active = true, disposed = false, lost = false, raf = 0, last = 0, clock = 0;
  let spin = 0, lastTouch = -1e3;
  let focused = -1, hovered = -1, beaconIndex = -1, beaconLevel = 0, focusAny = 0, birth = 0;
  let tween = null;                            // { t, dur, step(k), done() }
  let dive = 0, diveIndex = -1, plainDive = false;   // dive: 0 orbit .. 1 covered
  const from = { lon: 0, lat: 0, dist: 4 };    // pose the dive leaves from / returns to
  let introT = 0;

  // ------------------------------------------------------------------ layout
  function applySize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    const resized = w !== width || h !== height;
    width = w; height = h;
    const budget = Math.sqrt((coarse ? 3.2e6 : 8.3e6) / (w * h));
    const dpr = Math.max(0.75, Math.min(window.devicePixelRatio || 1, 2, budget) * quality);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    u.dpr.value = dpr;
    veilU.uAspect.value = w / h;
    if (resized) {
      const aspect = w / h;
      const prevHome = home;
      // disc radius as a fraction of the half-height; portrait lets the limb kiss the edges
      const fill = aspect < 1 ? 0.97 * aspect : Math.min(0.80, 0.92 * aspect);
      home = 1 / Math.sin(Math.atan(fill * Math.tan(FOV * RAD / 2)));
      const k = home / prevHome;
      view.dist = clamp(view.dist * k, 1 + MIN_ALT, home * 1.4);
      view.distGoal = clamp(view.distGoal * k, 1 + MIN_ALT, home * 1.4);
      from.dist *= k;
    }
    placeU.uScale.value = coarse || Math.min(w, h) < 520 ? 0.92 : 1.05;
  }

  // ------------------------------------------------------------------ camera
  function updateCamera() {
    const s = plainDive ? 0 : dive;
    let fov = FOV, tilt = 0, roll = 0, k = 0, d = view.dist;
    if (s > 0) {
      const travel = Math.pow(s, 1.75);
      const alt = Math.exp(lerp(Math.log(from.dist - 1), Math.log(DIVE_ALT), travel));
      k = smooth(0.0, 0.62, s);
      d = alt + (1 - k);
      tilt = 66 * RAD * smooth(0.12, 0.60, s) * (1 - smooth(0.62, 0.94, s));
      roll = -7 * RAD * smooth(0.15, 0.55, s) * (1 - smooth(0.6, 0.95, s));
      fov = FOV + 24 * smooth(0.05, 0.75, s);
    } else if (plainDive) {
      d = 1 + (view.dist - 1) * (1 - 0.35 * dive);
    }
    const st = Math.sin(tilt), ct = Math.cos(tilt);
    u.cam.value.set(0, -d * st, k + d * ct);
    const th = Math.tan(fov * RAD / 2), aspect = width / height;
    const f = u.fwd.value.set(0, st, -ct);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const r = u.right.value.set(cr, ct * sr, st * sr);
    const p = u.up.value.set(-sr, ct * cr, st * cr);

    const c = u.cam.value, m = camera.matrixWorldInverse;
    m.set(r.x, r.y, r.z, -r.dot(c), p.x, p.y, p.z, -p.dot(c), -f.x, -f.y, -f.z, f.dot(c), 0, 0, 0, 1);
    if (camera.fov !== fov || camera.aspect !== aspect) { camera.fov = fov; camera.aspect = aspect; camera.updateProjectionMatrix(); }
    u.viewProj.value.multiplyMatrices(camera.projectionMatrix, m);
    r.multiplyScalar(th * aspect); p.multiplyScalar(th);

    setOrbitBasis(u.fromEarth.value, view.lon, view.lat);
    u.toEarth.value.copy(u.fromEarth.value).transpose();
    // the star field trails the globe at a third of its speed: the camera feels like it orbits
    setOrbitBasis(u.fromSky.value, (view.lon - HOME.lon * RAD) * 0.33 + 1.93, (view.lat - HOME.lat * RAD) * 0.33 + 0.20);
    u.toSky.value.copy(u.fromSky.value).transpose();

    const altitude = c.length() - 1;
    planetU.uPixel.value = 2 * th / (height * u.dpr.value);
    planetU.uDetail.value = 0.85 * smooth(2.4, 0.7, altitude);
    planetU.uDeck.value = plainDive ? 0 : smooth(0.22, 0.84, s);
    beaconU.uPxWorld.value = 2 * th / height * altitude;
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
      screen[j + 2] = cw > 0 ? (wx * vx + wy * vy + wz * vz) / Math.hypot(vx, vy, vz) : -1;
    }
  }

  function pick(x, y, radius) {
    let best = -1, bestD = radius * radius;
    for (let i = 0; i < count; i++) {
      if (screen[i * 3 + 2] < 0.06) continue;
      const dx = screen[i * 3] - x, dy = screen[i * 3 + 1] - y, dd = dx * dx + dy * dy;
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

  function touchView() { lastTouch = clock; spin = 0; view.vLon = view.vLat = 0; }

  function setDivePlace(i) {
    diveIndex = i;
    const p = places[i], lon = p.lon * RAD;
    dirFromLonLat(lon, p.lat * RAD, planetU.uPlaceE.value);
    planetU.uPlaceEast.value.set(-Math.sin(lon), 0, -Math.cos(lon));
    planetU.uPlaceNorth.value.crossVectors(planetU.uPlaceE.value, planetU.uPlaceEast.value);
  }

  // ------------------------------------------------------------------ public motion
  const focusLat = (p) => clamp(p.lat * RAD - FOCUS_TILT, -86 * RAD, 86 * RAD);

  function focus(id, { duration } = {}) {
    if (id == null) { focused = -1; lastTouch = clock; return Promise.resolve(); }
    const i = index.get(id);
    if (i === undefined || dive > 0) return Promise.resolve();
    endIntro();
    focused = i;
    touchView();
    const p = places[i], path = makePath(p.lon * RAD, focusLat(p));
    const d0 = view.dist, d1 = Math.min(home * 0.88, Math.max(view.distGoal, 1 + MIN_ALT * 1.6));
    const lift = 0.16 * smooth(0.5, 2.2, path.angle) * (home - 1);
    // `duration` in seconds; values above 20 are taken as milliseconds
    let dur = duration ? (duration > 20 ? duration / 1000 : duration) : 1.25 + path.angle * 0.55;
    if (reduced.matches) dur = Math.min(dur, 0.7);
    return run(dur, (t) => {
      const k = smoother(t);
      path.at(k);
      view.dist = view.distGoal = lerp(d0, d1, k) + lift * Math.sin(Math.PI * k);
    });
  }

  function diveTo(id) {
    const i = index.get(id);
    if (i === undefined) return Promise.resolve();
    if (dive > 0) { finishTween(); if (dive >= 1) return Promise.resolve(); }
    endIntro();
    setHover(-1);
    focused = i;
    touchView();
    setDivePlace(i);
    plainDive = reduced.matches;
    const p = places[i];
    from.lon = p.lon * RAD; from.lat = focusLat(p); from.dist = view.dist;
    const path = makePath(p.lon * RAD, p.lat * RAD);
    const turn = path.angle > 0.6 ? 0.6 : 0.42;
    const dur = plainDive ? 0.75 : 3.1 + 0.4 * smooth(0.6, 2.6, path.angle);
    return run(dur, (t) => {
      path.at(plainDive ? 1 : smoother(clamp(t / turn, 0, 1)));
      dive = Math.max(t, 1e-4);
    });
  }

  function ascend(id) {
    const i = id != null && index.has(id) ? index.get(id) : diveIndex;
    stopTween();
    endIntro();
    if (i < 0) { dive = 0; return Promise.resolve(); }
    if (i !== diveIndex || dive === 0) from.dist = home * 0.88;
    const p = places[i];
    from.lon = nearestTurn(p.lon * RAD, view.lon); from.lat = focusLat(p);
    from.dist = clamp(from.dist, home * 0.80, home);
    setDivePlace(i);
    focused = i;
    touchView();
    plainDive = reduced.matches;
    view.lon = from.lon; view.lat = p.lat * RAD; view.dist = view.distGoal = from.dist;
    dive = 1;
    return run(plainDive ? 0.75 : 2.9, (t) => {
      dive = 1 - t;
      view.lat = lerp(from.lat, p.lat * RAD, smooth(0, 0.42, dive));
      if (t >= 1) { dive = 0; lastTouch = clock; }
    });
  }

  function endIntro() { if (introT < 1) { introT = 1; view.dist = view.distGoal; } }

  // ------------------------------------------------------------------ input
  const ptr = new Map();
  let drag = null, pinch = 0, mouseX = -1, mouseY = -1, mouseIn = false;
  const locked = () => dive > 0 || introT < 0.35;
  const pxToRad = () => {
    // the surface under the finger follows the finger
    const alt = view.dist - 1;
    return 2 * Math.tan(FOV * RAD / 2) * alt / height;
  };
  const local = (ev) => { const r = canvas.getBoundingClientRect(); tmp2.set(ev.clientX - r.left, ev.clientY - r.top, 0); return tmp2; };

  function onDown(ev) {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (locked()) return;
    try { canvas.setPointerCapture(ev.pointerId); } catch { /* synthetic events */ }
    const p = local(ev);
    ptr.set(ev.pointerId, { x: p.x, y: p.y });
    stopTween(); endIntro();
    lastTouch = clock; spin = 0; view.vLon = view.vLat = 0; view.distGoal = view.dist;
    if (ptr.size === 1) {
      drag = { x0: p.x, y0: p.y, t0: performance.now(), moved: 0, gx: 0, gy: 0 };
      canvas.style.cursor = 'grabbing';
    } else { if (drag) drag.moved = 1e3; pinch = pinchSpan(); }
  }
  function pinchSpan() {
    let a = null, s = 0;
    for (const p of ptr.values()) { if (a) { s = Math.hypot(p.x - a.x, p.y - a.y); break; } a = p; }
    return s;
  }
  function onMove(ev) {
    const p = local(ev);
    if (ev.pointerType === 'mouse') { mouseX = p.x; mouseY = p.y; mouseIn = true; }
    const q = ptr.get(ev.pointerId);
    if (!q) return;
    const dx = p.x - q.x, dy = p.y - q.y;
    q.x = p.x; q.y = p.y;
    if (locked() || !drag) return;
    lastTouch = clock;
    drag.moved = Math.max(drag.moved, Math.hypot(p.x - drag.x0, p.y - drag.y0));
    const share = 1 / ptr.size;
    drag.gx += dx * share; drag.gy += dy * share;      // consumed by the frame loop
    if (ptr.size > 1) {
      const span = pinchSpan();
      if (pinch > 0 && span > 0) zoomBy(pinch / span);
      pinch = span;
    }
  }
  function onUp(ev) {
    if (!ptr.delete(ev.pointerId)) return;
    lastTouch = clock;
    if (ptr.size) { pinch = pinchSpan(); return; }
    const g = drag; drag = null; pinch = 0;
    canvas.style.cursor = hovered >= 0 ? 'pointer' : 'grab';
    if (!g || ev.type === 'pointercancel') return;
    const touch = ev.pointerType !== 'mouse';
    if (g.moved < (touch ? 10 : 5) && performance.now() - g.t0 < 500) {
      view.vLon = view.vLat = 0;
      const i = pick(g.x0, g.y0, touch ? 38 : 24);
      if (i >= 0) onSelect?.(places[i]);
    } else if (focused >= 0 && g.moved > 60) focused = -1;   // the visitor took the helm
  }
  function onLeave(ev) { if (ev.pointerType === 'mouse') mouseIn = false; }
  function zoomBy(k) {
    const alt = clamp((view.distGoal - 1) * k, MIN_ALT, home * 1.35 - 1);
    view.distGoal = 1 + alt;
  }
  function onWheel(ev) {
    ev.preventDefault();
    if (locked()) return;
    stopTween(); endIntro();
    lastTouch = clock;
    const unit = ev.deltaMode === 1 ? 18 : ev.deltaMode === 2 ? 240 : 1;
    zoomBy(Math.exp(clamp(ev.deltaY * unit, -160, 160) * (ev.ctrlKey ? 0.010 : 0.0019)));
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
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  observer?.observe(container);

  // ------------------------------------------------------------------ frame
  function step(dt) {
    clock += dt;
    u.time.value = clock % 3600;
    planetU.uDrift.value = (planetU.uDrift.value + dt * 0.000055) % 1;

    if (tween) {
      const t = tween;
      t.t = Math.min(1, t.t + dt / t.dur);
      t.step(t.t);
      if (t.t >= 1 && tween === t) { tween = null; t.done(); }
    }

    if (introT < 1) {
      introT = Math.min(1, introT + dt / (reduced.matches ? 0.6 : 3.0));
      const e = 1 - Math.pow(1 - introT, 4);
      if (!reduced.matches) view.dist = 1 + (view.distGoal - 1) * lerp(1.42, 1, e);
      if (introT >= 1) view.dist = view.distGoal;
    } else if (!tween && dive === 0) {
      view.dist += (view.distGoal - view.dist) * damp(0.16, dt);
    }
    const lit = smooth(0.0, 0.45, introT);
    u.fade.value = lit;
    planetU.uExposure.value = 1.12 * lit;
    if (tex.tMilky.value.userData.url) skyLevel.value += (1 - skyLevel.value) * damp(0.9, dt);
    birth = introT < 1 ? introT * 3.0 - 1.1 : birth + dt;

    if (!tween && dive === 0) {
      const k = pxToRad();
      const cosLat = Math.max(Math.cos(view.lat), 0.35);
      if (drag) {
        // chase the finger with a short lag: mass without latency
        const a = damp(0.045, dt), mx = drag.gx * a, my = drag.gy * a;
        drag.gx -= mx; drag.gy -= my;
        const dLon = -mx * k / cosLat, dLat = my * k;
        view.lon += dLon; view.lat += dLat;
        const v = damp(0.07, dt), inv = 1 / Math.max(dt, 1e-3);
        view.vLon += (dLon * inv - view.vLon) * v;
        view.vLat += (dLat * inv - view.vLat) * v;
      } else {
        view.lon += view.vLon * dt; view.lat += view.vLat * dt;
        const f = Math.exp(-dt / 0.85);
        view.vLon *= f; view.vLat *= f;
        const idle = clock - lastTouch > IDLE_RESUME && focused < 0 && hovered < 0 && !reduced.matches;
        spin += ((idle ? 1 : 0) - spin) * damp(idle ? 1.6 : 0.35, dt);
        view.lon -= SPIN * spin * dt;
        // after a polar excursion drift back to a comfortable latitude
        if (idle) view.lat += (clamp(view.lat, -35 * RAD, 35 * RAD) - view.lat) * damp(6, dt);
      }
      const lim = 78 * RAD;
      if (focused < 0 || drag) {
        if (Math.abs(view.lat) > lim) { view.lat += (clamp(view.lat, -lim, lim) - view.lat) * damp(0.12, dt); view.vLat *= 0.8; }
      }
      view.lat = clamp(view.lat, -86 * RAD, 86 * RAD);
    }

    // place lights
    const a = damp(0.18, dt);
    for (let i = 0; i < count; i++) {
      const j = i * 3 + 1, goal = i === focused ? 1 : i === hovered ? 0.7 : 0;
      placeState[j] += (goal - placeState[j]) * a;
      placeState[j + 1] = smooth(0, 0.9, birth - ((i * 0.38197) % 1) * 1.1);
    }
    stateAttr.needsUpdate = true;
    focusAny += ((focused >= 0 ? 1 : 0) - focusAny) * a;
    placeU.uFocusAny.value = focusAny;
    placeU.uFade.value = 1 - smooth(0.30, 0.55, dive);

    // beacon: fades out where it was before lighting up elsewhere
    if (beaconIndex !== focused) {
      beaconLevel -= dt / 0.25;
      if (beaconLevel <= 0) { beaconLevel = 0; beaconIndex = focused; beaconU.uPulse.value = 0; }
    } else if (focused >= 0) beaconLevel = Math.min(1, beaconLevel + dt / 0.9);
    beaconU.uPulse.value = (beaconU.uPulse.value + dt * 0.30) % 1;

    // veil
    const cover = plainDive ? smooth(0.15, 1, dive) : smooth(0.54, 1.0, dive);
    veil.visible = cover > 0;
    veilU.uCover.value = cover;
    veilU.uPlain.value = plainDive ? 1 : 0;
    veilU.uFall.value = 2.6 * dive * dive;
    planet.visible = sky.visible = cover < 1;
    stars.visible = cover < 1 && starGeo.attributes.position !== undefined;
    points.visible = dive < 0.56;
  }

  function placeBeacon() {
    const i = beaconIndex;
    beacon.visible = i >= 0 && beaconLevel > 0 && dive < 0.5;
    if (!beacon.visible) return;
    const lon = places[i].lon * RAD, m = u.fromEarth.value;
    const n = beaconU.uPos.value.fromArray(placePos, i * 3).applyMatrix3(m).normalize();
    beaconU.uEastW.value.set(-Math.sin(lon), 0, -Math.cos(lon)).applyMatrix3(m);
    beaconU.uNorthW.value.crossVectors(n, beaconU.uEastW.value);
    const facing = screen[i * 3 + 2], alt = u.cam.value.length() - 1;
    const grow = 1 - Math.pow(1 - beaconLevel, 3);
    beaconU.uRing.value = clamp(0.030 * alt, 0.016, 0.09);
    beaconU.uHeight.value = clamp(0.24 * alt, 0.10, 0.62) * grow;
    beaconU.uAlpha.value = beaconLevel * smooth(0.0, 0.2, facing) * (1 - smooth(0.25, 0.48, dive));
  }

  function draw(dt) {
    if (disposed || lost) return;
    step(dt);
    updateCamera();
    updateScreen();
    placeBeacon();
    if (!coarse || mouseIn) setHover(mouseIn && !drag && dive === 0 && introT >= 1 ? pick(mouseX, mouseY, 24) : -1);
    renderer.render(scene, camera);
  }

  // Drops resolution when the GPU cannot keep up; undone if it did not help (e.g. 30 Hz power saving).
  const perf = { n: 0, sum: 0, before: 0, off: false, skip: 30 };
  function govern(ms) {
    if (perf.off || tween || ms > 200) return;
    if (perf.skip > 0) { perf.skip--; return; }
    perf.sum += ms;
    if (++perf.n < 50) return;
    const avg = perf.sum / perf.n;
    perf.n = perf.sum = 0;
    if (perf.before) {
      if (avg > perf.before * 0.92) { quality /= 0.8; perf.off = true; applySize(); return; }
      perf.before = 0;
    }
    if (avg > 21 && u.dpr.value > 1.0) { perf.before = avg; perf.skip = 10; quality *= 0.8; applySize(); }
  }

  function frame(now) {
    raf = 0;
    if (!active || disposed || document.hidden) return;
    raf = requestAnimationFrame(frame);
    const ms = last ? now - last : 16.7;
    last = now;
    govern(ms);
    draw(Math.min(ms, 50) / 1000);
  }
  function schedule() {
    if (!raf && active && !disposed && !document.hidden) { last = 0; perf.skip = 20; raf = requestAnimationFrame(frame); }
  }

  function resize() {
    if (disposed) return;
    const w = width, h = height, r = u.dpr.value;
    applySize();
    // the drawing buffer was cleared: repaint now rather than flash
    if (w !== width || h !== height || r !== u.dpr.value) draw(0);
  }

  // ------------------------------------------------------------------ textures
  let generation = 0;
  const settled = () => new Promise((resolve) => {
    const check = () => {
      if (disposed || (!tween && !drag && introT >= 1 && dive === 0) || !active) resolve();
      else setTimeout(check, 120);
    };
    check();
  });
  async function swap(gen, slot, file, opts, wait) {
    try {
      const t = await loadTexture(BASE + file, { anisotropy: maxAniso, ...opts });
      if (wait) await settled();
      if (disposed || gen !== generation) { t.dispose(); return; }
      if (wait && typeof createImageBitmap === 'function') {
        try { await uploadInStrips(renderer, t, { anisotropy: maxAniso }); } catch { t.needsUpdate = true; renderer.initTexture(t); }
        if (disposed || gen !== generation) { t.dispose(); return; }
      } else renderer.initTexture(t);
      t.userData.release?.();
      const old = tex[slot].value;
      tex[slot].value = t;
      old.dispose();
      if (wait) perf.skip = 20;
    } catch (err) { console.warn('[globe] texture unavailable:', file, err); }
  }
  const DAY = { srgb: true }, GREY = { grey: true }, DATA = {};
  function loadFirst(gen) {
    return Promise.all([
      swap(gen, 'tDay', 'day-2k.webp', DAY), swap(gen, 'tClouds', 'clouds-2k.webp', GREY),
      swap(gen, 'tNight', 'night-2k.webp', GREY), swap(gen, 'tRelief', 'relief-1k.webp', DATA),
    ]);
  }
  async function loadSharp(gen) {
    await swap(gen, 'tMilky', 'milkyway-4k.webp', { anisotropy: 1 });    // fades in, never blocks first paint
    const max = renderer.capabilities.maxTextureSize, mem = navigator.deviceMemory || 8;
    if (navigator.connection?.saveData || max < 4096 || mem < 2) return;
    await swap(gen, 'tDay', 'day-4k.webp', DAY, true);
    await swap(gen, 'tClouds', 'clouds-4k.webp', GREY, true);
    await swap(gen, 'tNight', 'night-4k.webp', GREY, true);
    await swap(gen, 'tRelief', coarse ? 'relief-2k.webp' : 'relief-4k.webp', DATA, true);
    if (coarse || max < 8192 || mem < 8 || width * u.dpr.value < 1100) return;
    await swap(gen, 'tDay', 'day-8k.webp', DAY, true);
    await swap(gen, 'tClouds', 'clouds-8k.webp', GREY, true);
    await swap(gen, 'tNight', 'night-8k.webp', GREY, true);
  }
  function onRestored() {
    // image bitmaps were released after upload, so rebuild from the HTTP cache
    lost = false;
    const gen = ++generation;
    for (const k of Object.keys(tex)) tex[k].value = solidTexture(k === 'tRelief' ? 128 : 6, 10, k === 'tRelief' ? 128 : 24);
    loadFirst(gen).then(() => loadSharp(gen));
    applySize();
    schedule();
  }

  // ------------------------------------------------------------------ boot
  applySize();
  view.dist = view.distGoal = from.dist = home;
  const starsReady = loadStars(BASE + 'stars.bin').then(({ position, color }) => {
    starGeo.setAttribute('position', position);
    starGeo.setAttribute('color', color);
  }).catch((err) => console.warn('[globe] stars unavailable', err));
  await Promise.all([loadFirst(generation), starsReady]);
  if (disposed) return null;
  introT = 0;
  await (renderer.compileAsync ? renderer.compileAsync(scene, camera).catch(() => {}) : null);
  draw(0);
  schedule();
  onReady?.();
  loadSharp(generation);

  return {
    focus,
    dive: diveTo,
    ascend,
    /** Screen position of a place in CSS px relative to the container. */
    project(id) {
      const i = index.get(id);
      if (i === undefined) return { x: 0, y: 0, visible: false };
      const x = screen[i * 3], y = screen[i * 3 + 1];
      return { x, y, visible: screen[i * 3 + 2] > 0.12 && dive < 0.3 && x > 0 && y > 0 && x < width && y < height };
    },
    setActive(on) {
      if (on === active) return;
      if (!on) { finishTween(); setHover(-1); ptr.clear(); drag = null; }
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
      finishTween();
      disposed = true; active = false; generation++;
      cancelAnimationFrame(raf);
      for (const [t, n, f, o] of listeners) t.removeEventListener(n, f, o);
      observer?.disconnect();
      for (const k of Object.keys(tex)) tex[k].value.dispose();
      u.noise.value.dispose();
      scene.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
    /** Development hooks for dev/globe.html; not part of the contract. */
    debug: {
      renderer, view,
      look(lon, lat, alt) { stopTween(); endIntro(); view.lon = lon * RAD; view.lat = lat * RAD; if (alt) view.dist = view.distGoal = 1 + alt; lastTouch = clock; },
      drift(v) { planetU.uDrift.value = v; },
      scrub(id, s) {   // hold the dive at an exact moment
        const i = index.get(id), p = places[i];
        stopTween(); setDivePlace(i); if (dive === 0) from.dist = view.dist;
        view.lon = p.lon * RAD; view.lat = lerp(focusLat(p), p.lat * RAD, smooth(0, 0.42, s)); dive = s; focused = i;
      },
      info: () => ({ dpr: u.dpr.value, quality, home, dive, day: tex.tDay.value.userData.url }),
    },
  };
}
