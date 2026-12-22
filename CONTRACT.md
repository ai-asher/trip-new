# Trip (new) — build contract

Static site, no build step. ES modules, served from the repo root (GitHub Pages).
Target domain: trip-new.asherzhou.com. Audience: Chinese-speaking, many on phones in mainland China
(no Google Fonts, no third-party CDNs at runtime — everything is self-hosted in this repo).

## The experience

1. **Orbit** — a photoreal Earth floating in deep space. ~36 curated places glow as living points of light.
2. **Dive** — picking a place sends the camera on one continuous plunge from orbit toward the surface.
3. **Arrive** — the plunge resolves into a 360° real-world panorama of that place: starts as a
   "little planet" seen from above, unrolls into a normal eye-level view. Drag / gyroscope to look around,
   ambient sound fades in.
4. **Story** — minimal overlay: place name, one line, best season. "Next" flies on; "Back" ascends to orbit.

The bar is "震撼" — awe. Prefer one flawless effect over three decent ones. 60fps on a 3-year-old phone.

## Layout

```
index.html            shell (owner: lead)
src/main.js           orchestrator + UI (owner: lead)
src/globe.js          orbit scene (owner: globe agent)
src/pano.js           panorama scene (owner: pano agent)
src/audio.js          procedural ambience (owner: pano agent)
data/places.json      catalog (owner: content agent)
assets/pano/          panoramas (content agent)
assets/thumb/         thumbnails (content agent)
assets/earth/         globe textures (globe agent)
vendor/three/         three@0.170 — three.module.min.js and jsm/ (import by relative path)
dev/                  standalone test pages per module (dev/globe.html, dev/pano.html)
CREDITS.md            every third-party asset: author, license, source URL
```

Only write inside the paths you own (plus dev/ and CREDITS.md, append-only sections per agent).

## data/places.json

Array of:

```jsonc
{
  "id": "matterhorn",              // kebab-case, stable, used in filenames and URL hash
  "name": "马特洪峰",
  "english": "Matterhorn",
  "country": "瑞士",
  "region": "欧洲",                 // 亚洲 欧洲 非洲 北美洲 南美洲 大洋洲 南极洲
  "lat": 45.977, "lon": 7.659,     // of the spot the panorama was taken, decimal degrees
  "tagline": "≤ 18 个汉字的一句话",
  "story": "2–3 句，写身在现场看到、听到、感到什么，不写百科。",
  "bestSeason": "6–9 月",
  "ambience": "wind",              // wind | ocean | city | forest | desert | water | snow | night
  "pano": {
    "preview": "assets/pano/matterhorn.preview.webp", // 1024x512, ≤ 80 KB
    "src": "assets/pano/matterhorn.webp",             // 4096x2048, ≤ 1.8 MB
    "hi": "assets/pano/matterhorn.8k.webp",           // 8192x4096, ≤ 5 MB; omit key if source < 8000 px wide
    "yaw": 120,                                        // degrees from the image's left edge (0–360) of the hero view
    "partial": false,                                  // true if the source lacks zenith/nadir (padded)
    "credit": "Author name",
    "license": "CC BY-SA 4.0",
    "licenseUrl": "https://creativecommons.org/licenses/by-sa/4.0",
    "source": "https://commons.wikimedia.org/wiki/File:..."
  },
  "thumb": "assets/thumb/matterhorn.webp"             // 640x400, hero view, ≤ 60 KB
}
```

## Module interfaces

```js
// src/globe.js
export async function createGlobe(container, places, { onSelect, onHover, onReady } = {})
// returns {
//   focus(id, {duration}?): Promise   // rotate so the place faces the camera, highlight it
//   dive(id): Promise                  // continuous plunge to the place; resolves when the screen is
//                                      // fully covered by the last frame (cloud/white-out) — caller then swaps in pano
//   ascend(id?): Promise               // reverse of dive, back to orbit
//   setActive(bool)                    // pause/resume render loop + input
//   resize(), dispose()
// }

// src/pano.js
export function createPano(container)
// returns {
//   preload(place): Promise            // fetch preview (+ start src) without showing
//   open(place, {intro: 'planet'|'fade'}?): Promise  // show; resolves when intro finished
//   close(): Promise                   // fade out, free GPU memory
//   setActive(bool), resize(), dispose()
//   enableGyro(): Promise<boolean>     // must be called from a user gesture (iOS permission)
//   onLoadProgress: (fn) => void
// }

// src/audio.js
export function createAmbience()
// returns { start(kind), stop(), setMuted(bool), unlock() }  // WebAudio, procedurally synthesised, no audio files
```

Each module creates its own `<canvas>` inside the container it is given (position:absolute; inset:0).
The lead cross-fades the two containers. Modules must not touch DOM outside their container, and must not
add global CSS. Cap devicePixelRatio at 2. Respect `prefers-reduced-motion` (shorten, don't remove).

## Visual language (for anything a module draws itself)

Night ink `#04070d`, starlight `#f4f1ea`, warm accent `#ffcf8a`, cool accent `#8fc7ff`.
Light is the only decoration: no borders, no cards, no drop shadows. Motion eases like a camera, never bounces.
