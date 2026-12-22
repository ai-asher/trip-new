# Sound

Engine: `src/audio.js` (state, contract in V2.md), `src/audio/library.js` (fetch, decode, bounded store), `scene.js` (one place),
`space.js` (directions, HRTF points, world-fixed bed, rooms), `journey.js` (orbit pad, air of the descent, arrival tone).
Data: `data/sound.json`. Recordings: `assets/audio/*.m4a`. Licences: CREDITS.md, "Sound".

## data/sound.json

- `library.<name>`: `src`, `v` (first 10 hex digits of the file's SHA-256, the cache key), `kind`, `from` (keys of `sources`).
  Loops have `start` and `loop` in seconds. The file is periodic with period `loop` and padded on both sides, so codec padding cannot click.
  Beds also have `head`, a 9 s low-bitrate opening that plays until the full bed has arrived.
- `sources.<key>`: title, author, page and licence of the original recording.
- `places.<id>`: the design. `fallback.<ambience>` is used for a place that has none.

| Field | Meaning |
|---|---|
| `silent: true` | Nothing is fetched and nothing sounds. A place with `body: "moon"` is silent even without it, and has no air on the way down, no arrival tone and no air when leaving |
| `target`, `level` | Intended loudness in LUFS (bed and sources, slider at 1), and the gain in dB that achieves it |
| `room` | `open`, `valley`, `stone`, `cathedral`, `water`: the reverb positioned sources are sent to |
| `bed` | Stereo ambience fixed to the world: `file`, `yaw` (where its front is), `gain`, `breath` (slow level drift, dB), optional `lowpass`, `rear` |
| `sources[]` | At most three, looping: `file`, `yaw`, `pitch`, `distance` (m; sets level, dullness and reverb), `gain`, `spread` (degrees; 20 or more makes two points), optional `lowpass`, `breath` |
| `shots[]` | Now and then: as above, with `every: [min, max]` seconds. `yaw` and `pitch` may be ranges. `vary` changes the pitch a little each time |
| `note` | `real`: recorded at or near the place. `generic`: stand-ins and assumptions |

Yaw is the panorama's: degrees from the left edge of the image, growing to the right, as `place.pano.yaw`.

## Adding a place

1. Look at the panorama. Give a source only to something visible (or certain), at the yaw and pitch where it is.
2. Prefer recordings already in the library. A new one must be CC0, CC BY, CC BY-SA or public domain, and needs a `sources` entry and a CREDITS row.
3. Choose `target`: -24 (surf) to -32 (night, fog, polar plain). Render bed and sources with `breath: 0` in an
   `OfflineAudioContext`, measure integrated loudness, and set `level` to bring it to the target.
4. Check that one-shots clear the bed: their strongest third-octave band should be 10 dB or more above it.
5. When a panorama is replaced or re-centred, check every yaw of that place again.
