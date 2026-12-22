// The three black boxes (globe, pano, audio), created on demand. Everything they return is bounded in time and
// every v2 method is optional, so the shell runs against whatever version of a module is deployed.
import { $, wait, within } from './util.js';

export function hasWebGL() {
  if (new URLSearchParams(location.search).has('flat')) return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch { return false; }
}

// Dynamic imports are written out (not built from strings) so the import map can version them.
const LOADERS = {
  globe: () => import('../globe.js'),
  pano: () => import('../pano.js'),
  audio: () => import('../audio.js'),
};
async function load(name) {
  try { return await LOADERS[name](); } catch (err) {
    // Some browsers remember a failed import for the life of the page; a distinct URL gets a real second try.
    await wait(600);
    console.warn(`[scenes] retrying ${name}`, err);
    return import(`../${name}.js?retry=${Date.now()}`);
  }
}

export function createScenes(places, { onSelect, onHover, onInteract, onProgress, onView, onLost, onCue, sound }) {
  const made = { globe: null, pano: null, audio: null };
  const live = { globe: null, pano: null, audio: null };
  const once = (name, make) => () => (made[name] ??= make().then((x) => (live[name] = x), (err) => { made[name] = null; throw err; }));

  let intro = 'full';
  const globe = once('globe', async () => {
    const mod = await load('globe');
    let painted;
    const ready = new Promise((r) => { painted = r; });
    const g = await mod.createGlobe($('globe'), places, { onSelect, onHover, onInteract, onCue: (name) => onCue?.(name), onReady: painted, intro });
    await Promise.race([ready, wait(4000)]);
    return g;
  });
  const pano = once('pano', async () => {
    const mod = await load('pano');
    const p = mod.createPano($('pano'));
    p.setActive?.(false);
    p.onLoadProgress?.(onProgress);
    p.onView?.(onView);
    return p;
  });
  const audio = once('audio', async () => {
    const a = (await load('audio')).createAmbience();
    a.setVolume?.(sound.volume());
    a.setMuted?.(sound.muted());
    return a;
  });

  // A lost WebGL context normally comes back by itself. If it does not, the scene has to be rebuilt.
  for (const name of ['globe', 'pano']) {
    let timer = 0;
    $(name).addEventListener('webglcontextlost', () => {
      if (!live[name]) return;
      clearTimeout(timer);
      timer = setTimeout(function check() {
        if (document.hidden) { timer = setTimeout(check, 1000); return; }
        const dead = live[name];
        live[name] = made[name] = null;
        try { dead?.dispose?.(); } catch { /* already gone */ }
        onLost(name);
      }, 3000);
    }, true);
    $(name).addEventListener('webglcontextrestored', () => clearTimeout(timer), true);
  }

  return {
    live, globe, pano, audio,
    setIntro(kind) { intro = kind; },
    /** Fire and forget: warm a place, never reject. */
    preload: (place) => pano().then((p) => p.preload(place)).then(() => true, () => false),
    /** Only the small preview (<= 80 KB), for a place that is merely being considered. Never the 4k file. */
    glance(place) {
      const p = live.pano;
      if (!p || navigator.connection?.saveData) return;
      if (p.interactive !== undefined) p.preload(place, { tier: 'preview' }).catch(() => {});
      else fetch(place.pano.preview, { priority: 'low' }).then((r) => r.blob()).catch(() => {});
    },
    panoReady: () => within(pano(), 20000, 'pano module'),
    globeReady: () => within(globe(), 20000, 'globe module'),
  };
}
