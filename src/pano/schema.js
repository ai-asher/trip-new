// The living-scene recipe: every effect, every parameter, its range and default.
// Single source of truth for the engine (clamping), the dev page (sliders) and docs/SCENES.md.

const n = (def, min, max, doc) => ({ type: 'number', def, min, max, doc });
const color = (def, doc) => ({ type: 'color', def, doc });
const pick = (def, options, doc) => ({ type: 'enum', def, options, doc });
const marks = (doc, extra = {}) => ({ type: 'marks', def: [], doc, extra });

export const EFFECTS = {
  wind: {
    label: '风', always: true, doc: 'One wind for the whole place. Clouds, leaves, mist, drift and particles all read it.',
    params: {
      dir: n(90, 0, 360, 'yaw the wind blows TOWARDS'),
      speed: n(0.4, 0, 1, '0 still air, 0.3 breeze, 1 gale'),
      gust: n(0.4, 0, 1, 'how uneven it is'),
    },
  },
  sun: {
    label: '太阳', always: true, doc: 'Where the light comes from. Needed by glitter, shafts and caustics; clouds stop drifting around it.',
    params: {
      yaw: n(0, 0, 360, ''), pitch: n(40, -10, 90, ''),
      strength: n(0, 0, 1, '0 = no visible sun'),
      hold: n(8, 0, 40, 'radius in degrees around the sun where the sky stays put'),
    },
  },
  camera: {
    label: '机位', doc: 'The body of the visitor: a boat or a diver sways, a person on rock does not.',
    params: {
      sway: n(0.3, 0, 1.5, 'degrees'), period: n(7, 3, 20, 'seconds'),
    },
  },
  water: {
    label: '水面', mask: 'water', doc: 'Level water seen from above: river, lake, sea. Waves live on the real water plane, so they foreshorten correctly.',
    params: {
      height: n(1.6, 0.3, 600, 'camera height above the water, metres: sets the scale of every wave'),
      chop: n(0.25, 0, 1, 'steepness of the small ripples'),
      swell: n(0, 0, 1, 'steepness of the long waves'),
      scale: n(1, 0.2, 6, 'wave length multiplier'),
      dir: n(-1, -1, 360, 'travel direction of the waves; -1 = wind'),
      speed: n(1, 0, 2, 'tempo; 1 is physical'),
      calm: n(0.5, 0, 1, 'how much of the photo\'s own frozen ripple is smoothed away'),
      patches: n(0.5, 0, 1, 'cat\'s paws: calm and ruffled areas wandering over the surface'),
      mirror: n(1, 0, 1, 'is what you see on the water a reflection? 1 = calm river or lake, 0.1 = sea, foam, clear water over a bed'),
      reflect: n(1, 0, 2, 'strength of the changing sky reflection'),
      glitter: n(0, 0, 1, 'sun sparkle (needs sun.strength)'),
      carry: n(0, 0, 1, 'move the photo\'s own wave texture along with the waves (open sea)'),
      lap: n(0, 0, 1, 'slow wash in and out along the shore'),
    },
  },
  rings: {
    label: '涟漪', mask: 'water', doc: 'Now and then one ring spreads (a fish, a drop). Needs `water`.',
    params: {
      every: n(28, 6, 180, 'mean seconds between rings'), strength: n(0.5, 0, 1, ''), size: n(2.5, 0.3, 12, 'metres at the end of its life'),
      at: marks('where rings may start; empty = anywhere on the water ahead'),
    },
  },
  stream: {
    label: '急流', mask: 'water', doc: 'Running water. Draw `flow` strokes downstream; the engine bends them around everything that is not water.',
    params: {
      speed: n(1, 0, 3, 'multiplies the speed of all strokes'),
      detail: n(1, 0, 1.5, 'contrast of the moving texture'),
      churn: n(0.5, 0, 1, 'fresh turbulence, so no two seconds repeat'),
      surge: n(0.3, 0, 1, 'pulses of more and less water running downstream'),
      clear: n(0.5, 0, 1, 'where the water is transparent, keep the bed still and move only the light on it'),
      glint: n(0.4, 0, 1, 'sky light on the moving surface'),
      flow: marks('downstream strokes', { speed: n(12, 0.2, 60, 'degrees per second') }),
    },
  },
  clouds: {
    label: '云', mask: 'sky', doc: 'The clouds in the photo drift with the wind on a level ceiling: fast overhead, slow at the horizon.',
    params: {
      speed: n(0.3, 0, 2, 'degrees per second overhead'),
      evolve: n(0.4, 0, 1, 'billowing while they drift'),
      dir: n(-1, -1, 360, '-1 = wind'),
      above: n(1, 0, 1, '0 = the sky itself is clear and stays put; only `below` moves'),
      rock: n(0.16, 0.01, 0.6, 'for `below`: what is darker than this is rock, not cloud; lower it at dusk'),
      below: marks('a sea of cloud under you: the photographed cloud there drifts too. Stay on the cloud; dark rock inside the stroke is left alone'),
    },
  },
  shade: {
    label: '光影', mask: 'land', doc: 'Cloud shadows crossing the land and water.',
    params: {
      strength: n(0.25, 0, 0.7, ''), scale: n(1, 0.2, 5, 'size of the shadows'), speed: n(0.5, 0, 2, ''),
      warmth: n(0.3, 0, 1, 'how much shadows turn cool'),
    },
  },
  stars: {
    label: '星空', mask: 'sky', doc: 'Scintillation of the real stars in the photo, stronger near the horizon; the sky turns; a rare meteor.',
    params: {
      twinkle: n(0.6, 0, 1, ''), turn: n(1, 0, 10, 'sky rotation; 1 = true speed (15° per hour)'),
      poleYaw: n(0, 0, 360, 'yaw of the celestial pole'), polePitch: n(30, -90, 90, 'its height; negative = pole below the horizon'),
      meteors: n(70, 0, 600, 'mean seconds between meteors; 0 = none'),
    },
  },
  aurora: {
    label: '极光', mask: 'sky', doc: 'The aurora in the photo folds and slides like slow drapery, with fine upright rays travelling along it; the stars in front stay put. Its colours are never changed. Needs `stars`.',
    params: {
      strength: n(0.5, 0, 1, 'how much the rays brighten and dim'), fold: n(1.5, 0, 5, 'how far the curtains swing, degrees'),
      speed: n(1, 0, 3, '1 = a calm display'), at: marks('the curtains'),
    },
  },
  lights: {
    label: '灯火', mask: 'lights', doc: 'Artificial light: slow drift, far shimmer, LED facades that change colour, beacons.',
    params: {
      shimmer: n(0.3, 0, 1, 'heat shimmer of far small lights'), drift: n(0.2, 0, 1, 'slow change of brightness from building to building'),
      facades: marks('LED towers whose colour moves: one point on the tower, a second on its reflection if there is one', { hue: n(0.5, 0, 1, 'how far the hue travels'), period: n(18, 4, 90, 'seconds') }),
      beacons: marks('single lamps (aviation lights, buoys)', { color: color('#ff3020', ''), period: n(2.4, 0.6, 12, 'seconds'), size: n(0.25, 0.05, 2, 'degrees') }),
    },
  },
  mist: {
    label: '雾气', doc: 'Layers of mist standing in the scene, hidden behind whatever is nearer.',
    params: {
      strength: n(0.3, 0, 1, ''), scale: n(1, 0.2, 5, 'size of the wisps'), speed: n(0.5, 0, 3, ''),
      near: n(2, 0.5, 60, 'distance of the nearest layer, metres'), far: n(20, 2, 400, 'distance of the farthest layer'),
      color: color('#e8eef4', ''), at: marks('where it hangs'),
    },
  },
  drift: {
    label: '风吹雪/沙', doc: 'Snow or sand lifted off a ridge or running over the ground in ropes, along the wind.',
    params: {
      strength: n(0.4, 0, 1, ''), scale: n(1, 0.2, 5, ''), speed: n(1, 0, 3, ''), stretch: n(6, 1, 16, 'how rope-like'),
      distance: n(12, 0.5, 400, 'distance of the plumes in `at`, metres'), ground: n(0, 0, 1, 'how much also runs over the ground'),
      color: color('#f4f1ea', ''), at: marks('ridges it blows from; make the stroke cover the plume, not only the ridge'),
    },
  },
  foliage: {
    label: '草木', mask: 'vegetation', doc: 'Leaves stirring. Tiny on purpose: a photograph cannot bend, it can only tremble.',
    params: {
      sway: n(0.4, 0, 1, 'movement'), flutter: n(0.4, 0, 1, 'light flicking on turning leaves'), scale: n(1, 0.3, 4, 'size of what moves together'),
    },
  },
  heat: {
    label: '热浪', doc: 'Shimmer over hot ground near the horizon.',
    params: { strength: n(0.3, 0, 1, ''), band: n(3, 0.5, 12, 'degrees either side'), pitch: n(-1, -20, 20, 'centre of the band') },
  },
  caustics: {
    label: '水下光纹', doc: 'Sunlight focused by the surface, moving over the sea bed.',
    params: { strength: n(0.5, 0, 1, ''), scale: n(1, 0.2, 5, ''), speed: n(1, 0, 3, ''), reach: n(12, 2, 60, 'metres before it fades'), below: n(90, -45, 90, 'only below this pitch; for a photo half above and half under water') },
  },
  surface: {
    label: '水下水面', mask: 'water or sky', doc: 'Underwater only: the surface seen from below. With it on, `water` in the mask means open water, and caustics leave it alone.',
    params: { strength: n(0.5, 0, 1, ''), scale: n(1, 0.2, 5, ''), speed: n(1, 0, 3, '') },
  },
  shafts: {
    label: '光束', doc: 'Beams spreading from the sun through water, mist or canopy.',
    params: { strength: n(0.3, 0, 1, ''), width: n(1, 0.2, 5, ''), speed: n(1, 0, 3, ''), reach: n(50, 10, 140, 'degrees from the sun'), color: color('#ffffff', '') },
  },
  particles: {
    label: '微粒', list: true, max: 3, doc: 'Real points in the space around the visitor. Up to three kinds.',
    params: {
      kind: pick('dust', ['dust', 'snow', 'sand', 'plankton', 'bubbles', 'leaves', 'spray', 'fireflies'], ''),
      count: n(120, 1, 500, 'around the whole visitor'), size: n(1, 0.3, 4, ''), speed: n(1, 0, 3, ''), opacity: n(0.6, 0, 1, ''),
      range: n(6, 1, 40, 'metres'), below: n(90, -45, 90, 'only below this pitch (half-submerged photos)'), color: color('', 'empty = the kind\'s own'), at: marks('origins (bubbles, leaves, spray); empty = everywhere'),
    },
  },
};

/** Metres at which the depth map reads 1. Normally the camera height; if the mask's json has nadirOverNear well above 1, height / nadirOverNear. */
export const EYE = { def: 1.6, min: 0.3, max: 300 };

export const MARK = {
  width: n(6, 0.3, 60, 'degrees'),
  strength: n(1, 0, 1, ''),
};

const num = (v, s) => (Number.isFinite(+v) && v !== null && v !== '' ? Math.min(s.max, Math.max(s.min, +v)) : s.def);

function cleanMarks(list, extra) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 64).map((m) => {
    const path = (Array.isArray(m?.path) ? m.path : []).slice(0, 64)
      .filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
      .map(([y, p]) => [((y % 360) + 360) % 360, Math.min(90, Math.max(-90, p))]);
    const out = { path, width: num(m?.width, MARK.width), strength: num(m?.strength, MARK.strength) };
    for (const [k, s] of Object.entries(extra)) out[k] = cleanValue(m?.[k], s);
    return out;
  }).filter((m) => m.path.length);
}

function cleanValue(v, s) {
  if (s.type === 'number') return num(v, s);
  if (s.type === 'color') return /^#[0-9a-f]{6}$/i.test(v) ? v : s.def;
  if (s.type === 'enum') return s.options.includes(v) ? v : s.def;
  return cleanMarks(v, s.extra);
}

const cleanEffect = (raw, spec) => {
  const out = { on: raw?.on !== false };
  for (const [k, s] of Object.entries(spec.params)) out[k] = cleanValue(raw?.[k], s);
  return out;
};

/** Any JSON in, a complete and bounded recipe out. Effects that are absent stay absent (null). */
export function normalizeRecipe(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const out = { life: num(r.life, { def: 1, min: 0, max: 1 }), eye: num(r.eye, EYE), still: cleanMarks(r.still, {}) };
  if (r.masks === false) out.masks = false;
  if (typeof r.notes === 'string' && r.notes.trim()) out.notes = r.notes.slice(0, 2000); // for authors; the engine never reads it
  for (const [name, spec] of Object.entries(EFFECTS)) {
    if (spec.list) out[name] = (Array.isArray(r[name]) ? r[name] : []).slice(0, spec.max).map((x) => cleanEffect(x, spec));
    else out[name] = r[name] || spec.always ? cleanEffect(r[name], spec) : null;
  }
  return out;
}

/** The inverse, for export: drop everything that equals its default. */
export function compactRecipe(recipe) {
  const round = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : v);
  const mark = (m, extra) => {
    const o = { path: m.path.map((p) => p.map((v) => Math.round(v * 10) / 10)) };
    for (const [k, s] of Object.entries({ ...MARK, ...extra })) if (m[k] !== s.def) o[k] = round(m[k]);
    return o;
  };
  const effect = (e, spec) => {
    const o = {};
    if (!e.on) o.on = false;
    for (const [k, s] of Object.entries(spec.params)) {
      if (s.type === 'marks') { if (e[k].length) o[k] = e[k].map((m) => mark(m, s.extra)); }
      else if (e[k] !== s.def) o[k] = round(e[k]);
    }
    return o;
  };
  const out = {};
  if (recipe.notes) out.notes = recipe.notes;
  if (recipe.life !== 1) out.life = round(recipe.life);
  if (recipe.masks === false) out.masks = false;
  if (recipe.eye !== EYE.def) out.eye = round(recipe.eye);
  if (recipe.still.length) out.still = recipe.still.map((m) => mark(m, {}));
  for (const [name, spec] of Object.entries(EFFECTS)) {
    const e = recipe[name];
    if (spec.list) { if (e.length) out[name] = e.map((x) => effect(x, spec)); }
    else if (e) { const o = effect(e, spec); if (!spec.always || Object.keys(o).length) out[name] = o; }
  }
  return out;
}
