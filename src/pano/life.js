// Living scenes: loads a recipe and its two masks, compiles the effects it needs, feeds them time.
import { LIFE_HEAD, LIFE_FS, PARTICLE_VS, PARTICLE_FS } from './life-shader.js';
import { VIEW_VS } from './shaders.js';
import { normalizeRecipe } from './schema.js';
import { HINT_W, HINT_H } from './life-bake.js';
import { DEG, clamp, smooth } from './math.js';

const UNIT = { seg: 4, aux: 5, hintA: 6, hintB: 7, waves: 8, noise: 9 };
const G = 9.81;
export const KINDS = {
  //          colour     metres  lit  id
  dust:      ['#fff6e4', 0.0026, 0.35, 0],   // the glow of a mote in the light, not its body; brighter than the wall behind it
  snow:      ['#ffffff', 0.0045, 1, 1],
  sand:      ['#e8c79a', 0.0014, 1, 2],
  plankton:  ['#e8f6ff', 0.0035, 1, 3],
  bubbles:   ['#eafaff', 0.0110, 1, 4],
  leaves:    ['#b8792e', 0.0260, 1, 5],
  spray:     ['#ffffff', 0.0045, 1, 6],
  fireflies: ['#d8ff7a', 0.0060, 0, 7],
};

const dirOf = (yaw, pitch) => {
  const y = yaw * DEG, p = pitch * DEG;
  return [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const linear = (hex) => rgb(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const on = (e) => (e && e.on ? e : null);
const poisson = (mean) => -Math.log(1 - Math.random() * 0.98) * mean * 0.75 + mean * 0.25;
const pointIn = (mark) => {
  const i = Math.floor(Math.random() * Math.max(1, mark.path.length - 1)), a = mark.path[i], b = mark.path[i + 1] ?? a, t = Math.random();
  const dy = ((b[0] - a[0] + 540) % 360) - 180, r = (mark.width / 2) * Math.sqrt(Math.random()), an = Math.random() * 6.283;
  return [a[0] + dy * t + r * Math.cos(an), a[1] + (b[1] - a[1]) * t + r * Math.sin(an)];
};

/** gl helpers come from pano.js: { program(vs, fs, async), bind(unit, tex), makeTexture } */
export function createLife(gl, { program, bind, getAniso }) {
  let common = null, commonPromise = null, worker = null, seq = 0;
  const pending = new Map();

  function job(name, payload = {}) {
    const inline = () => import('./life-bake.js').then((m) => (name === 'common' ? m.renderCommon() : m.renderHints(payload.recipe, payload.water)));
    if (worker === false) return inline();
    try {
      worker ??= (() => {
        const w = new Worker(new URL('./life-bake.js', import.meta.url), { type: 'module' });
        w.onmessage = ({ data }) => {
          const p = pending.get(data.id); pending.delete(data.id);
          if (data.error) p?.reject(new Error(data.error)); else p?.resolve(data.r);
        };
        w.onerror = (e) => { e.preventDefault?.(); worker = false; pending.forEach((p) => p.reject(new Error('life worker failed'))); pending.clear(); };
        return w;
      })();
    } catch { worker = false; return inline(); }
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, job: name, ...payload });
    }).catch(inline);
  }

  function texture(target, params) {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(target, t);
    for (const [k, v] of params) gl.texParameteri(target, k, v);
    return t;
  }

  let commonRaw = null;
  async function ensureCommon() {
    commonRaw ??= job('common');
    const { noise, waves } = await commonRaw;
    if (common || gl.isContextLost()) return;
    const rep = [[gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.REPEAT], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR]];
    const n = texture(gl.TEXTURE_3D, [...rep, [gl.TEXTURE_WRAP_R, gl.REPEAT]]);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, noise.size, noise.size, noise.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise.data);
    gl.generateMipmap(gl.TEXTURE_3D);
    const w = texture(gl.TEXTURE_2D, rep);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, waves.size, waves.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, waves.data);
    gl.generateMipmap(gl.TEXTURE_2D);
    common = { noise: n, waves: w };
  }

  /** Which code the recipe needs. tier: 2 full, 1 light. */
  function defines(r, tier) {
    const d = tier > 1 ? [] : ['LIGHT'];
    const water = on(r.water);
    if (on(r.stream)?.flow.length) d.push('STREAM');
    if (water) {
      d.push('WATER', `WAVE_LAYERS ${water.swell > 0 ? (tier > 1 ? 5 : 4) : tier > 1 ? 3 : 2}`);
      if (on(r.rings)) d.push('RINGS');
      if (water.lap > 0) d.push('LAP');
      if (water.carry > 0) d.push('CARRY');
    }
    if (on(r.clouds)?.speed > 0) d.push('CLOUDS');
    if (d.some((x) => x === 'STREAM' || x === 'CARRY' || x === 'CLOUDS')) d.push('CARRY2');
    if (on(r.stars)) d.push('STARS');
    if (on(r.stars) && on(r.aurora)?.at.length) d.push('AURORA');
    if (on(r.surface)) d.push('SURFACE');
    if (on(r.shade)?.strength > 0) d.push('SHADE');
    if (on(r.foliage)) d.push('FOLIAGE');
    if (on(r.heat)) d.push('HEAT');
    if (on(r.caustics)) d.push('CAUSTICS');
    if (on(r.lights)) d.push('LIGHTS');
    if (on(r.mist)?.at.length) d.push('MIST', `MIST_LAYERS ${tier > 1 ? 4 : 2}`);
    if (on(r.drift)) d.push('DRIFT');
    if (on(r.shafts)) d.push('SHAFTS');
    return d;
  }

  const programs = new Map(); // key -> entry; compiled lazily, kept while recently used
  function getProgram(key, build) {
    let e = programs.get(key);
    if (!e) {
      e = build();
      programs.set(key, e);
      if (programs.size > 5) { const [k, old] = programs.entries().next().value; programs.delete(k); gl.deleteProgram(old.p); }
    }
    return e;
  }

  /** One place's life. seg/aux are finished layers ({tex}), water is the small CPU mask. */
  function createScene({ recipe: raw, seg, aux, water }) {
    let r, hint = null, prog = null, tier = 2, dead = false, ticket = 0;
    const t0 = 60 + Math.random() * 240;      // never the same moment twice
    const st = { time: t0, level: 0, scroll: null, rings: [], nextRing: 0, meteor: null, nextMeteor: 0, turn: 0 };

    function compile() {
      const d = [...defines(r, tier)];
      const key = d.join('|');
      const head = LIFE_HEAD + d.map((x) => `#define ${x}\n`).join('');
      prog = getProgram(key, () => program(VIEW_VS, head + LIFE_FS, true));
      if (r.particles.some((p) => p.on)) getProgram('particles', () => program(PARTICLE_VS, PARTICLE_FS, true));
    }

    let lastMarks = '';
    async function setRecipe(next) {
      r = normalizeRecipe(next);
      compile();
      const marks = JSON.stringify([r.still, r.clouds?.below, r.aurora?.at, r.mist?.at, r.drift?.at, r.stream?.flow]);
      if (marks === lastMarks && hint) return;
      lastMarks = marks;
      const mine = ++ticket;
      const h = await job('hints', { recipe: r, water });
      if (dead || mine !== ticket || gl.isContextLost()) return;
      dropHints();
      const clampS = [[gl.TEXTURE_WRAP_S, gl.REPEAT], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]];
      const a = texture(gl.TEXTURE_2D, clampS);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, h.w, h.h, 0, gl.RGBA, gl.FLOAT, h.a);
      const b = texture(gl.TEXTURE_2D, clampS);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, h.w, h.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, h.b);
      hint = { a, b };
    }
    const dropHints = () => { if (hint) { gl.deleteTexture(hint.a); gl.deleteTexture(hint.b); hint = null; } };

    const windVec = (deg) => [Math.sin(deg * DEG), -Math.cos(deg * DEG)];
    const waterAt = (yaw, pitch) => {
      if (!water) return true;
      const u = Math.floor((((yaw % 360) + 360) % 360) / 360 * HINT_W) % HINT_W, v = clamp(Math.floor((90 - pitch) / 180 * HINT_H), 0, HINT_H - 1);
      return water[v * HINT_W + u] > 200;
    };

    function step(dt, view) {
      st.time += dt;
      const w = on(r.water);
      if (w) {
        const tiles = [0.7, 1.9, 5.3, 17, 47];
        st.scroll ??= tiles.map(() => Math.random());
        st.cross ??= tiles.map(() => Math.random());
        tiles.forEach((L, i) => { // each length travels at its own deep-water speed: that alone kills the "scrolling texture" look
          const len = L * w.scale, c = Math.sqrt((G * len * 0.16) / 6.2832);
          const d = (dt * c * w.speed) / len;
          st.scroll[i] = (st.scroll[i] + d) % 1;
          st.cross[i] = (st.cross[i] + d * [0.382, 0.276, 0.447, 0.317, 0.419][i]) % 1; // sideways too, or each tile would come back to its start
        });
      }
      const rg = w && on(r.rings);
      if (rg) {
        st.rings.forEach((q) => { q.age += dt; });
        st.rings = st.rings.filter((q) => q.age * 0.42 < q.size);
        if (!st.nextRing) st.nextRing = st.time + 4 + Math.random() * rg.every * 0.5;
        if (st.time > st.nextRing && st.rings.length < 3) {
          for (let k = 0; k < 12; k++) {
            const [y, p] = rg.at.length ? pointIn(rg.at[Math.floor(Math.random() * rg.at.length)]) : [view.yaw + (Math.random() - 0.5) * 80, -10 - Math.random() * 28];
            if (p > -3 || !waterAt(y, p)) continue;
            const d = dirOf(y, p), s = w.height / -d[1];
            st.rings.push({ x: d[0] * s, z: d[2] * s, age: 0, size: rg.size * (0.6 + 0.8 * Math.random()), k: rg.strength * (0.5 + 0.7 * Math.random()) });
            break;
          }
          st.nextRing = st.time + poisson(rg.every);
        }
      }
      const s = on(r.stars);
      if (s) {
        st.turn += dt * s.turn * (15 / 3600) * DEG;
        if (s.meteors > 0) {
          if (!st.nextMeteor) st.nextMeteor = st.time + 8 + Math.random() * s.meteors * 0.6;
          if (st.meteor) { st.meteor.t += dt / st.meteor.dur; if (st.meteor.t >= 1) st.meteor = null; }
          if (!st.meteor && st.time > st.nextMeteor) {
            const near = Math.random() < 0.6, y = near ? view.yaw + (Math.random() - 0.5) * 70 : Math.random() * 360, p = 24 + Math.random() * 40;
            const len = 7 + Math.random() * 18, an = Math.random() * Math.PI * 2;
            st.meteor = { a: dirOf(y, p), b: dirOf(y + Math.cos(an) * len / Math.cos(p * DEG), clamp(p + Math.sin(an) * len, 12, 85)), t: 0, dur: 0.35 + Math.random() * 0.55, k: 0.25 + 0.75 * Math.random() ** 2 };
            st.nextMeteor = st.time + poisson(s.meteors);
          }
        }
      }
    }

    const ready = () => !!(hint && common && prog?.ready());

    function setUniforms(u, view) {
      const f1 = (n, a) => u[n] && gl.uniform1f(u[n], a), f2 = (n, a, b) => u[n] && gl.uniform2f(u[n], a, b);
      const f3 = (n, v) => u[n] && gl.uniform3f(u[n], ...v), f4 = (n, a, b, c, d) => u[n] && gl.uniform4f(u[n], a, b, c, d);
      const i1 = (n, a) => u[n] && gl.uniform1i(u[n], a), v4 = (n, a) => u[`${n}[0]`] && gl.uniform4fv(u[`${n}[0]`], a);
      const T = st.time, wind = windVec(r.wind.dir), sun = dirOf(r.sun.yaw, r.sun.pitch);
      i1('uSeg', UNIT.seg); i1('uAux', UNIT.aux); i1('uHintA', UNIT.hintA); i1('uHintB', UNIT.hintB); i1('uWaves', UNIT.waves); i1('uNoise', UNIT.noise);
      f1('uTime', T); f1('uEye', r.eye); f1('uLife', st.level * r.life);
      f4('uWind', ...wind, r.wind.speed, r.wind.gust);
      f4('uSun', ...sun, r.sun.strength); f1('uSunHold', r.sun.strength > 0 ? Math.max(r.sun.hold, 0.1) * DEG : 0.0001);
      const w = on(r.water);
      if (w) {
        f4('uWaterA', w.height, w.chop, w.swell, w.scale); f4('uWaterB', w.calm, w.patches, w.reflect, w.glitter); f4('uWaterC', w.carry, w.lap, w.mirror, 0);
        f2('uWaveDir', ...windVec(w.dir < 0 ? r.wind.dir : w.dir));
        const tiles = [0.7, 1.9, 5.3, 17, 47], amp = [0.05, 0.055, 0.05, 0.05, 0.04];
        v4('uScroll', tiles.flatMap((L, i) => [st.scroll?.[i] ?? 0, st.cross?.[i] ?? 0, 1 / (L * w.scale), amp[i] * (i < 3 ? w.chop : w.swell) * 1.6]));
        v4('uRing', [0, 1, 2].flatMap((i) => {
          const q = st.rings[i];
          return q ? [q.x, q.z, q.age, 0.32 * q.k * (1 - smooth(q.size * 0.55, q.size, q.age * 0.42))] : [0, 0, 0, 0];
        }));
      }
      const s = on(r.stream);
      if (s) { f4('uStreamA', s.speed, s.detail, s.churn, s.surge); f4('uStreamB', s.clear, s.glint, 0, 0); }
      const c = on(r.clouds);
      if (c) {
        const v = windVec(c.dir < 0 ? r.wind.dir : c.dir);
        f4('uCloudsA', v[0] * c.speed * DEG, v[1] * c.speed * DEG, c.evolve, clamp(7 / Math.max(c.speed, 0.01), 12, 90));
        f2('uCloudsB', c.rock, c.above);
      }
      const sh = on(r.shade);
      if (sh) f4('uShadeA', sh.strength, 1 / sh.scale, T * sh.speed * 3 / sh.scale, sh.warmth);
      const sa = on(r.stars);
      if (sa) {
        f3('uPole', dirOf(sa.poleYaw, sa.polePitch));
        // Turn within +-2.5 degrees of the photograph, then dissolve into the next pass over 40 s of turning.
        const span = 5 * DEG, x = st.turn + span / 2, k = ((x % span) + span) % span, edge = span * 0.06;
        f4('uStarsA', sa.twinkle, k - span / 2, smooth(span - edge, span, k), k - span * 1.5);
        const m = st.meteor;
        f2('uMeteor', m?.t ?? 0, m ? m.k : 0);
        if (m) { f3('uMeteorA', m.a); f3('uMeteorB', m.b); }
      }
      const au = on(r.aurora);
      if (au) f3('uAuroraA', [au.strength, au.fold * DEG, T * au.speed]);
      const l = on(r.lights);
      if (l) {
        f2('uLightsA', l.shimmer, l.drift);
        const fa = [], fb = [], ba = [], bc = [];
        // A second point is the tower's reflection: it changes in step with the tower.
        const spots = l.facades.flatMap((m, i) => m.path.slice(0, 2).map((p) => [p, m, i * 2.1])).slice(0, 8);
        for (let i = 0; i < 8; i++) {
          const [p, m, phase] = spots[i] ?? [];
          fa.push(...(m ? [...dirOf(...p), (m.width / 2) * DEG] : [0, 0, 0, 0])); fb.push(...(m ? [m.hue * m.strength, m.period, phase, 0] : [0, 1, 0, 0]));
        }
        for (let i = 0; i < 8; i++) {
          const m = l.beacons[i];
          ba.push(...(m ? [...dirOf(...m.path[0]), m.size * DEG] : [0, 0, 0, 0]));
          const ph = m ? ((T / m.period + i * 0.37) % 1) : 0;
          bc.push(...(m ? [...linear(m.color), m.strength * smooth(0, 0.12, ph) * (1 - smooth(0.32, 0.6, ph))] : [0, 0, 0, 0]));
        }
        v4('uFacade', fa); v4('uFacadeB', fb); v4('uBeacon', ba); v4('uBeaconCol', bc);
      }
      const fo = on(r.foliage);
      if (fo && u.uFoliageA) gl.uniform3f(u.uFoliageA, fo.sway, fo.flutter, 1 / fo.scale);
      const he = on(r.heat);
      if (he && u.uHeatA) gl.uniform3f(u.uHeatA, he.strength, he.band, he.pitch);
      const ca = on(r.caustics);
      if (ca) f4('uCausticsA', ca.strength, 1 / (2.6 * ca.scale), ca.speed, ca.reach);
      if (ca) gl.uniform1f(u.uCausticsTop, ca.below >= 90 ? 2 : Math.sin(ca.below * DEG));
      const su = on(r.surface);
      if (su && u.uSurfaceA) gl.uniform3f(u.uSurfaceA, su.strength, 1 / (3.2 * su.scale), su.speed);
      const sf = on(r.shafts);
      if (sf) { f4('uShaftsA', sf.strength, 1 / sf.width, sf.speed, sf.reach * DEG); f3('uShaftsCol', linear(sf.color)); }
      const mi = on(r.mist);
      if (mi) {
        f4('uMistA', mi.strength, mi.scale, mi.near, Math.max(mi.far, mi.near * 1.2)); f3('uMistCol', linear(mi.color));
        const k = T * mi.speed * (0.04 + 0.22 * r.wind.speed) / mi.scale;
        f3('uMistMove', [wind[0] * k, T * mi.speed * 0.006, wind[1] * k]);
      }
      const dr = on(r.drift);
      if (dr) {
        f4('uDriftA', dr.strength, dr.scale, dr.stretch, dr.distance);
        f4('uDriftB', dr.ground, T * dr.speed * (0.8 + 6 * r.wind.speed), 0, 0); f3('uDriftCol', linear(dr.color));
      }
    }

    function bindAll() {
      bind(UNIT.seg, seg.tex); bind(UNIT.aux, aux.tex); bind(UNIT.hintA, hint.a); bind(UNIT.hintB, hint.b); bind(UNIT.waves, common.waves);
      gl.activeTexture(gl.TEXTURE0 + UNIT.noise); gl.bindTexture(gl.TEXTURE_3D, common.noise); gl.activeTexture(gl.TEXTURE3);
    }

    function drawParticles(cam, mat, aspect, halfPx) {
      const list = r.particles.filter((p) => p.on);
      if (!list.length || st.level * r.life <= 0) return;
      const P = programs.get('particles');
      if (!P?.ready()) return;
      const { p, u } = P;
      gl.useProgram(p);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniformMatrix3fv(u.uView, false, mat);
      gl.uniform1f(u.uScale, cam.scale); gl.uniform1f(u.uD, cam.d); gl.uniform2f(u.uAspect, aspect, 1); gl.uniform1f(u.uPx, halfPx);
      gl.uniform1f(u.uTime, st.time % 5000); gl.uniform1f(u.uEye, r.eye); gl.uniform1f(u.uLife, st.level * r.life);
      gl.uniform1i(u.uTexA, 0); gl.uniform1i(u.uAux, UNIT.aux); if (u.uSeg) gl.uniform1i(u.uSeg, UNIT.seg);
      gl.uniform4f(u.uWind, ...windVec(r.wind.dir), r.wind.speed, r.wind.gust);
      list.forEach((q, i) => {
        const [col, size, lit, id] = KINDS[q.kind];
        gl.uniform1i(u.uKind, id); gl.uniform1f(u.uSeedP, i * 1.7); gl.uniform1f(u.uLit, lit); gl.uniform1f(u.uTop, q.below >= 90 ? 2 : Math.sin(q.below * DEG));
        gl.uniform3f(u.uColor, ...rgb(q.color || col));
        gl.uniform4f(u.uPA, q.range, size * q.size, q.speed, q.opacity);
        const o = q.at.slice(0, 16);
        gl.uniform1i(u.uOrigins, o.length);
        if (o.length) gl.uniform4fv(u['uOrigin[0]'], o.flatMap((m) => [...dirOf(...m.path[Math.floor(m.path.length / 2)]), m.width * DEG]));
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.round(q.count * (tier > 1 ? 1 : 0.6)));
      });
      gl.disable(gl.BLEND);
    }

    function dispose() {
      dead = true; ticket++;
      if (gl.isContextLost()) return;
      dropHints();
      gl.deleteTexture(seg.tex); gl.deleteTexture(aux.tex);
    }

    const scene = {
      state: st, ready, step, setUniforms, bindAll, drawParticles, dispose, setRecipe,
      get recipe() { return r; },
      get program() { return prog; },
      setTier(v) { if (v !== tier) { tier = v; compile(); } },
      /** Extra camera motion in radians: { yaw, pitch, roll } */
      sway() {
        const c = on(r.camera), T = st.time;
        if (!c) return null;
        const w = 6.2832 / c.period, a = c.sway * DEG * st.level * r.life;
        return {
          yaw: a * (0.6 * Math.sin(w * T * 0.71 + 1) + 0.4 * Math.sin(w * T * 0.31)),
          pitch: a * (0.6 * Math.sin(w * T) + 0.35 * Math.sin(w * T * 0.53 + 2)),
          roll: a * (0.7 * Math.sin(w * T * 0.83 + 0.5) + 0.3 * Math.sin(w * T * 0.37)),
        };
      },
    };
    return { scene, ready: setRecipe(raw) };
  }

  function contextLost() { common = null; programs.clear(); }
  function dispose() { if (worker) worker.terminate(); worker = false; pending.clear(); }
  return { ensureCommon, createScene, contextLost, dispose };
}
