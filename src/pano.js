// 360 panorama scene: "little planet" arrival, look-around, progressive tiers. Raw WebGL2, one full-screen triangle.
import { VIEW_VS, VIEW_FS, GLOW_FS } from './pano/shaders.js';
import { createLoader } from './pano/loader.js';
import { createLife } from './pano/life.js';
import { HINT_W, HINT_H } from './pano/life-bake.js';
import {
  DEG, clamp, lerp, smooth, smoother,
  qAxis, qMul, qSlerp, qMat3, qFromYawPitch, yawPitchOf, qFromDevice,
} from './pano/math.js';

const MAX_DPR = 2;
// The arrival film: haze clears, the planet turns, then unrolls. `from` and `unrollAt` are places in the film,
// `seconds` is how long the visitor watches. Both enter part-way because the dive already ends in cloud.
const FILM = 5.2;
const PLANET = { full: { from: 0.75, unrollAt: 1.9, seconds: 2.6 }, short: { from: 0.75, unrollAt: 1.45, seconds: 1.7 } };
const FADE_SECONDS = 2.6;
const SHORT_FADE_SECONDS = 1.7;
const SKIP_SECONDS = 0.28, SKIP_FROM_CLOUD = 0.18;
const CURL_SECONDS = 1.05, DISSOLVE_SECONDS = 0.4, UNROLL_SECONDS = 1.6; // the three beats of a hop
const DRIFT_SPEED = 0.32 * DEG;   // rad/s, a slow lean to either side of where the visitor left the view
const DRIFT_PERIOD = 110;         // s
const DEFAULT_FOV = 75;           // degrees, across the geometric mean of width and height: same framing on any screen
const SCENES = new URL('../data/scenes/', import.meta.url), MASKS = new URL('../assets/scene/', import.meta.url);
const DRIFT_RESUME = 5;           // s after the last input
const SRC_PATIENCE = { full: 200, short: 100 }; // ms the haze waits for the 4096 tier once the preview can be shown; it sharpens later
const CROSSFADE = 0.7;            // s
const PARTIAL_LIMIT = 58 * DEG;   // nothing beyond this latitude is shown for padded sources

export function createPano(container) {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;opacity:0;'
    + 'touch-action:none;user-select:none;-webkit-user-select:none;cursor:grab;outline:none';
  container.appendChild(canvas);

  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
  });
  if (!gl) { canvas.remove(); throw new Error('WebGL2 is not available'); }

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const loader = createLoader();
  const cleanups = [];
  const listen = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    cleanups.push(() => target.removeEventListener(type, fn, opts));
  };

  // ── GL objects ──────────────────────────────────────
  let maxTex = 4096, aniso = 1, anisoExt = null, lost = false;
  let viewProg, glowProg, blank;

  let parallel = null;
  /** later: compile in the background; poll ready(). */
  function program(vs, fs, later = false) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      gl.attachShader(p, sh);
      gl.deleteShader(sh);
    }
    gl.linkProgram(p);
    const entry = { p, u: null, failed: false };
    entry.ready = () => {
      if (entry.u) return true;
      if (entry.failed || gl.isContextLost()) return false;
      if (later && parallel && !gl.getProgramParameter(p, parallel.COMPLETION_STATUS_KHR)) return false;
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        entry.failed = true;
        const logs = (gl.getAttachedShaders(p) ?? []).map((x) => gl.getShaderInfoLog(x)).join('\n');
        const err = new Error(`pano shader: ${gl.getProgramInfoLog(p)}\n${logs}`);
        if (!later) throw err;
        console.error(err); // a scene that cannot run leaves the photograph standing
        return false;
      }
      entry.u = {};
      const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < n; i++) {
        const { name } = gl.getActiveUniform(p, i);
        entry.u[name] = gl.getUniformLocation(p, name);
      }
      return true;
    };
    if (!later) entry.ready();
    return entry;
  }

  function initGL() {
    maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
    aniso = anisoExt ? Math.min(coarse() ? 8 : 16, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;
    parallel = gl.getExtension('KHR_parallel_shader_compile');
    viewProg = program(VIEW_VS, VIEW_FS);
    glowProg = program(VIEW_VS, GLOW_FS);
    blank = makeTexture(1, 1, gl.RGBA8, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.DITHER);
  }

  function makeTexture(w, h, format, levels) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    return tex;
  }

  function coarse() { return matchMedia('(pointer: coarse)').matches; }

  function wantsHi() {
    const n = navigator;
    const mobile = n.userAgentData?.mobile || /Android|iPhone|iPad|Mobile/i.test(n.userAgent)
      || (/Mac/.test(n.platform) && n.maxTouchPoints > 1);
    return maxTex >= 8192 && !mobile && !coarse()
      && Math.min(screen.width, screen.height) >= 700
      && (n.deviceMemory ?? 8) >= 8 && (n.hardwareConcurrency ?? 8) >= 6
      && !n.connection?.saveData;
  }

  const lifeEngine = createLife(gl, { program, bind });

  // ── State ───────────────────────────────────────────
  let s = null;                   // current session (one opened place)
  let next = null;                // the place a hop is heading for
  let lifeWanted = reduced.matches ? 0 : 1, autoPan = 0, viewFn = null, viewSent = null, tween = null;
  let active = true, raf = 0, dirty = true, disposed = false;
  let last = 0, clock = 0;
  let progressFn = null;

  let width = 1, height = 1, cssW = 1, cssH = 1, aspect = 1, quality = 1;
  // Zoom is kept as `spread` = tan(fov / 2) over the geometric mean of the screen's sides, so a view
  // (a hero shot, a shared link) frames the same amount of world on a phone and on a wide monitor.
  let yaw = 0, pitch = 0;         // rad
  let vYaw = 0, vPitch = 0;       // inertia, rad/s
  let spread = Math.tan((DEFAULT_FOV / 2) * DEG), spreadTarget = spread;
  let lastInput = -1e9, driftW = 0, driftT = 0;
  const keys = new Set();
  let kYaw = 0, kPitch = 0;
  const pointers = new Map();
  let trail = [];

  const gyro = { on: false, listening: false, target: null, q: null, yawOff: 0, pitchOff: 0, blend: null };

  // ── Size ────────────────────────────────────────────
  function resize() {
    if (disposed) return;
    const r = container.getBoundingClientRect();
    cssW = Math.max(1, r.width);
    cssH = Math.max(1, r.height);
    aspect = cssW / cssH;
    if (!s) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR) * quality;
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (w !== width || h !== height || canvas.width !== w || canvas.height !== h) {
      width = canvas.width = w;
      height = canvas.height = h;
      if (canRun()) render(); // resizing clears the canvas: repaint before it is shown
    }
    invalidate();
  }

  /** Tangent of the vertical half-angle at a given spread. */
  const scaleOf = (sp) => sp / Math.sqrt(aspect);
  const spreadOf = (fov) => Math.tan(clamp(fov, 5, 150) * DEG / 2);
  const fovOf = (sp) => 2 * Math.atan(sp) / DEG;
  const minSpread = () => (s?.tier === 'hi' ? 0.25 : 0.36);
  const maxSpread = () => Math.min(1.9 / Math.sqrt(aspect), 1.45 * Math.sqrt(aspect), 1.6);
  function pitchLimit() {
    if (!s?.place.pano.partial) return 89.5 * DEG;
    return Math.max(4 * DEG, PARTIAL_LIMIT - Math.atan(scaleOf(spread)));
  }
  /** A little spherical blend at wide angles keeps the corners from stretching. */
  const restDFor = (scale, asp) => 0.42 * smooth(0.8, 1.9, scale * Math.max(asp, 1));
  const restD = (scale) => restDFor(scale, aspect);

  // ── Tiers ───────────────────────────────────────────
  function upload(session, decoded, onDone, { data = false } = {}) {
    const levels = Math.floor(Math.log2(Math.max(decoded.width, decoded.height))) + 1;
    const tex = makeTexture(decoded.width, decoded.height, data ? gl.RGBA8 : gl.SRGB8_ALPHA8, levels);
    if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, aniso);
    session.jobs.push({ tex, decoded, i: 0, onDone });
    invalidate();
  }

  function pumpUploads(budgetMs) {
    const start = performance.now();
    for (let q; (q = s?.jobs.length ? s : next?.jobs.length ? next : null) && performance.now() - start < budgetMs;) {
      const job = q.jobs[0];
      const { strips, rows, height: h } = job.decoded;
      gl.bindTexture(gl.TEXTURE_2D, job.tex);
      if (job.i < strips.length) {
        const strip = strips[job.i];
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, job.i * rows, gl.RGBA, gl.UNSIGNED_BYTE, strip);
        strip.close?.();
        job.i++;
      } else {
        gl.generateMipmap(gl.TEXTURE_2D);
        q.jobs.shift();
        job.onDone({ tex: job.tex, h });
      }
    }
  }

  function show(session, layer, tier) {
    session.tier = tier;
    if (!session.a) { session.a = layer; invalidate(); return; }
    if (session.b) { gl.deleteTexture(session.a.tex); session.a = session.b; }
    session.b = layer;
    session.mix = session.introStarted ? 0 : 1; // still behind the haze: swap at once
    invalidate();
  }

  function buildGlow(srcTex) {
    const W = 256, H = 128;
    const texs = [0, 1].map(() => makeTexture(W, H, gl.RGBA8, 9));
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, W, H);
    gl.useProgram(glowProg.p);
    gl.uniform2f(glowProg.u.uAspect, 1, 1);
    gl.uniform1i(glowProg.u.uSrc, 0);
    gl.uniform1i(glowProg.u.uGlow, 2);
    bind(2, blank);
    const pass = (src, dst, x, y) => {
      bind(0, src);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dst, 0);
      gl.uniform2f(glowProg.u.uStep, x, y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    pass(srcTex, texs[0], 0, 0);
    pass(texs[0], texs[1], 0.055, 0);
    pass(texs[1], texs[0], 0, 0.11);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.deleteTexture(texs[1]);
    gl.bindTexture(gl.TEXTURE_2D, texs[0]);
    gl.generateMipmap(gl.TEXTURE_2D);
    return texs[0];
  }

  function bind(unit, tex) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.activeTexture(gl.TEXTURE3); // leave a scratch unit active so uploads never disturb 0-2
  }

  /** Decode a blob, upload it in slices, resolve with the finished layer (null if the place changed). */
  const alive = (session) => session === s || session === next;
  async function tierLayer(session, blob, opts = {}) {
    return decodedLayer(session, await loader.decode(blob, opts), opts);
  }
  async function decodedLayer(session, decoded, opts = {}) {
    if (!alive(session) || lost) { decoded.strips.forEach((b) => b.close?.()); return null; }
    if (decoded.width > maxTex) { decoded.strips.forEach((b) => b.close?.()); throw new Error('panorama exceeds MAX_TEXTURE_SIZE'); }
    return new Promise((resolve) => {
      session.pendingUploads.add(resolve);
      upload(session, decoded, (layer) => { session.pendingUploads.delete(resolve); resolve({ ...layer, red: decoded.red }); }, opts);
    });
  }

  async function loadTiers(session, onFirst) {
    const { pano } = session.place;
    const epoch = ++session.epoch;
    const stale = () => !alive(session) || session.epoch !== epoch;
    const src = loader.get(pano.src, 'src', {
      priority: 'high',
      onProgress: (v) => { if (alive(session) && !session.srcReady) progressFn?.(Math.min(v, 0.99)); },
    });
    let failure = null;
    try {
      const ahead = await loader.takeDecoded(pano.preview)?.catch(() => null);
      const layer = ahead ? await decodedLayer(session, ahead) : await tierLayer(session, await loader.get(pano.preview, 'preview', { priority: 'high' }));
      if (!layer || stale()) return;
      session.glow = buildGlow(layer.tex);
      show(session, layer, 'preview');
    } catch (err) { failure = err; }

    // Start sharp when we can, but never keep the visitor in the clouds for long.
    session.showNow = () => { if (session.a && !stale()) onFirst(); };
    if (session.skipping) session.showNow();
    const patience = setTimeout(session.showNow, SRC_PATIENCE[session.speed] ?? SRC_PATIENCE.full);
    try {
      const layer = await tierLayer(session, await src);
      if (!layer || stale()) return;
      if (!session.glow) session.glow = buildGlow(layer.tex);
      show(session, layer, 'src');
      failure = null;
    } catch (err) {
      failure = session.a ? null : failure ?? err;
      if (session.a && !stale()) console.warn('[pano] full-resolution tier failed, staying on the preview:', err);
    } finally {
      clearTimeout(patience);
      if (!stale()) { session.srcReady = true; session.settleSrc(); progressFn?.(1); }
    }
    if (stale()) return;
    if (failure) throw failure;
    onFirst();
    loadLife(session, stale).catch((err) => { if (!stale()) console.warn('[pano] scene stays still:', err); });

    await session.introDone;
    if (stale() || !pano.hi || !wantsHi()) return;
    try {
      const layer = await tierLayer(session, await loader.get(pano.hi, 'hi', { priority: 'low' }));
      if (layer && !stale()) show(session, layer, 'hi');
    } catch (err) {
      if (!stale()) console.warn('[pano] 8K tier unavailable:', err);
    }
  }

  // ── Life ────────────────────────────────────────────
  function emptyLayer() {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    return { tex, h: 1, red: null };
  }
  let sceneIndex = null;
  const getJSON = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); });
  const maskFiles = ({ id, masks }) => masks ?? { seg: new URL(`${id}.seg.webp`, MASKS).href, aux: new URL(`${id}.aux.webp`, MASKS).href };
  async function loadLife(session, stale) {
    const { id } = session.place;
    // The index lists the places that have a recipe, so an unwritten one costs no failed request.
    let recipe = session.place.scene;
    if (!recipe) {
      sceneIndex ??= getJSON(new URL('index.json', SCENES)).catch(() => []);
      if (!(await sceneIndex).includes(id) || stale()) return;
      recipe = await getJSON(new URL(`${id}.json`, SCENES));
    }
    const files = maskFiles(session.place);
    const bare = recipe.masks === false; // nothing but air: particles and mist need no mattes
    const [segBlob, auxBlob] = await Promise.all([...(bare ? [null, null] : [loader.get(files.seg, 'mask'), loader.get(files.aux, 'mask')]), lifeEngine.ensureCommon()]);
    if (stale()) return;
    const [seg, aux] = bare ? [emptyLayer(), emptyLayer()] : await Promise.all([
      tierLayer(session, segBlob, { data: true, thumb: [HINT_W, HINT_H] }), tierLayer(session, auxBlob, { data: true }),
    ]);
    if (!seg || !aux || stale()) { [seg, aux].forEach((l) => l && !lost && gl.deleteTexture(l.tex)); return; }
    const made = lifeEngine.createScene({ recipe, seg, aux, water: seg.red });
    session.life = made.scene;
    made.scene.setTier(lifeTier);
    await made.ready;
    invalidate();
  }

  // ── Public: preload / open / close ──────────────────
  let preloadTicket = 0;
  async function preload(place, { tier } = {}) {
    if (disposed || !place?.pano) return;
    const p = place.pano;
    // Only considering it (hover, focus): the small picture, decoded, and nothing else is disturbed.
    if (tier === 'preview') { if (s?.place !== place && next?.place !== place) await loader.decodeAhead(p.preview, 'preview'); return; }
    const keep = [p.src];
    for (const q of [s, next]) if (q) keep.push(q.place.pano.src, q.place.pano.hi, ...Object.values(maskFiles(q.place)));
    loader.cancelExcept(keep);
    const ticket = ++preloadTicket;
    // Never compete with the place on screen for bandwidth.
    if (s && s.place !== place) await s.srcSettled;
    if (disposed) return;
    if (ticket === preloadTicket) loader.get(p.src, 'src', { priority: 'low' }).catch(() => {});
    await (s?.place === place || next?.place === place ? loader.get(p.preview, 'preview') : loader.decodeAhead(p.preview, 'preview'));
  }

  function newSession(place, speed, view) {
    const session = {
      place, speed, jobs: [], pendingUploads: new Set(), epoch: 0,
      a: null, b: null, mix: 0, glow: null, tier: null, srcReady: false, life: null, lifeLevel: 0,
      introStarted: false, intro: null, skipping: false,
      hero: {
        yaw: (view?.yaw ?? place.pano.yaw ?? 0) * DEG, pitch: (view?.pitch ?? place.pano.pitch ?? 0) * DEG,
        spread: spreadOf(view?.fov ?? place.pano.fov ?? DEFAULT_FOV),
      },
    };
    session.introDone = new Promise((r) => { session.finishIntro = r; });
    session.srcSettled = new Promise((r) => { session.settleSrc = r; });
    return session;
  }

  /** Put the camera at the session's hero view and hand it the controls. */
  function takeHero(session) {
    ({ yaw, pitch } = session.hero);
    vYaw = vPitch = kYaw = kPitch = 0;
    spread = spreadTarget = clamp(session.hero.spread, minSpread(), maxSpread());
    pitch = clamp(pitch, -pitchLimit(), pitchLimit());
    driftW = driftT = 0;
    tween = null;
    pointers.clear();
    trail = [];
    if (gyro.on) alignGyro(yaw, null);
  }

  async function open(place, { intro, speed = 'full', view } = {}) {
    if (disposed) throw new Error('pano is disposed');
    if (intro === 'hop' && s) return hop(place, { view });
    while (s) await close();
    const kind = reduced.matches || place.pano.partial || intro === 'fade' ? 'fade' : 'planet';
    const session = newSession(place, speed, view);
    s = session;
    takeHero(session);

    canvas.style.transition = 'none';
    canvas.style.opacity = '1';
    resize();
    invalidate();

    const begin = () => {
      if (session.introStarted || s !== session) return;
      session.introStarted = true;
      const short = speed === 'short';
      session.intro = {
        kind, t: 0, ...PLANET[short ? 'short' : 'full'], spin: -115 * DEG,
        // Reduced motion: shortened, not removed.
        duration: reduced.matches ? 1.2 : kind === 'planet' ? PLANET[short ? 'short' : 'full'].seconds : short ? SHORT_FADE_SECONDS : FADE_SECONDS,
      };
      if (session.skipping) skip();
      invalidate();
    };
    loadTiers(session, begin).catch((err) => fail(session, err));
    await session.introDone;
    if (session.error) {
      if (s === session) release();
      throw session.error;
    }
  }

  function fail(session, err) {
    if (!alive(session)) return;
    session.error = err;
    session.settleSrc();
    session.finishIntro();
  }

  /** Jump to the end of whatever film is running, in under 300 ms, from wherever the camera is now. */
  function skip() {
    if (next) { next.skipping = true; next.showNow?.(); if (s?.curl) s.curl.fast = true; return; }
    if (!s) return;
    if (!s.introStarted) { s.skipping = true; s.showNow?.(); return; }
    if (s.intro && !s.intro.skip) { s.intro.skip = { from: s.introCam ?? camera(), t: 0, seconds: s.introCam ? SKIP_SECONDS : SKIP_FROM_CLOUD }; invalidate(); }
  }

  /** Ground to ground: this world curls up, turns into the next one, and opens again. */
  async function hop(place, { view } = {}) {
    if (disposed) throw new Error('pano is disposed');
    if (!s || closing || reduced.matches || place.pano.partial || s.place.pano.partial) {
      return open(place, { intro: place.pano.partial ? 'fade' : 'planet', speed: 'short', view });
    }
    if (s.dissolve) { await next.introDone; return hop(place, { view }); } // past the middle: finish that one first
    const old = s, session = newSession(place, 'short', view), dropped = next;
    next = session;
    if (dropped) { // changed their mind while the planet turns: same planet, other destination
      dropTextures(dropped);
      loader.cancel([dropped.place.pano.src, dropped.place.pano.hi].filter((u) => u && u !== place.pano.src && u !== place.pano.hi));
      dropped.finishIntro(); dropped.settleSrc();
    }
    if (old.intro || !old.introStarted) { skip(); next = null; await old.introDone; if (s !== old) return; next = session; }
    tween = null; vYaw = vPitch = 0; pointers.clear(); trail = [];
    if (old.curl) old.curl.dir = 1;
    else old.curl = { t: 0, dir: 1, yaw, q: currentView(), spread, spin: 0 };
    invalidate();
    loadTiers(session, () => { session.canShow = true; invalidate(); }).catch((err) => fail(session, err));
    await session.introDone;
    if (session.error) {
      if (next === session) { dropTextures(session); next = null; if (s === old && old.curl) old.curl.dir = -1; invalidate(); }
      throw session.error;
    }
  }

  /** The middle of a hop: the old planet has fully become the new one. */
  function swap() {
    const old = s, d = old.dissolve;
    s = next; next = null;
    dropTextures(old);
    loader.cancel([old.place.pano.hi]);
    old.finishIntro(); old.settleSrc();
    takeHero(s);
    s.introStarted = true;
    s.intro = { kind: 'unroll', t: 0, from: 0, duration: UNROLL_SECONDS, spin: d.yaw + d.shift - yaw };
    if (s.skipping) skip();
  }

  let closing = null;
  function close() {
    if (closing) return closing;
    if (!s) return Promise.resolve();
    if (!canRun()) { release(); return Promise.resolve(); }
    canvas.style.transition = 'opacity .45s ease-in-out';
    canvas.style.opacity = '0';
    closing = new Promise((resolve) => {
      setTimeout(() => { closing = null; release(); resolve(); }, 470);
    });
    return closing;
  }

  function release() {
    const session = s;
    s = null;
    if (next) { const n = next; next = null; dropTextures(n); loader.cancel([n.place.pano.src]); n.settleSrc(); n.finishIntro(); }
    cancelAnimationFrame(raf);
    raf = 0;
    canvas.style.opacity = '0';
    if (!session) return;
    dropTextures(session);
    loader.cancel([session.place.pano.src, session.place.pano.hi]);
    session.settleSrc();
    session.finishIntro();
    progressFn?.(1);
    width = height = canvas.width = canvas.height = 1; // hand the back buffer back too
  }

  function dropTextures(session) {
    for (const job of session.jobs) {
      job.decoded.strips.slice(job.i).forEach((b) => b.close?.());
      gl.deleteTexture(job.tex);
    }
    session.jobs.length = 0;
    session.pendingUploads.forEach((resolve) => resolve(null));
    session.pendingUploads.clear();
    if (!lost) [session.a?.tex, session.b?.tex, session.glow].forEach((t) => t && gl.deleteTexture(t));
    session.life?.dispose();
    session.life = null;
    session.a = session.b = session.glow = null;
    session.mix = 0;
  }

  // ── Input ───────────────────────────────────────────
  // The second half of an unroll already listens: what the visitor turns is added while the world finishes opening.
  const opening = (i) => !!i && i.t < 0.5 && !(i.skip?.t >= 0.5);
  const inIntro = () => !s || !!next || !!s.curl || !s.introStarted || opening(s.intro);
  const touchInput = () => { if (s?.intro) s.intro.touched = true; lastInput = clock; driftW = driftT = 0; tween = null; invalidate(); };
  const radPerPx = () => { const k = scaleOf(spread); return k * (1 + restD(k)) / (cssH / 2); };
  const yawGain = () => 1 / Math.max(0.35, Math.cos(gyro.on ? 0 : pitch));

  function moveBy(dYaw, dPitch) {
    if (gyro.on) {
      gyro.yawOff += dYaw;
      gyro.pitchOff = clamp(gyro.pitchOff + dPitch, -100 * DEG, 100 * DEG);
    } else {
      yaw += dYaw;
      const lim = pitchLimit();
      const next = clamp(pitch + dPitch, -lim, lim);
      if (next !== pitch + dPitch) vPitch = 0;
      pitch = next;
    }
  }

  const pinch = () => {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  };

  listen(canvas, 'pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (inIntro() && !(s?.intro && !next && !s.curl)) return; // a finger put down early in the unroll takes over at halfway
    try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    vYaw = vPitch = 0;
    trail = [];
    canvas.style.cursor = 'grabbing';
    touchInput();
  });

  listen(canvas, 'pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p || !s) return;
    if (inIntro()) { p.x = e.clientX; p.y = e.clientY; return; }
    const two = pointers.size === 2 ? pinch() : null;
    let dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (two) {
      const now = pinch();
      spreadTarget = spread = clamp(spread * two.d / now.d, minSpread(), maxSpread());
      dx = now.x - two.x; dy = now.y - two.y;
    } else if (pointers.size > 2) return;
    const k = radPerPx();
    const dYaw = -dx * k * yawGain(), dPitch = dy * k;
    moveBy(dYaw, dPitch);
    trail.push({ t: e.timeStamp, dYaw, dPitch });
    touchInput();
  });

  const release1 = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size === 0) {
      canvas.style.cursor = 'grab';
      // Throw velocity from the last 90 ms, so a drag that stops before release does not fling.
      const recent = trail.filter((m) => e.timeStamp - m.t < 90);
      if (recent.length > 1 && e.type === 'pointerup') {
        const span = Math.max(16, e.timeStamp - recent[0].t) / 1000;
        vYaw = clamp(recent.reduce((a, m) => a + m.dYaw, 0) / span, -5, 5);
        vPitch = clamp(recent.reduce((a, m) => a + m.dPitch, 0) / span, -3, 3);
      }
    }
    trail = [];
    touchInput();
  };
  listen(canvas, 'pointerup', release1);
  listen(canvas, 'pointercancel', release1);

  listen(canvas, 'wheel', (e) => {
    e.preventDefault();
    if (inIntro()) return;
    const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? cssH : 1;
    const d = clamp(e.deltaY * unit, -240, 240);
    spreadTarget = clamp(spreadTarget * Math.exp(d * (e.ctrlKey ? 0.009 : 0.0012)), minSpread(), maxSpread());
    touchInput();
  }, { passive: false });
  // Safari fires its own page-zoom gesture for trackpad pinches.
  listen(canvas, 'gesturestart', (e) => e.preventDefault(), { passive: false });

  const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
  listen(window, 'keydown', (e) => {
    if (!ARROWS[e.key] || !canRun() || inIntro() || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) || e.target?.isContentEditable) return;
    e.preventDefault();
    keys.add(e.key);
    vYaw = vPitch = 0;
    touchInput();
  });
  listen(window, 'keyup', (e) => { if (keys.delete(e.key)) touchInput(); });
  listen(window, 'blur', () => keys.clear());

  // ── Gyroscope ───────────────────────────────────────
  const screenAngle = () => screen.orientation?.angle ?? window.orientation ?? 0;

  function onOrientation(e) {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    gyro.target = qFromDevice(e.alpha, e.beta, e.gamma, screenAngle());
    gyro.first?.();
    if (gyro.on) invalidate();
  }

  /** Choose offsets so the phone's present pose shows the given yaw (and pitch, if given). */
  function alignGyro(toYaw, toPitch) {
    const now = yawPitchOf(gyro.q ?? gyro.target);
    gyro.yawOff = toYaw - now.yaw;
    gyro.pitchOff = toPitch == null ? 0 : clamp(toPitch - now.pitch, -100 * DEG, 100 * DEG);
  }
  const gyroView = () => qMul(qMul(qAxis(0, 1, 0, -gyro.yawOff), gyro.q), qAxis(1, 0, 0, gyro.pitchOff));

  async function enableGyro() {
    if (gyro.on) return true;
    const DOE = window.DeviceOrientationEvent;
    if (!DOE || disposed) return false;
    try {
      if (DOE.requestPermission && (await DOE.requestPermission()) !== 'granted') return false;
    } catch { return false; }
    if (!gyro.listening) { window.addEventListener('deviceorientation', onOrientation); gyro.listening = true; }
    // Desktops expose the event but never deliver a reading.
    const alive = gyro.target ? true : await new Promise((resolve) => {
      const timer = setTimeout(() => { gyro.first = null; resolve(false); }, 1200);
      gyro.first = () => { clearTimeout(timer); gyro.first = null; resolve(true); };
    });
    if (!alive || disposed) { stopListening(); return false; }
    const from = currentView();
    gyro.q = gyro.target;
    alignGyro(yaw, pitch);
    gyro.on = true;
    vYaw = vPitch = 0;
    gyro.blend = { from, t: 0 };
    touchInput();
    return true;
  }

  function stopListening() {
    window.removeEventListener('deviceorientation', onOrientation);
    gyro.listening = false;
    gyro.target = null;
  }

  function disableGyro() {
    if (!gyro.on) return;
    const from = currentView();
    const v = yawPitchOf(from);
    gyro.on = false;
    stopListening();
    yaw = v.yaw;
    pitch = clamp(v.pitch, -pitchLimit(), pitchLimit());
    vYaw = vPitch = 0;
    gyro.blend = { from, t: 0 };
    touchInput();
  }
  cleanups.push(stopListening);

  function currentView() {
    let q = gyro.on ? gyroView() : qFromYawPitch(yaw, pitch);
    if (gyro.blend) q = qSlerp(gyro.blend.from, q, smoother(gyro.blend.t));
    return q;
  }

  // ── Frame ───────────────────────────────────────────
  let lifeTier = 2;

  function simulate(dt) {
    clock += dt;
    if (s.b && (s.mix += dt / CROSSFADE) >= 1) {
      gl.deleteTexture(s.a.tex);
      s.a = s.b; s.b = null; s.mix = 0;
    }
    if (gyro.blend && (gyro.blend.t += dt / 0.8) >= 1) gyro.blend = null;
    if (gyro.on && gyro.target) gyro.q = qSlerp(gyro.q, gyro.target, 1 - Math.exp(-dt / 0.045));

    // Life wakes while the world is still unrolling, so it is already going when you land.
    if (s.life?.ready()) {
      const settled = s.introStarted && !s.curl && (!s.intro || s.intro.t > 0.35);
      const goal = settled ? lifeWanted : 0, rate = dt / (s.curl ? 0.45 : 1.8);
      s.lifeLevel += clamp(goal - s.lifeLevel, -rate, rate);
      s.life.state.level = smoother(s.lifeLevel);
      s.life.step(dt, { yaw: yaw / DEG });
    }

    if (s.curl) { simulateHop(dt); return; }
    if (s.intro) {
      const k = s.intro.skip;
      if (k) k.t += dt / k.seconds; else s.intro.t += dt / s.intro.duration;
      if ((k ? k.t : s.intro.t) >= 1) {
        if (!s.intro.touched) lastInput = clock - DRIFT_RESUME; // roll straight into the idle drift
        s.intro = null;
        s.finishIntro();
      }
      if (inIntro()) return;
    }
    if (!s.introStarted) return;

    if (tween) {
      tween.t += dt / tween.duration;
      const e = smoother(tween.t);
      yaw = lerp(tween.yaw[0], tween.yaw[1], e);
      pitch = lerp(tween.pitch[0], tween.pitch[1], e);
      spread = spreadTarget = Math.exp(lerp(tween.spread[0], tween.spread[1], e));
      if (tween.t >= 1) { const done = tween.done; tween = null; done(); }
      return;
    }

    // Keys
    const zoom = spread / 0.767;
    let kx = 0, ky = 0;
    for (const k of keys) { kx += ARROWS[k][0]; ky += ARROWS[k][1]; }
    const kEase = 1 - Math.exp(-dt / 0.14);
    kYaw += (kx * 0.9 * zoom - kYaw) * kEase;
    kPitch += (ky * 0.7 * zoom - kPitch) * kEase;
    if (keys.size) lastInput = clock;
    if (Math.abs(kYaw) + Math.abs(kPitch) > 1e-4) moveBy(kYaw * dt, kPitch * dt);

    // Inertia
    if (!pointers.size && Math.abs(vYaw) + Math.abs(vPitch) > 1e-4) {
      moveBy(vYaw * dt, vPitch * dt);
      const decay = Math.exp(-dt / 0.36);
      vYaw *= decay; vPitch *= decay;
    }

    // Zoom
    spreadTarget = clamp(spreadTarget, minSpread(), maxSpread());
    spread *= Math.pow(spreadTarget / spread, 1 - Math.exp(-dt / 0.11));
    if (!gyro.on) { const lim = pitchLimit(); pitch = clamp(pitch, -lim, lim); }

    // Left alone, the view leans slowly to one side and back; in Drift mode it keeps panning.
    if (!s.intro && !gyro.on && !pointers.size && clock - lastInput >= (autoPan ? 2.5 : DRIFT_RESUME) && (autoPan || !(reduced.matches || airless(s)))) {
      driftW = Math.min(1, driftW + dt / 3.5);
      driftT += dt;
      yaw += (autoPan || DRIFT_SPEED * Math.cos((driftT / DRIFT_PERIOD) * 2 * Math.PI)) * Math.min(1.2, zoom) * smoother(driftW) * dt;
    }
  }

  function simulateHop(dt) {
    const c = s.curl;
    if (s.dissolve) {
      const d = s.dissolve;
      d.t += dt / (c.fast ? 0.2 : DISSOLVE_SECONDS);
      d.yaw += 38 * DEG * dt;
      c.spin = d.yaw - c.yaw;
      if (d.t >= 1) swap();
      return;
    }
    c.t = Math.max(0, c.t + (c.dir * dt * (c.fast ? 3 : 1)) / CURL_SECONDS);
    if (c.dir < 0 && c.t === 0) { ({ yaw, spread } = c); s.curl = null; touchInput(); return; } // the next place failed: unfold again
    c.spin += 38 * DEG * dt * smooth(0, 0.8, c.t) * c.dir; // the planet keeps turning for as long as the next place takes to load
    if (c.t >= 1 && next?.canShow && next.a && !next.jobs.length) {
      const from = c.yaw + c.spin, arrive = next.hero.yaw - 62 * DEG; // the new planet still has 62 degrees to turn as it opens
      s.dissolve = { t: 0, yaw: from, shift: arrive - (from + 38 * DEG * DISSOLVE_SECONDS) };
    }
  }

  // Planet radius on screen, measured against the short side.
  const planetScale = () => (aspect >= 1 ? 1 / 0.52 : 1 / (0.74 * aspect));

  /** Camera for the current instant: orientation, scale, projection blend, haze. */
  function camera() {
    const rest = scaleOf(spread), intro = s.intro, sway = s.life?.ready() ? s.life.sway() : null;
    const live = () => {
      let q = currentView();
      if (sway) q = qMul(q, qMul(qMul(qAxis(0, 1, 0, -sway.yaw), qAxis(1, 0, 0, sway.pitch)), qAxis(0, 0, 1, sway.roll)));
      return q;
    };
    if (s.curl) {
      const c = s.curl, e = smoother(Math.min(1, c.t)), up = scaleOf(c.spread);
      const flat = qFromYawPitch(c.yaw + c.spin, lerp(pitch, -90 * DEG, e));
      return {
        q: qSlerp(c.q, flat, smooth(0, 0.35, c.t)), scale: Math.exp(lerp(Math.log(up), Math.log(planetScale()), smoother(Math.pow(Math.min(1, c.t), 1.25)))),
        d: lerp(restD(up), 1, Math.pow(e, 0.8)), haze: s.dissolve ? 0.46 * Math.sin(Math.PI * s.dissolve.t) : 0, hazeZoom: 0.7,
      };
    }
    if (!s.introStarted) return { q: qFromYawPitch(yaw, -90 * DEG), scale: 4, d: 1, haze: 1, hazeZoom: 1 };
    if (!intro) return { q: live(), scale: rest, d: restD(rest), haze: 0, hazeZoom: 1 };

    if (intro.skip) {
      const { from, t } = intro.skip, e = smoother(t);
      return {
        q: qSlerp(from.q, live(), e), scale: Math.exp(lerp(Math.log(from.scale), Math.log(rest), e)), d: lerp(from.d, restD(rest), e),
        haze: from.haze * (1 - smooth(0, 0.9, t)), hazeZoom: from.hazeZoom,
      };
    }
    const t = intro.t;
    if (intro.kind === 'fade') {
      const out = 1 - Math.pow(1 - t, 3);
      const scale = rest * lerp(reduced.matches ? 1.03 : 1.2, 1, out);
      return { q: live(), scale, d: restD(scale), haze: 1 - smooth(0, 0.8, t), hazeZoom: lerp(1.15, 0.85, out) };
    }

    const hopping = intro.kind === 'unroll', sec = lerp(intro.from, FILM, t);
    const u = hopping ? t : clamp((sec - intro.unrollAt) / (FILM - intro.unrollAt), 0, 1);
    const e = smoother(1 - Math.pow(1 - u, 1.45));       // the unroll, with a long soft landing
    const approach = hopping ? 0 : 0.95 * Math.pow(1 - smooth(-0.6, 3.4, sec), 1.6); // still falling as it appears
    const scale = Math.exp(lerp(Math.log(planetScale()) + approach, Math.log(rest), smoother(1 - Math.pow(1 - u, 1.75))));
    const d = lerp(1, restD(rest), Math.pow(e, 1.3));
    const lift = lerp(-90 * DEG, pitch, e);
    let q = qFromYawPitch(yaw + intro.spin * Math.pow(1 - t, hopping ? 1.5 : 2.1), lift);
    if (gyro.on || sway) q = qSlerp(q, live(), smoother((t - 0.5) / 0.5));
    return { q, scale, d, haze: hopping ? 0 : 1 - smooth(intro.from, intro.from + (1.5 - intro.from), sec), hazeZoom: Math.exp(-0.55 * sec) + 0.25 };
  }

  /** Another body without air: it comes out of black, and nothing at all moves there, not even the idle camera. */
  const airless = (session) => session?.place.body === 'moon';

  const mat = new Float32Array(9);
  let overlay = 0;

  /** Draw the current session. `grain` 0 leaves out lens effects, for stills. */
  function draw(cam, w, h, asp, grain) {
    const life = !s.dissolve && s.lifeLevel > 0 && s.life?.ready() ? s.life : overlay && s.life?.ready() ? s.life : null;
    const { p, u } = life ? life.program : viewProg;
    const d = s.dissolve, B = d ? next.a : s.b;
    gl.viewport(0, 0, w, h);
    gl.useProgram(p);
    bind(0, (d && s.b ? s.b : s.a)?.tex ?? blank);
    bind(1, B?.tex ?? blank);
    bind(2, s.glow ?? blank);
    gl.uniform1i(u.uTexA, 0);
    gl.uniform1i(u.uTexB, 1);
    gl.uniform1i(u.uGlow, 2);
    gl.uniform1f(u.uHeightA, s.a?.h ?? 1);
    gl.uniform1f(u.uHeightB, B?.h ?? 1);
    gl.uniform1f(u.uMix, d ? smooth(0, 1, d.t) : s.b ? smooth(0, 1, s.mix) : 0);
    if (u.uShiftB) gl.uniform1f(u.uShiftB, d ? d.shift / (2 * Math.PI) : 0);
    gl.uniformMatrix3fv(u.uView, false, qMat3(cam.q, mat));
    gl.uniform2f(u.uAspect, asp, 1);
    gl.uniform1f(u.uScale, cam.scale);
    gl.uniform1f(u.uD, cam.d);
    gl.uniform1f(u.uAniso, aniso);
    gl.uniform1f(u.uSharp, 0.35);
    gl.uniform1f(u.uGrain, grain);
    const live = reduced.matches ? 0 : 1, breath = airless(s) ? 0 : live;
    gl.uniform1f(u.uExposure, 1 + breath * grain * (0.014 * Math.sin(clock * 0.41) + 0.008 * Math.sin(clock * 0.93 + 1)));
    gl.uniform1f(u.uGlowAmt, 0.55 * (1 + breath * 0.14 * Math.sin(clock * 0.57)));
    if (u.uHaze) { gl.uniform1f(u.uHaze, cam.haze); gl.uniform1f(u.uHazeZoom, cam.hazeZoom); gl.uniform1f(u.uHazeDark, airless(s) ? 1 : 0); }
    gl.uniform1f(u.uSeed, live * ((Math.floor(clock * 24) * 13.37) % 911));
    if (life) {
      if (u.uOverlay) gl.uniform1i(u.uOverlay, overlay);
      life.setUniforms(u);
      life.bindAll();
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (life && !overlay) life.drawParticles(cam, mat, asp, h / 2);
  }

  function render() {
    if (!s || lost) return;
    const cam = camera();
    if (s.intro && !s.intro.skip) s.introCam = cam;
    draw(cam, width, height, aspect, 1);
    if (viewFn && !inIntro()) {
      const v = getView();
      if (!viewSent || Math.abs(v.yaw - viewSent.yaw) + Math.abs(v.pitch - viewSent.pitch) + Math.abs(v.fov - viewSent.fov) > 0.02) { viewSent = v; viewFn(v); }
    }
  }

  // ── View API ────────────────────────────────────────
  function getView() {
    let y = yaw, p = pitch;
    if (gyro.on && gyro.q) ({ yaw: y, pitch: p } = yawPitchOf(gyroView()));
    return { yaw: ((y / DEG) % 360 + 360) % 360, pitch: p / DEG, fov: fovOf(spread) };
  }

  function setView(v = {}, { animate = false } = {}) {
    if (!s) return Promise.resolve();
    tween?.done();
    tween = null;
    const y = v.yaw == null ? yaw : yaw + (((v.yaw * DEG - yaw + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    const sp = v.fov == null ? spread : clamp(spreadOf(v.fov), minSpread(), maxSpread());
    const p = clamp(v.pitch == null ? pitch : v.pitch * DEG, -pitchLimit(), pitchLimit());
    if (inIntro()) { Object.assign((next ?? s).hero, { yaw: y, pitch: p, spread: sp }); if (!next && !s.curl) { yaw = y; pitch = p; spread = spreadTarget = sp; } return Promise.resolve(); }
    vYaw = vPitch = 0; driftW = driftT = 0; lastInput = clock;
    if (gyro.on) { alignGyro(y, p); spread = spreadTarget = sp; invalidate(); return Promise.resolve(); }
    if (!animate || reduced.matches || !canRun()) { yaw = y; pitch = p; spread = spreadTarget = sp; invalidate(); return Promise.resolve(); }
    return new Promise((done) => {
      const far = Math.abs(y - yaw) + Math.abs(p - pitch);
      tween = { t: 0, duration: clamp(0.7 + far * 0.45, 0.7, 2.2), yaw: [yaw, y], pitch: [pitch, p], spread: [Math.log(spread), Math.log(sp)], done };
      invalidate();
    });
  }

  /** The current view as a still of any size: no grain, no vignette. Resolves to a canvas. */
  async function capture({ width: w = 1080, height: h = 1350 } = {}) {
    if (!s?.a || lost) throw new Error('nothing to capture');
    const max = Math.min(4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)), k = Math.min(1, max / Math.max(w, h));
    w = Math.round(w * k); h = Math.round(h * k);
    const cam = camera(), asp = w / h;
    cam.scale = spread / Math.sqrt(asp); cam.d = restDFor(cam.scale, asp); cam.haze = 0;
    const fb = gl.createFramebuffer(), rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
    draw(cam, w, h, asp, 0);
    const px = new Uint8ClampedArray(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb); gl.deleteRenderbuffer(rb);
    const out = Object.assign(document.createElement('canvas'), { width: w, height: h }), row = w * 4;
    const flipped = new Uint8ClampedArray(px.length);
    for (let y = 0; y < h; y++) flipped.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
    for (let i = 3; i < flipped.length; i += 4) flipped[i] = 255;
    out.getContext('2d').putImageData(new ImageData(flipped, w, h), 0, 0);
    return out;
  }

  /** false | true | { speed: degrees per second }. A pan keeps going until the visitor touches, then resumes. */
  function setAutoPan(v) {
    autoPan = (v === true ? 0.9 : Number(v?.speed) || 0) * DEG;
    driftW = 0;
    invalidate();
  }

  /** 0 = the photograph, 1 = full life. */
  function setLife(level) { lifeWanted = clamp(Number(level) || 0, 0, 1); invalidate(); }

  const canRun = () => active && !disposed && !lost && !document.hidden && !!s;
  /** With motion allowed the scene always breathes; with reduced motion it only draws on change. */
  const animating = () => !reduced.matches || !s.introStarted || s.intro || s.curl || s.jobs.length || s.b || gyro.blend || tween || autoPan
    || s.lifeLevel > 0 || (lifeWanted > 0 && s.life) || gyro.on || keys.size || pointers.size || Math.abs(spreadTarget / spread - 1) > 1e-3
    || Math.abs(vYaw) + Math.abs(vPitch) + Math.abs(kYaw) + Math.abs(kPitch) > 1e-3;

  // When the device cannot hold ~50 fps, give up in this order: a little resolution, the costly halves of the
  // effects, more resolution. What is on screen keeps living.
  let slow = 0, frames = 0, step = 0;
  function watchSpeed(rawDt) {
    if (rawDt > 0.25 || s.jobs.length || next?.jobs.length || s.intro) { frames = slow = 0; return; }
    frames++;
    if (rawDt > 0.0205) slow++;
    if (frames < 90) return;
    if (slow > 54 && step < 4) {
      step++;
      if (step === 2) { lifeTier = 1; s.life?.setTier(1); } else { quality *= 0.82; resize(); }
    }
    frames = slow = 0;
  }

  function frame(now) {
    raf = 0;
    if (!canRun()) return;
    const raw = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    watchSpeed(raw);
    dirty = false;
    pumpUploads(s.introStarted ? 2.5 : 9);
    if (!s) return;
    simulate(Math.min(raw, 0.05));
    if (!s) return;
    render();
    if (dirty || animating()) raf = requestAnimationFrame(frame);
    else last = 0;
  }

  function invalidate() {
    dirty = true;
    if (!raf && canRun()) { last = 0; raf = requestAnimationFrame(frame); }
  }

  function setActive(on) {
    active = !!on;
    if (active) { resize(); invalidate(); }
    else { cancelAnimationFrame(raf); raf = 0; pointers.clear(); keys.clear(); vYaw = vPitch = 0; }
  }

  // ── Environment ─────────────────────────────────────
  listen(document, 'visibilitychange', () => {
    if (document.hidden) { cancelAnimationFrame(raf); raf = 0; keys.clear(); } else invalidate();
  });
  listen(reduced, 'change', invalidate);
  listen(canvas, 'webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
    cancelAnimationFrame(raf);
    raf = 0;
    if (next) { const n = next; next = null; dropTextures(n); fail2(n); }
    if (s) { s.curl = s.dissolve = null; dropTextures(s); }
    lifeEngine.contextLost();
  });
  const fail2 = (n) => { n.error = new Error('graphics context lost'); n.settleSrc(); n.finishIntro(); };
  listen(canvas, 'webglcontextrestored', () => {
    lost = false;
    initGL();
    if (!s) return;
    const session = s;
    session.lifeLevel = 0;
    loadTiers(session, () => {
      if (!session.introStarted) { session.introStarted = true; session.finishIntro(); }
      invalidate();
    }).catch((err) => console.warn('[pano] could not restore after context loss:', err));
    invalidate();
  });
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  cleanups.push(() => ro.disconnect());

  function dispose() {
    if (disposed) return;
    release();
    disposed = true;
    cleanups.forEach((fn) => fn());
    loader.dispose();
    lifeEngine.dispose();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  }

  initGL();
  resize();

  return {
    preload, open, close, skip, hop, setActive, resize, dispose, enableGyro, disableGyro,
    getView, setView, capture, setAutoPan, setLife,
    /** True when drag, wheel and keys are listened to: normal viewing, and the second half of an unroll. */
    get interactive() { return !inIntro(); },
    onView: (fn) => { viewFn = fn; viewSent = null; },
    onLoadProgress: (fn) => { progressFn = fn; },
    /** Extras for the dev page. */
    debug: {
      gl, canvas,
      state: () => ({
        ...getView(), tier: s?.tier ?? null, intro: s?.intro?.t ?? (s?.curl ? 'hop' : null), quality, lifeTier, size: [width, height],
        gyro: gyro.on, life: s?.lifeLevel ?? 0, lifeReady: !!s?.life?.ready(),
      }),
      /** Put the camera somewhere and keep it there. */
      hold(v) { tween = null; if (v.yaw != null) yaw = v.yaw * DEG; if (v.pitch != null) pitch = v.pitch * DEG; if (v.fov != null) spread = spreadTarget = spreadOf(v.fov); lastInput = Infinity; vYaw = vPitch = 0; invalidate(); },
      setOverlay(n) { overlay = n; invalidate(); },
      setRecipe: (r) => s?.life?.setRecipe(r).then(invalidate),
      get recipe() { return s?.life?.recipe ?? null; },
      get life() { return s?.life ?? null; },
      setLifeNow(v) { lifeWanted = v; if (s) s.lifeLevel = v; invalidate(); },
      setTier(v) { lifeTier = v; s?.life?.setTier(v); },
      /** Draw exactly one frame, dt seconds later: for frame-stepped recordings (call setActive(false) first). */
      stepFrame(dt) { if (!s) return; pumpUploads(50); if (dt) simulate(dt); render(); },
      /** Canvas CSS pixel -> { yaw, pitch } and back. */
      unproject(x, y) {
        const cam = camera(), px = ((x / cssW) * 2 - 1) * aspect * cam.scale, py = (1 - (y / cssH) * 2) * cam.scale, k2 = px * px + py * py, d = cam.d;
        const tt = (d + Math.sqrt(Math.max(0, 1 + k2 * (1 - d * d)))) / (1 + k2), v = [px * tt, py * tt, d - tt], m = qMat3(cam.q, []);
        const w = [0, 1, 2].map((i) => m[i] * v[0] + m[3 + i] * v[1] + m[6 + i] * v[2]);
        return { yaw: (Math.atan2(w[0], -w[2]) / DEG + 360) % 360, pitch: Math.asin(clamp(w[1], -1, 1)) / DEG };
      },
      project(yw, pt) {
        const cam = camera(), m = qMat3(cam.q, []), y = yw * DEG, p = pt * DEG, w = [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
        const v = [0, 3, 6].map((i) => m[i] * w[0] + m[i + 1] * w[1] + m[i + 2] * w[2]), th = cam.d - v[2];
        return th < 0.05 ? null : { x: ((v[0] / th / cam.scale / aspect + 1) / 2) * cssW, y: ((1 - v[1] / th / cam.scale) / 2) * cssH };
      },
      loseContext: () => {
        const ext = gl.getExtension('WEBGL_lose_context');
        ext.loseContext();
        setTimeout(() => ext.restoreContext(), 400);
      },
    },
  };
}
