# Baking scene mattes

Living scenes need to know where the water, sky, plants and lights are, and how far away things are. `tools/bake/bake.py` works this out from each panorama and writes `assets/scene/`. It runs on the author's machine only; the site ships just the results.

## Run it

```sh
tools/bake/.venv/bin/python tools/bake/bake.py <id>...          # bake; up-to-date places are skipped
tools/bake/.venv/bin/python tools/bake/bake.py all --check      # list stale places, change nothing
tools/bake/.venv/bin/python tools/bake/zoom.py <id> <yaw> <pitch> [fov] [class]   # close-up of an edge
```

One place takes 1.5 to 3 minutes on an M3 Max. `--force` rebuilds, `--no-sheet` skips the overview image.

The virtual environment is not part of the repo. The current one is Python 3.12 with numpy 2.5.5, opencv-python-headless 5.1.0.95, pillow 13.0.0, torch 2.16.0, torchvision 0.29.2, transformers 5.27.1. Model weights come from Hugging Face; names and exact revisions are in `seg.py`, `depth.py` and every output `.json`.

## Output

| File | Content |
|---|---|
| `assets/scene/<id>.seg.webp` | 2048×1024. R water, G sky, B vegetation |
| `assets/scene/<id>.aux.webp` | 2048×1024. R `sqrt(near / distance)`, 0 = sky; G lights; B snow or foam, see `b` |
| `assets/scene/<id>.json` | coverage, warnings, source hash, model revisions, stamp. For people; the site does not load it |
| `dev/bake/<id>.jpg` | overview of all mattes, to check by eye |

## Settings: `tools/bake/scenes.json`

Defaults are in `DEFAULTS` in `bake.py`. The ones used so far:

- `skyFloor` (-8): no sky below this pitch. Raise it when sky spills into bright sea; lower it when you look down on cloud.
- `waterFloor` (-90): no water below this pitch.
- `water`, `sky`, `veg` (true): `false` leaves that matte empty on purpose.
- `b` (none): what aux.B holds, `snow` or `foam`.
- `lights`, `lightFloor`: find lit windows and lamps, but not their reflections below that pitch.
- `rapids`: keep only white water, stones stand still.
- `underwater`: the camera is submerged.

## Corrections: `tools/bake/overrides/<id>/`

`.json` files hold a list of `{class, op, polygon | stroke, width, feather, stage, value}` in view degrees, yaw from the image's left edge and pitch up. `op` is `add`, `sub`, `keep` or `set`. A painted `<class>.<add|sub|keep>[.pre].png` works too.

- `abisko-rihtonjira`: snow streaks on the hill were taken for sky.
- `arashiyama`: only the near bank moves, not the hillside across the river.
- `shanghai-bund`: adds the thin strips of river between crowd and far bank, minus lamp posts and people.

## What each place was baked with

"Older encoding" means the panorama file was compressed again after the bake.

| Place | Settings | Overrides | Baked from |
|---|---|---|---|
| `taurus-littrow` | none: the recipe uses no mattes | | |
| `south-pole` | `water: false`, `veg: false` |  | current file |
| `machapuchare` | `water: false` |  | current file |
| `lofoten-hamnoy` | defaults |  | current file |
| `zumsteinspitze` | `b: "snow"`, `skyFloor: -3.5` |  | older encoding |
| `grenzgletscher` | `water: false`, `b: "snow"` |  | current file |
| `fiamma-bregaglia` | `skyFloor: -4` |  | older encoding |
| `otemma-glacier` | `skyFloor: -4`, `water: false`, `b: "snow"` |  | older encoding |
| `rhone-fog` | `skyFloor: -30` |  | current file |
| `obersee-glarus` | none: the recipe uses no mattes | | |
| `abisko-rihtonjira` | `b: "foam"`, `rapids: true` | fix.json | older encoding |
| `arashiyama` | defaults | fix.json | older encoding |
| `shanghai-bund` | `lights: true`, `lightFloor: -4` | river.json | current file |
| `hulun-lake` | defaults |  | older encoding |
| `medeu-almaty` | `water: false`, `b: "snow"` |  | older encoding |
| `skazka-canyon` | defaults |  | current file |
| `jeti-oguz` | defaults |  | current file |
| `venice-molo` | `veg: false` |  | older encoding |
| `paris-bir-hakeim` | defaults |  | older encoding |
| `laon-cathedral` | `water: false`, `veg: false` |  | current file |
| `loch-lomond` | defaults |  | older encoding |
| `santorini-imerovigli` | defaults |  | current file |
| `paros` | `b: "foam"` |  | current file |
| `poetto-cagliari` | `b: "foam"` |  | older encoding |
| `goegap-night` | defaults |  | older encoding |
| `misty-pines` | defaults |  | current file |
| `drakensberg-forest` | defaults |  | current file |
| `table-mountain` | `skyFloor: -0.6` |  | older encoding |
| `cape-of-good-hope` | `b: "foam"` |  | current file |
| `maunakea` | `water: false`, `veg: false`, `skyFloor: -4` |  | current file |
| `barranca-huentitan` | defaults |  | current file |
| `volcan-yates` | `skyFloor: -45` |  | older encoding |
| `heron-island` | `underwater: true`, `sky: false`, `veg: false`, `waterFloor: -4` |  | older encoding |
| `lady-elliot-island` | `underwater: true`, `veg: false`, `waterFloor: -30` |  | older encoding |

### The "older encoding" places

`--check` calls these 16 stale because the file hash changed. The mattes still fit: comparing the photo in each bake overview with the current file gave a shift of at most 0.02 px at 1280 px width and a correlation of at least 0.992. A new bake is optional. It would clear the warning, but look at the scene again afterwards. `obersee-glarus` and `taurus-littrow` are always listed as stale, because they have no mattes.

`laon-cathedral` has mattes that its recipe does not use (`masks: false`).

## After a bake

1. Look at `dev/bake/<id>.jpg`, then at the scene itself: four directions and zoomed in.
2. If a panorama is *replaced*, always bake again; the recipe in `data/scenes/` needs a new look too.
3. A scene is live when its id is in `data/scenes/index.json`.
