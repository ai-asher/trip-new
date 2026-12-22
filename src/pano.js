// 360 panorama scene: "little planet" arrival, look-around, progressive tiers. Raw WebGL2, one full-screen triangle.
import { VIEW_VS, VIEW_FS, GLOW_FS } from './pano/shaders.js';
import { createLoader } from './pano/loader.js';
import {
  DEG, clamp, lerp, smooth, smoother,
  qAxis, qMul, qSlerp, qMat3, qFromYawPitch, yawPitchOf, qFromDevice,
} from './pano/math.js';

const MAX_DPR = 2;
const PLANET_SECONDS = 5.2;       // haze clears, planet turns, then ~3 s of unrolling
const FADE_SECONDS = 2.6;
const DRIFT_SPEED = 0.55 * DEG;   // rad/s
const DRIFT_RESUME = 5;           // s after the last input
const SRC_PATIENCE = 1800;        // ms the haze waits for the 4096 tier before starting on the preview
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

  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
      const logs = gl.getAttachedShaders(p).map((s) => gl.getShaderInfoLog(s)).join('\n');
      throw new Error(`pano shader: ${gl.getProgramInfoLog(p)}\n${logs}`);
    }
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) {
      const { name } = gl.getActiveUniform(p, i);
      u[name] = gl.getUniformLocation(p, name);
    }
    return { p, u };
  }

  function initGL() {
    maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    anisoExt = gl.getExtension('EXT_texture_filter_anisotropic');
    aniso = anisoExt ? Math.min(coarse() ? 8 : 16, gl.getParameter(anisoExt.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;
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

  // ── State ───────────────────────────────────────────
  let s = null;                   // current session (one opened place)
  let active = true, raf = 0, dirty = true, disposed = false;
  let last = 0, clock = 0;
  let progressFn = null;

  let width = 1, height = 1, cssW = 1, cssH = 1, aspect = 1, quality = 1;
  let baseScale = 0.6;

  let yaw = 0, pitch = 0;         // rad
  let vYaw = 0, vPitch = 0;       // inertia, rad/s
  let zoom = 1, zoomTarget = 1;   // multiplies baseScale
  let lastInput = -1e9, driftW = 0;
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
    // Wide screens: ~62 deg vertical. Tall phones: a taller field so the view still feels wide.
    baseScale = lerp(0.88, 0.6, smooth(0.5, 1.5, aspect));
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

  const minZoom = () => (s?.tier === 'hi' ? 0.2 : 0.32) / baseScale;
  const maxZoom = () => Math.max(1, Math.min(1.25, 1.9 / Math.max(aspect, 1)) / baseScale);
  function pitchLimit() {
    if (!s?.place.pano.partial) return 89.5 * DEG;
    return Math.max(4 * DEG, PARTIAL_LIMIT - Math.atan(baseScale * zoom));
  }
  /** A little spherical blend at wide angles keeps the corners from stretching. */
  const restD = (scale) => 0.42 * smooth(0.8, 1.9, scale * Math.max(aspect, 1));

  // ── Tiers ───────────────────────────────────────────
  function upload(session, decoded, onDone) {
    const levels = Math.floor(Math.log2(Math.max(decoded.width, decoded.height))) + 1;
    const tex = makeTexture(decoded.width, decoded.height, gl.SRGB8_ALPHA8, levels);
    if (anisoExt) gl.texParameterf(gl.TEXTURE_2D, anisoExt.TEXTURE_MAX_ANISOTROPY_EXT, aniso);
    session.jobs.push({ tex, decoded, i: 0, onDone });
    invalidate();
  }

  function pumpUploads(budgetMs) {
    const start = performance.now();
    while (s?.jobs.length && performance.now() - start < budgetMs) {
      const job = s.jobs[0];
      const { strips, rows, height: h } = job.decoded;
      gl.bindTexture(gl.TEXTURE_2D, job.tex);
      if (job.i < strips.length) {
        const strip = strips[job.i];
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, job.i * rows, gl.RGBA, gl.UNSIGNED_BYTE, strip);
        strip.close?.();
        job.i++;
      } else {
        gl.generateMipmap(gl.TEXTURE_2D);
        s.jobs.shift();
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
  async function tierLayer(session, blob) {
    const decoded = await loader.decode(blob);
    if (s !== session || lost) { decoded.strips.forEach((b) => b.close?.()); return null; }
    if (decoded.width > maxTex) { decoded.strips.forEach((b) => b.close?.()); throw new Error('panorama exceeds MAX_TEXTURE_SIZE'); }
    return new Promise((resolve) => {
      session.pendingUploads.add(resolve);
      upload(session, decoded, (layer) => { session.pendingUploads.delete(resolve); resolve(layer); });
    });
  }

  async function loadTiers(session, onFirst) {
    const { pano } = session.place;
    const epoch = ++session.epoch;
    const stale = () => s !== session || session.epoch !== epoch;
    const src = loader.get(pano.src, 'src', {
      priority: 'high',
      onProgress: (v) => { if (s === session && !session.srcReady) progressFn?.(Math.min(v, 0.99)); },
    });
    let failure = null;
    try {
      const layer = await tierLayer(session, await loader.get(pano.preview, 'preview', { priority: 'high' }));
      if (!layer || stale()) return;
      session.glow = buildGlow(layer.tex);
      show(session, layer, 'preview');
    } catch (err) { failure = err; }

    // Start sharp when we can, but never keep the visitor in the clouds for long.
    const patience = setTimeout(() => { if (session.a) onFirst(); }, SRC_PATIENCE);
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

    await session.introDone;
    if (stale() || !pano.hi || !wantsHi()) return;
    try {
      const layer = await tierLayer(session, await loader.get(pano.hi, 'hi', { priority: 'low' }));
      if (layer && !stale()) show(session, layer, 'hi');
    } catch (err) {
      if (!stale()) console.warn('[pano] 8K tier unavailable:', err);
    }
  }

  // ── Public: preload / open / close ──────────────────
  let preloadTicket = 0;
  async function preload(place) {
    if (disposed || !place?.pano) return;
    const p = place.pano;
    const keep = [p.src];
    if (s) keep.push(s.place.pano.src, s.place.pano.hi);
    loader.cancelExcept(keep);
    const ticket = ++preloadTicket;
    // Never compete with the place on screen for bandwidth.
    if (s && s.place !== place) await s.srcSettled;
    if (disposed) return;
    if (ticket === preloadTicket) loader.get(p.src, 'src', { priority: 'low' }).catch(() => {});
    await loader.get(p.preview, 'preview');
  }

  async function open(place, { intro } = {}) {
    if (disposed) throw new Error('pano is disposed');
    while (s) await close();
    const kind = reduced.matches || place.pano.partial || intro === 'fade' ? 'fade' : 'planet';
    const session = {
      place, jobs: [], pendingUploads: new Set(), epoch: 0,
      a: null, b: null, mix: 0, glow: null, tier: null, srcReady: false,
      haze: 1, introStarted: false, intro: null,
    };
    session.introDone = new Promise((r) => { session.finishIntro = r; });
    session.srcSettled = new Promise((r) => { session.settleSrc = r; });
    s = session;

    yaw = (place.pano.yaw || 0) * DEG;
    pitch = 0;
    vYaw = vPitch = kYaw = kPitch = 0;
    zoom = zoomTarget = 1;
    driftW = 0;
    pointers.clear();
    trail = [];
    if (gyro.on) alignGyro(yaw, null);

    canvas.style.transition = 'none';
    canvas.style.opacity = '1';
    resize();
    invalidate();

    const begin = () => {
      if (session.introStarted || s !== session) return;
      session.introStarted = true;
      session.intro = {
        kind, t: 0,
        // Reduced motion: shortened, not removed.
        duration: kind === 'planet' ? PLANET_SECONDS : reduced.matches ? 1.2 : FADE_SECONDS,
        yaw,
      };
      invalidate();
    };
    loadTiers(session, begin).catch((err) => {
      if (s === session) { session.error = err; session.settleSrc(); session.finishIntro(); }
    });
    await session.introDone;
    if (session.error) {
      if (s === session) release();
      throw session.error;
    }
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
    session.a = session.b = session.glow = null;
    session.mix = 0;
  }

  // ── Input ───────────────────────────────────────────
  const inIntro = () => !s || !s.introStarted || !!s.intro;
  const touchInput = () => { lastInput = clock; driftW = 0; invalidate(); };
  const radPerPx = () => { const k = baseScale * zoom; return k * (1 + restD(k)) / (cssH / 2); };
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

  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  };

  listen(canvas, 'pointerdown', (e) => {
    if (inIntro() || (e.pointerType === 'mouse' && e.button !== 0)) return;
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
    const two = pointers.size === 2 ? spread() : null;
    let dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (two) {
      const now = spread();
      zoomTarget = zoom = clamp(zoom * two.d / now.d, minZoom(), maxZoom());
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
    zoomTarget = clamp(zoomTarget * Math.exp(d * (e.ctrlKey ? 0.009 : 0.0012)), minZoom(), maxZoom());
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
  function simulate(dt) {
    clock += dt;
    if (s.b && (s.mix += dt / CROSSFADE) >= 1) {
      gl.deleteTexture(s.a.tex);
      s.a = s.b; s.b = null; s.mix = 0;
    }
    if (gyro.blend && (gyro.blend.t += dt / 0.8) >= 1) gyro.blend = null;
    if (gyro.on && gyro.target) gyro.q = qSlerp(gyro.q, gyro.target, 1 - Math.exp(-dt / 0.045));

    if (s.intro) {
      s.intro.t += dt / s.intro.duration;
      if (s.intro.t >= 1) {
        s.intro = null;
        s.haze = 0;
        lastInput = clock - DRIFT_RESUME; // roll straight into the idle drift
        s.finishIntro();
      }
      return;
    }
    if (!s.introStarted) return;

    // Keys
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
    zoomTarget = clamp(zoomTarget, minZoom(), maxZoom());
    zoom *= Math.pow(zoomTarget / zoom, 1 - Math.exp(-dt / 0.11));
    if (!gyro.on) { const lim = pitchLimit(); pitch = clamp(pitch, -lim, lim); }

    // Idle drift
    const drifting = !reduced.matches && !gyro.on && !pointers.size && clock - lastInput >= DRIFT_RESUME;
    if (drifting) {
      driftW = Math.min(1, driftW + dt / 3.5);
      yaw += DRIFT_SPEED * zoom * smoother(driftW) * dt;
    }
  }

  /** Camera for the current instant: orientation, scale, projection blend, haze. */
  function camera() {
    const rest = baseScale * zoom;
    const intro = s.intro;
    if (!s.introStarted) return { q: qFromYawPitch(yaw, -90 * DEG), scale: 4, d: 1, haze: 1, hazeZoom: 1 };
    if (!intro) return { q: currentView(), scale: rest, d: restD(rest), haze: 0, hazeZoom: 1 };

    const t = intro.t;
    if (intro.kind === 'fade') {
      const out = 1 - Math.pow(1 - t, 3);
      const push = reduced.matches ? 1.03 : 1.2;
      const scale = rest * lerp(push, 1, out);
      return { q: currentView(), scale, d: restD(scale), haze: 1 - smooth(0, 0.8, t), hazeZoom: lerp(1.15, 0.85, out) };
    }

    const sec = t * PLANET_SECONDS;
    const u = clamp((sec - 1.45) / (PLANET_SECONDS - 1.45), 0, 1);
    const e = smoother(1 - Math.pow(1 - u, 1.45));       // the unroll, with a long soft landing
    // Planet radius on screen, measured against the short side.
    const planet = aspect >= 1 ? 1 / 0.52 : 1 / (0.74 * aspect);
    const approach = 0.95 * Math.pow(1 - smooth(-0.6, 3.4, sec), 1.6); // still falling as it appears
    const scale = Math.exp(lerp(Math.log(planet) + approach, Math.log(rest), smoother(1 - Math.pow(1 - u, 1.75))));
    const d = lerp(1, restD(rest), Math.pow(e, 1.3));
    const lift = lerp(-90 * DEG, pitch, e);
    const spin = -115 * DEG * Math.pow(1 - t, 2.1);
    let q = qFromYawPitch(yaw + spin, lift);
    if (gyro.on) q = qSlerp(q, gyroView(), smoother((t - 0.5) / 0.5));
    return { q, scale, d, haze: 1 - smooth(0, 1.5, sec), hazeZoom: Math.exp(-0.55 * sec) + 0.25 };
  }

  const mat = new Float32Array(9);
  function render() {
    if (!s || lost) return;
    const cam = camera();
    s.cam = cam;
    const { p, u } = viewProg;
    gl.viewport(0, 0, width, height);
    gl.useProgram(p);
    bind(0, s.a?.tex ?? blank);
    bind(1, s.b?.tex ?? blank);
    bind(2, s.glow ?? blank);
    gl.uniform1i(u.uTexA, 0);
    gl.uniform1i(u.uTexB, 1);
    gl.uniform1i(u.uGlow, 2);
    gl.uniform1f(u.uHeightA, s.a?.h ?? 1);
    gl.uniform1f(u.uHeightB, s.b?.h ?? 1);
    gl.uniform1f(u.uMix, s.b ? smooth(0, 1, s.mix) : 0);
    gl.uniformMatrix3fv(u.uView, false, qMat3(cam.q, mat));
    gl.uniform2f(u.uAspect, aspect, 1);
    gl.uniform1f(u.uScale, cam.scale);
    gl.uniform1f(u.uD, cam.d);
    gl.uniform1f(u.uAniso, aniso);
    gl.uniform1f(u.uSharp, 0.35);
    const live = reduced.matches ? 0 : 1;
    gl.uniform1f(u.uExposure, 1 + live * (0.014 * Math.sin(clock * 0.41) + 0.008 * Math.sin(clock * 0.93 + 1)));
    gl.uniform1f(u.uGlowAmt, 0.55 * (1 + live * 0.14 * Math.sin(clock * 0.57)));
    gl.uniform1f(u.uHaze, cam.haze);
    gl.uniform1f(u.uHazeZoom, cam.hazeZoom);
    gl.uniform1f(u.uSeed, live * ((Math.floor(clock * 24) * 13.37) % 911));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  const canRun = () => active && !disposed && !lost && !document.hidden && !!s;
  /** With motion allowed the scene always breathes; with reduced motion it only draws on change. */
  const animating = () => !reduced.matches || !s.introStarted || s.intro || s.jobs.length || s.b || gyro.blend
    || gyro.on || keys.size || pointers.size || Math.abs(zoomTarget / zoom - 1) > 1e-3
    || Math.abs(vYaw) + Math.abs(vPitch) + Math.abs(kYaw) + Math.abs(kPitch) > 1e-3;

  // Lower the internal resolution if the device cannot hold ~50 fps.
  let slow = 0, frames = 0;
  function watchSpeed(rawDt) {
    if (rawDt > 0.25 || s.jobs.length) return;
    frames++;
    if (rawDt > 0.0205) slow++;
    if (frames < 90) return;
    if (slow > 54 && quality > 0.6) { quality *= 0.8; resize(); }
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
    if (s) dropTextures(s);
  });
  listen(canvas, 'webglcontextrestored', () => {
    lost = false;
    initGL();
    if (!s) return;
    const session = s;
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
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.remove();
  }

  initGL();
  resize();

  return {
    preload, open, close, setActive, resize, dispose, enableGyro, disableGyro,
    onLoadProgress: (fn) => { progressFn = fn; },
    /** Extras for the dev page: read or place the camera (degrees), freeze the intro, inspect state. */
    debug: {
      state: () => ({
        yaw: ((yaw / DEG) % 360 + 360) % 360, pitch: pitch / DEG, fov: 2 * Math.atan(baseScale * zoom) / DEG,
        tier: s?.tier ?? null, intro: s?.intro?.t ?? null, quality, size: [width, height], gyro: gyro.on,
      }),
      setView({ yaw: y, pitch: p, fov, hold = true }) {
        if (y != null) yaw = y * DEG;
        if (p != null) pitch = p * DEG;
        if (fov != null) zoom = zoomTarget = Math.tan(fov * DEG / 2) / baseScale;
        lastInput = hold ? Infinity : clock;
        vYaw = vPitch = 0;
        invalidate();
      },
      loseContext: () => {
        const ext = gl.getExtension('WEBGL_lose_context');
        ext.loseContext();
        setTimeout(() => ext.restoreContext(), 400);
      },
      gl,
    },
  };
}
