#!/usr/bin/env python3
"""Bake the Moon of the orbit scene (assets/earth/moon*.webp) from NASA's CGI Moon Kit.

    ~/Library/Caches/trip-new/venv/bin/python -I tools/earth/moon.py

Only the near side is kept: the Moon always shows it to the Earth. Each level is a colour map
(equirectangular) and a grey map with two halves: slope towards east | slope towards north.
  moon-s   512 px   near side, for the small disc in the sky
  moon-l  2048 px   near side, loaded when somebody looks at the Moon
  moon-tl          24 deg around Taurus-Littrow, for the approach
Large sources are read by byte range (about 260 MB in all), cached in ~/Library/Caches/trip-new/earth/moon.
"""
import os, struct, subprocess
import imagecodecs
import numpy as np
from PIL import Image

KIT = 'https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/a004700/a004720/'
CACHE = os.path.expanduser('~/Library/Caches/trip-new/earth/moon')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'assets', 'earth')
SITE = (30.77, 20.29, 24.0)                  # lon, lat, span: keep in step with SITE in src/globe/moon.js
RADIUS = 1737400.0
SLOPE = 2.0                                  # slope that maps to full scale is 1 / SLOPE


def get(name, lo, hi):
    path = f'{CACHE}/{name}.{lo}-{hi}'
    if not (os.path.exists(path) and os.path.getsize(path) == hi - lo + 1):
        for _ in range(4):
            subprocess.run(['curl', '-sSfL', '--http1.1', '-m', '900', '-r', f'{lo}-{hi}', '-o', path + '.part', KIT + name])
            if os.path.exists(path + '.part') and os.path.getsize(path + '.part') == hi - lo + 1:
                os.replace(path + '.part', path)
                break
        else:
            raise RuntimeError('download failed: ' + name)
    with open(path, 'rb') as f:
        return f.read()


class Tiff:
    """Just enough of little-endian striped TIFF to read some rows."""
    SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1}

    def __init__(self, name):
        self.name = name
        self.ifd = struct.unpack('<I', get(name, 0, 4095)[4:8])[0]
        head = get(name, self.ifd, self.ifd + 1023)
        self.tag = {}
        for i in range(struct.unpack('<H', head[:2])[0]):
            t, kind, n = struct.unpack('<HHI', head[2 + i * 12:10 + i * 12])
            raw = head[10 + i * 12:14 + i * 12]
            size = self.SIZE.get(kind, 1) * n
            if t not in (256, 257, 258, 259, 273, 277, 278, 279, 317):
                continue
            if size > 4:
                at = struct.unpack('<I', raw)[0]
                raw = get(name, at, at + size - 1)
            self.tag[t] = struct.unpack('<' + ('H' if kind == 3 else 'I') * n, raw[:size])
        self.w, self.h = self.tag[256][0], self.tag[257][0]
        self.ch = self.tag.get(277, (1,))[0]

    def rows(self, r0, r1):
        per = self.tag[278][0]
        s0, s1 = r0 // per, (r1 - 1) // per
        off, cnt = self.tag[273], self.tag[279]
        lo, hi = off[s0], off[s1] + cnt[s1] - 1
        blob, out = get(self.name, lo, hi), []
        for s in range(s0, s1 + 1):
            b = blob[off[s] - lo:off[s] - lo + cnt[s]]
            if self.tag[259][0] == 5:
                b = imagecodecs.lzw_decode(b)
            a = np.frombuffer(b, '<u2').reshape(-1, self.w, self.ch).copy()
            if self.tag.get(317, (1,))[0] == 2:
                a = np.cumsum(a, axis=1, dtype=np.uint16)
            out.append(a)
        return np.concatenate(out)[r0 - s0 * per:r1 - s0 * per]


def window(tiff, lon0, lon1, lat0, lat1):
    """Pixels of a map that is centred on longitude 0."""
    x = lambda lon: round((lon + 180) / 360 * tiff.w)
    y = lambda lat: round((90 - lat) / 180 * tiff.h)
    return tiff.rows(y(lat1), y(lat0))[:, x(lon0):x(lon1)]


def fit(a, w, h):
    """Resample float channels one by one."""
    ch = [np.asarray(Image.fromarray(c.astype(np.float32)).resize((w, h), Image.LANCZOS)) for c in np.moveaxis(np.atleast_3d(a), 2, 0)]
    return np.stack(ch, 2)


def slopes(height, lon0, lon1, lat0, lat1):
    h, w = height.shape
    lat = np.radians(np.linspace(lat1, lat0, h))[:, None]
    dx = np.radians(lon1 - lon0) / w * RADIUS * np.maximum(np.cos(lat), 0.05)
    dy = np.radians(lat1 - lat0) / h * RADIUS
    east = np.gradient(height, axis=1) / dx
    north = -np.gradient(height, axis=0) / dy
    return np.stack([east, north], 2)


def save(name, colour, slope, size, quality):
    c = np.clip(fit(colour, size, size) / 65535, 0, 1)
    Image.fromarray((c * 255 + 0.5).astype(np.uint8)).save(f'{OUT}/{name}.webp', quality=quality, method=6)
    s = np.clip(fit(slope, size, size) * SLOPE * 0.5 + 0.5, 0, 1)
    pair = (np.concatenate([s[:, :, 0], s[:, :, 1]], 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(pair).save(f'{OUT}/{name}-relief.webp', quality=quality, method=6)
    print(name, size, [os.path.getsize(f'{OUT}/{name}{x}.webp') // 1024 for x in ('', '-relief')], 'KB, mean', c.mean().round(3), 'slope rms', slope.std().round(3))


def main():
    os.makedirs(CACHE, exist_ok=True)
    near = (-90, 90, -90, 90)
    colour = window(Tiff('lroc_color_16bit_srgb_4k.tif'), *near)
    height = window(Tiff('ldem_16_uint.tif'), *near)[:, :, 0] * 0.5      # half-metre steps
    slope = slopes(height, *near)
    save('moon-s', colour, slope, 512, 80)
    save('moon-l', colour, slope, 2048, 78)
    lon, lat, span = SITE
    box = (lon - span / 2, lon + span / 2, lat - span / 2, lat + span / 2)
    colour = window(Tiff('lroc_color_16bit_srgb_16k.tif'), *box)
    slope = slopes(window(Tiff('ldem_64_uint.tif'), *box)[:, :, 0] * 0.5, *box)
    save('moon-tl', colour, slope, 1536, 78)


main()
