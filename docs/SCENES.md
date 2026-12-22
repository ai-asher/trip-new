# Living scenes: how to make a place breathe

A place comes alive through one small file, `data/scenes/<id>.json` (the recipe), plus two mattes made by `tools/bake`
(`assets/scene/<id>.seg.webp`, `<id>.aux.webp`). You do not need to read the shader. Everything has a safe range:
out-of-range numbers are clamped, unknown keys ignored, and a recipe that cannot run leaves the photograph standing.

**After adding a recipe, add its id to `data/scenes/index.json`.** The engine only asks for recipes listed there.

## The tool

Serve the repository and open `dev/pano.html?id=<id>`.

1. Add effects with the buttons at the bottom of the panel; each parameter is a slider. Hover a name for its meaning, double-click it to reset.
2. The first row shows the mattes (water, sky, plants, depth, lights, foam/snow), the solved flow and your marks. **Look at the mattes first**: most problems are matte problems.
3. "+ 画" starts a mark: click along its path, wheel changes the width, hold space to look around, Backspace removes a point, Enter ends.
4. Hold "按住看原图" to compare with the untouched photograph. If you notice the effect before you notice the place, turn it down.
5. "下载 JSON" writes only what differs from the defaults. Save it to `data/scenes/`.

## Taste

- Start with `wind`; one wind drives everything. Then the one thing people came for. Then stop, and look for a minute.
- Nothing solid moves. Rocks, buildings, people, frozen animals stay still. If a matte is wrong, cover the spot with a `still` mark, or better, fix the matte.
- A photograph cannot bend. Keep `foliage.sway` low; it is a tremble, not a dance.
- Clear blue sky: no `clouds`. There is nothing to move, and gradients banding along look wrong.
- Long-exposure water is already smooth: low `stream.detail`, more `stream.surge`.
- Some places should be nearly still. A single slow light, or two leaves a minute, is a valid recipe.

## Starting points

```jsonc
// calm river or lake
{ "wind": { "dir": 120, "speed": 0.25 }, "water": { "height": 2.2, "chop": 0.17, "calm": 0.45 }, "rings": {}, "clouds": { "speed": 0.35 }, "foliage": {} }
// rapids, waterfall: strokes run downstream, one per arm, wide enough to cover it
{ "stream": { "flow": [ { "path": [[247,14],[240,2],[236,-6]], "width": 8, "speed": 9 } ] }, "mist": { "at": [ { "path": [[240,0]], "width": 20 } ] } }
// coast
{ "sun": { "yaw": 113, "pitch": 55, "strength": 1 }, "water": { "height": 6, "chop": 0.3, "swell": 0.3, "mirror": 0.1, "carry": 0.7, "lap": 0.4, "glitter": 0.5 } }
// desert
{ "wind": { "dir": 200, "speed": 0.5 }, "drift": { "color": "#d9b183", "ground": 0.6, "strength": 0.4 }, "heat": {}, "particles": [ { "kind": "sand" } ] }
// night sky
{ "stars": {} }
// under water
{ "eye": 1.1, "camera": { "sway": 0.7 }, "caustics": {}, "surface": {}, "shafts": {}, "particles": [ { "kind": "plankton" } ] }
```

## Faults seen in practice, and what fixes them

- **Wide water looks like ice or brushed metal near the horizon**: `reflect` too high. From a height stay near .5, with `chop` and `swell` about .2; the breezes from `patches` carry the motion.
- **White cloud below you does not move**: `mist` adds white to white and cannot show. Use `clouds.below` instead.
- **Rock colour smears into the shore, a thin sandbar or a frame in the water wobbles**: draw a `still` mark over it.
- **The rim of a dark building trembles at night**: the matte is soft there; draw a `still` mark along the rim.
- **A photo half above and half under water**: set `caustics.below` and `particles.below` just under the water line.
- **The sun, the Moon, a flag, a mast or a person in the sky drifts or doubles with the clouds**: draw a `still` mark over it; clouds fade out around it. For many of them (a city skyline) leave `clouds` out.
- **A bridge, a dam or a pole breaks up in the water or the sky**: it is missing from the matte. Add a `sub` stroke in `tools/bake/overrides/<id>/` and bake again.
- **Pebbles or leaves in shallow water tear**: lower `chop`, and `mirror` when you see the bed. Steep views already mirror less.
- **Always look at all four directions, not only the hero**: most of these faults were behind the first view.

## Units and conventions

- **Angles** are degrees. Yaw runs from the left edge of the image to the right (0–360), as in `places.json`; pitch is up-positive.
- **Wind and wave directions** say where things go TO.
- **Marks** are `{ "path": [[yaw,pitch], …], "width": 6, "strength": 1 }`; width is the full width in degrees (0.3–60), the edge is soft. One point is a disc. At most 64 marks of 64 points.
- **`eye`** (default 1.6): metres at which the depth map reads 1. Normally the camera height above what it stands on. When the matte's json says `nadirOverNear` well above 1, use height / nadirOverNear. It scales mist, caustics, drift and particles.
- **`life`** (0–1, default 1): master level of this place. Multiplies the visitor's own setting (`pano.setLife`).
- **`still`**: marks where nothing that depends on a matte may move.
- **`notes`**: write here what gives this place its soul, what moves, what you left still on purpose, and anything a later author must not "fix". The engine ignores it; the tool keeps it on export.
- **`"masks": false`**: this place has no mattes. Only `particles`, `mist`, `shafts` and `camera` make sense then. Good for a place that should stay almost still.
- Every effect takes `"on": false` to keep its settings but switch it off. An absent effect is not compiled in and costs nothing.

## Hero view (`places.json`)

`pano.yaw`, `pano.pitch` (default 0) and `pano.fov` (default 75). **`fov` is measured across the geometric mean of the screen's width and height**, so one number frames the same amount of world on a phone and on a desktop. On a 16:9 screen, 75 is about 91° wide and 60° high; on a phone (9:19.5) about 55° by 97°. `getView`, `setView` and `onView` use the same measure.

## Mattes, as the engine reads them (2048×1024, lossy is fine)

| file | R | G | B |
|---|---|---|---|
| `seg` | water that may move (under water: the open water) | sky | plants |
| `aux` | `sqrt(near / distance)`, 0 = infinitely far | things that shine | foam on water places, snow on snow places |

Solids in the water must be cut out of R. A matte edge 2–3 px inside the water looks better than one on the rock.

## Effects

### `wind` (always there)

One wind for the whole place. Clouds, leaves, mist, drift and particles all read it.

| parameter | default | range | meaning |
|---|---|---|---|
| `dir` | 90 | 0 … 360 | yaw the wind blows TOWARDS |
| `speed` | 0.4 | 0 … 1 | 0 still air, 0.3 breeze, 1 gale |
| `gust` | 0.4 | 0 … 1 | how uneven it is |

### `sun` (always there)

Where the light comes from. Needed by glitter, shafts and caustics; clouds stop drifting around it.

| parameter | default | range | meaning |
|---|---|---|---|
| `yaw` | 0 | 0 … 360 |  |
| `pitch` | 40 | -10 … 90 |  |
| `strength` | 0 | 0 … 1 | 0 = no visible sun |
| `hold` | 8 | 0 … 40 | radius in degrees around the sun where the sky stays put |

### `camera`

The body of the visitor: a boat or a diver sways, a person on rock does not.

| parameter | default | range | meaning |
|---|---|---|---|
| `sway` | 0.3 | 0 … 1.5 | degrees |
| `period` | 7 | 3 … 20 | seconds |

### `water`

Level water seen from above: river, lake, sea. Waves live on the real water plane, so they foreshorten correctly. Works inside the water mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `height` | 1.6 | 0.3 … 600 | camera height above the water, metres: sets the scale of every wave |
| `chop` | 0.25 | 0 … 1 | steepness of the small ripples |
| `swell` | 0 | 0 … 1 | steepness of the long waves |
| `scale` | 1 | 0.2 … 6 | wave length multiplier |
| `dir` | -1 | -1 … 360 | travel direction of the waves; -1 = wind |
| `speed` | 1 | 0 … 2 | tempo; 1 is physical |
| `calm` | 0.5 | 0 … 1 | how much of the photo's own frozen ripple is smoothed away |
| `patches` | 0.5 | 0 … 1 | cat's paws: calm and ruffled areas wandering over the surface |
| `mirror` | 1 | 0 … 1 | is what you see on the water a reflection? 1 = calm river or lake, 0.1 = sea, foam, clear water over a bed |
| `reflect` | 1 | 0 … 2 | strength of the changing sky reflection |
| `glitter` | 0 | 0 … 1 | sun sparkle (needs sun.strength) |
| `carry` | 0 | 0 … 1 | move the photo's own wave texture along with the waves (open sea) |
| `lap` | 0 | 0 … 1 | slow wash in and out along the shore |

### `rings`

Now and then one ring spreads (a fish, a drop). Needs `water`. Works inside the water mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `every` | 28 | 6 … 180 | mean seconds between rings |
| `strength` | 0.5 | 0 … 1 |  |
| `size` | 2.5 | 0.3 … 12 | metres at the end of its life |
| `at` | [] | marks | where rings may start; empty = anywhere on the water ahead |

### `stream`

Running water. Draw `flow` strokes downstream; the engine bends them around everything that is not water. Works inside the water mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `speed` | 1 | 0 … 3 | multiplies the speed of all strokes |
| `detail` | 1 | 0 … 1.5 | contrast of the moving texture |
| `churn` | 0.5 | 0 … 1 | fresh turbulence, so no two seconds repeat |
| `surge` | 0.3 | 0 … 1 | pulses of more and less water running downstream |
| `clear` | 0.5 | 0 … 1 | where the water is transparent, keep the bed still and move only the light on it |
| `glint` | 0.4 | 0 … 1 | sky light on the moving surface |
| `flow` | [] | marks | downstream strokes |
| `flow[].speed` | 12 | 0.2 … 60 | degrees per second |

### `clouds`

The clouds in the photo drift with the wind on a level ceiling: fast overhead, slow at the horizon. Works inside the sky mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `speed` | 0.3 | 0 … 2 | degrees per second overhead |
| `evolve` | 0.4 | 0 … 1 | billowing while they drift |
| `dir` | -1 | -1 … 360 | -1 = wind |
| `above` | 1 | 0 … 1 | 0 = the sky itself is clear and stays put; only `below` moves |
| `rock` | 0.16 | 0.01 … 0.6 | for `below`: what is darker than this is rock, not cloud; lower it at dusk |
| `below` | [] | marks | a sea of cloud under you: the photographed cloud there drifts too. Stay on the cloud; dark rock inside the stroke is left alone |

### `shade`

Cloud shadows crossing the land and water. Works inside the land mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `strength` | 0.25 | 0 … 0.7 |  |
| `scale` | 1 | 0.2 … 5 | size of the shadows |
| `speed` | 0.5 | 0 … 2 |  |
| `warmth` | 0.3 | 0 … 1 | how much shadows turn cool |

### `stars`

Scintillation of the real stars in the photo, stronger near the horizon; the sky turns; a rare meteor. Works inside the sky mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `twinkle` | 0.6 | 0 … 1 |  |
| `turn` | 1 | 0 … 10 | sky rotation; 1 = true speed (15° per hour) |
| `poleYaw` | 0 | 0 … 360 | yaw of the celestial pole |
| `polePitch` | 30 | -90 … 90 | its height; negative = pole below the horizon |
| `meteors` | 70 | 0 … 600 | mean seconds between meteors; 0 = none |

### `aurora`

The aurora in the photo folds and slides like slow drapery, with fine upright rays travelling along it; the stars in front stay put. Its colours are never changed. Needs `stars`. Works inside the sky mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `strength` | 0.5 | 0 … 1 | how much the rays brighten and dim |
| `fold` | 1.5 | 0 … 5 | how far the curtains swing, degrees |
| `speed` | 1 | 0 … 3 | 1 = a calm display |
| `at` | [] | marks | the curtains |

### `lights`

Artificial light: slow drift, far shimmer, LED facades that change colour, beacons. Works inside the lights mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `shimmer` | 0.3 | 0 … 1 | heat shimmer of far small lights |
| `drift` | 0.2 | 0 … 1 | slow change of brightness from building to building |
| `facades` | [] | marks | LED towers whose colour moves: one point on the tower, a second on its reflection if there is one |
| `facades[].hue` | 0.5 | 0 … 1 | how far the hue travels |
| `facades[].period` | 18 | 4 … 90 | seconds |
| `beacons` | [] | marks | single lamps (aviation lights, buoys) |
| `beacons[].color` | #ff3020 | #rrggbb |  |
| `beacons[].period` | 2.4 | 0.6 … 12 | seconds |
| `beacons[].size` | 0.25 | 0.05 … 2 | degrees |

### `mist`

Layers of mist standing in the scene, hidden behind whatever is nearer.

| parameter | default | range | meaning |
|---|---|---|---|
| `strength` | 0.3 | 0 … 1 |  |
| `scale` | 1 | 0.2 … 5 | size of the wisps |
| `speed` | 0.5 | 0 … 3 |  |
| `near` | 2 | 0.5 … 60 | distance of the nearest layer, metres |
| `far` | 20 | 2 … 400 | distance of the farthest layer |
| `color` | #e8eef4 | #rrggbb |  |
| `at` | [] | marks | where it hangs |

### `drift`

Snow or sand lifted off a ridge or running over the ground in ropes, along the wind.

| parameter | default | range | meaning |
|---|---|---|---|
| `strength` | 0.4 | 0 … 1 |  |
| `scale` | 1 | 0.2 … 5 |  |
| `speed` | 1 | 0 … 3 |  |
| `stretch` | 6 | 1 … 16 | how rope-like |
| `distance` | 12 | 0.5 … 400 | distance of the plumes in `at`, metres |
| `ground` | 0 | 0 … 1 | how much also runs over the ground |
| `color` | #f4f1ea | #rrggbb |  |
| `at` | [] | marks | ridges it blows from; make the stroke cover the plume, not only the ridge |

### `foliage`

Leaves stirring. Tiny on purpose: a photograph cannot bend, it can only tremble. Works inside the vegetation mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `sway` | 0.4 | 0 … 1 | movement |
| `flutter` | 0.4 | 0 … 1 | light flicking on turning leaves |
| `scale` | 1 | 0.3 … 4 | size of what moves together |

### `heat`

Shimmer over hot ground near the horizon.

| parameter | default | range | meaning |
|---|---|---|---|
| `strength` | 0.3 | 0 … 1 |  |
| `band` | 3 | 0.5 … 12 | degrees either side |
| `pitch` | -1 | -20 … 20 | centre of the band |

### `caustics`

Sunlight focused by the surface, moving over the sea bed.

| parameter | default | range | meaning |
|---|---|---|---|
| `strength` | 0.5 | 0 … 1 |  |
| `scale` | 1 | 0.2 … 5 |  |
| `speed` | 1 | 0 … 3 |  |
| `reach` | 12 | 2 … 60 | metres before it fades |
| `below` | 90 | -45 … 90 | only below this pitch; for a photo half above and half under water |

### `surface`

Underwater only: the surface seen from below. With it on, `water` in the mask means open water, and caustics leave it alone. Works inside the water or sky mask.

| parameter | default | range | meaning |
|---|---|---|---|
| `strength` | 0.5 | 0 … 1 |  |
| `scale` | 1 | 0.2 … 5 |  |
| `speed` | 1 | 0 … 3 |  |

### `shafts`

Beams spreading from the sun through water, mist or canopy.

| parameter | default | range | meaning |
|---|---|---|---|
| `strength` | 0.3 | 0 … 1 |  |
| `width` | 1 | 0.2 … 5 |  |
| `speed` | 1 | 0 … 3 |  |
| `reach` | 50 | 10 … 140 | degrees from the sun |
| `color` | #ffffff | #rrggbb |  |

### `particles` (a list, at most 3)

Real points in the space around the visitor. Up to three kinds.

| parameter | default | range | meaning |
|---|---|---|---|
| `kind` | dust | dust, snow, sand, plankton, bubbles, leaves, spray, fireflies |  |
| `count` | 120 | 1 … 500 | around the whole visitor |
| `size` | 1 | 0.3 … 4 |  |
| `speed` | 1 | 0 … 3 |  |
| `opacity` | 0.6 | 0 … 1 |  |
| `range` | 6 | 1 … 40 | metres |
| `below` | 90 | -45 … 90 | only below this pitch (half-submerged photos) |
| `color` | (kind) | #rrggbb | empty = the kind's own |
| `at` | [] | marks | origins (bubbles, leaves, spray); empty = everywhere |

## Cost and degradation

Only the effects a recipe uses are compiled. When a device cannot hold about 50 fps the engine gives up, in order: 18% resolution, the expensive halves of the effects ("light" tier: fewer mist and wave layers, simpler turbulence, 40% fewer particles), then more resolution. Costliest first: `stream`, `mist`, `water` with `carry`, `clouds`. Try "轻量档" in the tool: the scene must still look right.

With reduced motion the shell sets life to 0: the photograph stands still.

## Sharper zoom (designed, not built)

The 8K tier gives about 23 pixels per degree, so past fov 35 on a 2x screen the photo goes soft. The plan if we want more: cut the original into 1024 px tiles (16K: 16×8), keep 12 in one `TEXTURE_2D_ARRAY` (about 64 MB with mips), and a 16×8 lookup texture that maps a uv cell to a layer or "absent". The shader reads the lookup once and falls back to the 8K texture, fading a tile in over 200 ms. Request only when fov < 40 and the view has rested 250 ms; nearest to the centre first. Two catches: every effect samples the photo through `photoUV`/`sharpPhoto`, so the lookup belongs there and costs each of them; and few places have an original above 8K.
