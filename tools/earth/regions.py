"""Bake the per-place satellite imagery the descent falls towards.

Set up once (needs python3, curl, and cwebp from `brew install webp`):
    python3 -m venv ~/Library/Caches/trip-new/venv
    ~/Library/Caches/trip-new/venv/bin/pip install numpy scipy pillow

Run after data/places.json changes, from anywhere:
    ~/Library/Caches/trip-new/venv/bin/python -I tools/earth/regions.py --prune

For every place in data/places.json that is new or has moved, writes assets/earth/region/<id>.a.webp
and <id>.b.webp, then refreshes index.json. --prune also deletes crops of places no longer listed.
Name ids to rebake just those. --out writes elsewhere (for a trial run); --cache moves the downloads.

  a  2048x2048, 12 deg of latitude   Blue Marble NG 500 m
  b  1024x3072, 3 / 0.9 / 0.27 deg   Sentinel-2 cloudless 2016, stacked top to bottom

Sources are fetched when missing, through $https_proxy if set, into ~/Library/Caches/trip-new/earth:
  tiles/  Blue Marble NG Aug 2004, topography + bathymetry, eight 21600x21600 tiles A1..D2, 23-85 MB
          each, only those a place touches. assets.science.nasa.gov, NASA, public domain.
  s2/     Sentinel-2 cloudless 2016, three 1024x1024 crops per place. WMS at tiles.maps.eox.at, layer
          s2cloudless, EOX IT Services GmbH, CC BY 4.0: attribution required, see CREDITS.md.
  s2/     Only where that mosaic is a flat ocean fill (small reef islands): up to 400 daily NASA HLS crops
          (30 m) from GIBS, gibs.earthdata.nasa.gov; the median of the five clearest is the 0.27 deg level.
Places on another body, or within 8 deg of a pole, get no crops. The cache is safe to delete. Crops are lon/lat boxes centred on the place, longitude widened by
1/cos(lat), north up.
"""
import argparse, datetime, json, os, subprocess, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage as nd

Image.MAX_IMAGE_PIXELS = None
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
OUT = os.path.join(ROOT, 'assets/earth/region')
CACHE = os.path.expanduser('~/Library/Caches/trip-new/earth')
TILE = ('https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-topography-bathymetry/august/'
        'world.topo.bathy.200408.3x21600x21600.%s.jpg')
SPAN_A, SPAN_B = 12.0, (3.0, 0.9, 0.27)
N = 21600
s2l = lambda a: np.where(a <= .04045, a / 12.92, ((a + .055) / 1.055) ** 2.4)
l2s = lambda a: np.where(a <= .0031308, a * 12.92, 1.055 * np.clip(a, 0, None) ** (1 / 2.4) - .055)
u8 = lambda a: (np.clip(a, 0, 1) * 255 + .5).astype('u1')


def fetch(url, path, timeout, tries=4, resume=False):
    """Download to path; True once a complete, decodable image is there."""
    part = path + '.part'
    for n in range(tries):
        time.sleep(n * 2)
        r = subprocess.run(['curl', '-sSfL', '--http1.1', '-m', str(timeout),      # HTTP/2 streams from EOX break off now and then
                            *(['-C', '-'] if resume else []), '-o', part, url])
        if r.returncode == 0:
            try:
                Image.open(part).load()
                os.replace(part, path)
                return True
            except OSError:
                os.remove(part)
    return False


def grade(d):
    """The same grade the global day map got, so the crop drops in without a seam."""
    r, g, b = d[..., 0], d[..., 1], d[..., 2]
    water = np.clip((b - np.maximum(r, g * .92) - .018) / .05, 0, 1) * (1 - np.clip((np.minimum(r, g) - .42) / .12, 0, 1))
    water = nd.gaussian_filter(water, .6)[..., None]
    lin = s2l(d)
    ocean = np.array([.0028, .012, .040]) + lin * np.array([.50, .72, .62])
    lum = (lin @ np.array([.2126, .7152, .0722]))[..., None]
    gain = np.maximum(lum, 1e-4) ** .84 / np.maximum(lum, 1e-4)
    ld, ll = lin * gain, lum * gain
    ld = np.clip(ll + (ld - ll) * 1.06, 0, None)
    ld = ld / (1 + np.clip(ld - .75, 0, None) * .5)
    return l2s(ld * (1 - water) + ocean * water)


class Tiles:
    def __init__(self, folder):
        self.folder, self.open = folder, {}

    def get(self, name):
        if name not in self.open:
            if len(self.open) > 1:
                self.open.pop(next(iter(self.open)))
            path = f'{self.folder}/{name}.jpg'
            if not os.path.exists(path):
                print('  fetching Blue Marble tile', name, flush=True)
                if not fetch(TILE % name, path, 900, resume=True):
                    raise RuntimeError('no Blue Marble tile ' + name)
            self.open[name] = np.asarray(Image.open(path).convert('RGB'))
        return self.open[name]

    def crop(self, lat, lon, span, size):
        k = N / 90
        h, w = span * k, min(span / max(np.cos(np.radians(lat)), .12), 180) * k
        x0, y0 = (lon + 180) * k - w / 2, (90 - lat) * k - h / 2
        X0, Y0, W, H = int(np.floor(x0)), int(np.floor(y0)), int(np.ceil(w)) + 2, int(np.ceil(h)) + 2
        buf = np.zeros((H, W, 3), 'u1')
        ys = np.clip(np.arange(Y0, Y0 + H), 0, 2 * N - 1)
        xs = np.arange(X0, X0 + W) % (4 * N)
        for ty in np.unique(ys // N):
            for tx in np.unique(xs // N):
                t = self.get('ABCD'[tx] + str(ty + 1))
                iy, ix = np.nonzero(ys // N == ty)[0], np.nonzero(xs // N == tx)[0]
                buf[np.ix_(iy, ix)] = t[np.ix_(ys[iy] % N, xs[ix] % N)]
        im = Image.fromarray(buf)
        return im.resize((size, size), Image.LANCZOS, box=(x0 - X0, y0 - Y0, x0 - X0 + w, y0 - Y0 + h))


def sentinel(lat, lon, span, path):
    if not os.path.exists(path):
        w = min(span / max(np.cos(np.radians(lat)), .12), 180)
        url = ('https://tiles.maps.eox.at/wms?service=WMS&version=1.1.1&request=GetMap&layers=s2cloudless&styles='
               f'&srs=EPSG:4326&bbox={lon - w / 2:.6f},{lat - span / 2:.6f},{lon + w / 2:.6f},{lat + span / 2:.6f}'
               '&width=1024&height=1024&format=image/jpeg')
        if not fetch(url, path, 90):
            raise RuntimeError('no imagery for ' + path)
    return np.asarray(Image.open(path).convert('RGB')).astype('f4') / 255


FILL = np.array([24, 44, 77]) / 255        # what the mosaic paints where it has no data
blank_of = lambda s: (np.abs(s - FILL).max(2) < .02) | (s.max(2) < .012)


def reef(lat, lon, span, path):
    """Median of the clearest HLS days, for islands the mosaic does not know."""
    if not os.path.exists(path):
        w = span / np.cos(np.radians(lat))
        box = f'{lon - w / 2:.5f},{lat - span / 2:.5f},{lon + w / 2:.5f},{lat + span / 2:.5f}'
        jobs = [(l, datetime.date(2023, 4, 1) + datetime.timedelta(i)) for i in range(200) for l in ('S30', 'L30')]

        def grab(job):
            f = f'{path}.{job[0]}.{job[1]}.jpg'
            if not os.path.exists(f):
                fetch('https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi'
                    f'?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1&LAYERS=HLS_{job[0]}_Nadir_BRDF_Adjusted_Reflectance&SRS=EPSG:4326'
                    f'&BBOX={box}&WIDTH=1024&HEIGHT=1024&FORMAT=image/jpeg&TIME={job[1]}', f, 60, tries=2)
            try:
                a = np.asarray(Image.open(f).convert('RGB')).astype('f4') / 255
            except OSError:
                return None
            return None if (a.max(2) > .03).mean() < .97 else (float(a.min(2).mean() + a.min(2).std() * 2), a)
        with ThreadPoolExecutor(8) as ex:
            days = sorted((d for d in ex.map(grab, jobs) if d), key=lambda d: d[0])[:5]
        if not days:
            return None
        Image.fromarray(u8(np.median(np.stack([d[1] for d in days]), axis=0))).save(path, quality=95)
        print('  reef', path, len(days), 'days')
    return np.asarray(Image.open(path).convert('RGB')).astype('f4') / 255


LUM = np.array([.2126, .7152, .0722])
SEA = np.array([.105, .245, .375])        # clear deep water where Blue Marble has none to copy (lakes)


def water_of(s):
    """Bluer than it is green (dark forest is not), dark, and smooth (mountain shadow is not)."""
    lum = s @ LUM
    rough = np.sqrt(np.maximum(nd.uniform_filter(lum ** 2, 9) - nd.uniform_filter(lum, 9) ** 2, 0))
    w = np.clip((s[..., 2] - np.maximum(s[..., 0], s[..., 1]) - .025) / .035, 0, 1) * np.clip((.55 - s.max(2)) / .12, 0, 1)
    core = nd.binary_opening((w > .5) & (rough < .022), iterations=4)
    w = np.where(nd.binary_dilation(core, iterations=6), w, 0).astype('f4')
    # greener patches and JPEG blocks inside a body of water are water too; bright piers and boats are not
    w = np.maximum(w, nd.grey_closing(nd.gaussian_filter(w, 1.5), 45) * np.clip((.36 - s.max(2)) / .08, 0, 1))
    shore = nd.binary_dilation(core, iterations=14) & (s.max(2) < .25) & (s[..., 2] > s[..., 1] * .88) & (s[..., 2] > s[..., 0] * 1.05)
    w = np.maximum(w, shore)
    return nd.gaussian_filter(w, .8)


def sea_tone(near):
    """Blue Marble's water with the land taken out, so no pale coast bleeds into the sea."""
    b = near[..., 2]
    w = nd.binary_erosion(b - np.maximum(near[..., 0], near[..., 1] * .92) > .06, iterations=3).astype('f4')
    k = nd.gaussian_filter(w, 14)[..., None] + 1e-3
    return (nd.gaussian_filter(near * w[..., None], (14, 14, 0)) + 1e-3 * SEA) / k


def land_grade(wide, near, close):
    """Exposure and white balance that carry the mosaic's land onto Blue Marble's, plus auto-levels.

    One luminance curve and one restrained balance: per-channel curves turned mixed crops purple.
    Fitted on the 3 deg crop; the lift is set by the closest crop, the one that fills the screen.
    """
    def land(im, wet):
        lum = im @ LUM
        px = im[(wet < .1) & (lum > .05) & (im.min(2) < .55) & ~blank_of(im)]
        return px if len(px) > 4000 else None
    src, ref = land(wide, water_of(wide)), land(near, (near[..., 2] - near[..., 0] > .10))
    x = np.linspace(0, 1, 256)
    curve, balance = x ** .72, np.ones(3)
    if src is not None and ref is not None:
        q = [3, 15, 35, 50, 65, 85, 97]
        a, b = np.percentile(src @ LUM, q), np.percentile(ref @ LUM, q)
        a = np.maximum.accumulate(a + np.arange(len(q)) * 2e-3)
        fit = np.interp(x, np.r_[0, a, 1.001], np.r_[0, b, 1])
        curve = nd.gaussian_filter1d(np.maximum.accumulate(fit), 12, mode='nearest') * .6 + curve * .4
        ms, mr = np.median(src, 0), np.median(ref, 0)
        balance = np.clip((mr / (mr @ LUM)) / (ms / (ms @ LUM)), .82, 1.16) ** .6
        balance[2] = min(balance[2], balance[1])        # never push land towards magenta or blue
    px = land(close, water_of(close))
    gamma = 1.0
    if px is not None:
        mid = float(np.median(np.interp(px @ LUM, x, curve)))
        gamma = float(np.clip(np.log(.42 if mid < .42 else .42 + (mid - .42) * .35) / np.log(np.clip(mid, .02, .97)), .62, 1.9))

    def apply(im):
        lum = (im @ LUM)[..., None]
        out = np.interp(lum, x, curve) ** gamma
        chroma = (im - lum) * balance / np.maximum(lum, .04) + (balance - balance @ LUM)
        hot = np.clip((out - .50) / .40, 0, 1)            # pale sand and rock bleach rather than turn lemon
        rgb = out * (1 + chroma * (1.12 - .62 * hot))
        cap = rgb[..., :1] * (1.06 - .12 * hot)             # nor lime
        warm = rgb[..., :1] > rgb[..., 2:]
        rgb[..., 1:2] = np.where(warm & (hot > 0), np.minimum(rgb[..., 1:2], cap), rgb[..., 1:2])
        return np.clip(rgb, 0, 1)
    return apply


def webp(img, path, q):
    tmp = path + '.png'
    img.save(tmp)
    subprocess.run(['cwebp', '-quiet', '-m', '6', '-q', str(q), '-sharp_yuv', tmp, '-o', path], check=True)
    os.remove(tmp)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cache', default=CACHE); ap.add_argument('--out', default=OUT)
    ap.add_argument('--prune', action='store_true'); ap.add_argument('ids', nargs='*')
    a = ap.parse_args()
    out, s2 = a.out, os.path.join(a.cache, 's2')
    for d in (out, s2, os.path.join(a.cache, 'tiles')):
        os.makedirs(d, exist_ok=True)
    idx = os.path.join(out, 'index.json')
    done = json.load(open(idx))['places'] if os.path.exists(idx) else {}
    places = [p for p in json.load(open(f'{ROOT}/data/places.json')) if not p.get('body')]
    unknown = set(a.ids) - {p['id'] for p in places}
    if unknown:
        ap.error('not in data/places.json: ' + ', '.join(sorted(unknown)))
    polar = [p['id'] for p in places if abs(p['lat']) > 82]      # no Sentinel there, and lon/lat boxes degenerate
    if polar:
        print('no crops near the poles, the globe paints snow:', *polar)
    places = [p for p in places if p['id'] not in polar]
    tiles = Tiles(os.path.join(a.cache, 'tiles'))
    for p in sorted(places, key=lambda p: (p['lat'] < 0, int((p['lon'] + 180) // 90))):
        pid, lat, lon = p['id'], p['lat'], p['lon']
        if a.out != OUT and a.ids and pid not in a.ids:
            continue                              # a trial run bakes only what it was asked for
        if pid in done and done[pid] == [lat, lon] and pid not in a.ids and os.path.exists(f'{out}/{pid}.b.webp'):
            continue
        ref = grade(np.asarray(tiles.crop(lat, lon, SPAN_A, 2048)).astype('f4') / 255)
        webp(Image.fromarray(u8(ref)).filter(ImageFilter.UnsharpMask(.8, 35, 2)), f'{out}/{pid}.a.webp', 66)
        near = np.asarray(tiles.crop(lat, lon, SPAN_B[0], 1024)).astype('f4') / 255
        near = grade(near)
        shots = [sentinel(lat, lon, span, f'{s2}/{pid}_{lat}_{lon}_{span}.jpg') for span in SPAN_B]
        tone, tide, stack = land_grade(shots[0], near, shots[-1]), sea_tone(near), []
        for span, s in zip(SPAN_B, shots):
            k = span / SPAN_B[0]; e = 512 * (1 - k)
            zoom = lambda im: np.asarray(Image.fromarray(u8(im)).resize((1024, 1024), Image.BICUBIC, box=(e, e, 1024 - e, 1024 - e))) / 255
            fill, deep = zoom(near), zoom(tide)
            m = tone(s)
            # snow and cloud-white stay neutral; bright sand is not snow
            low = s.min(2, keepdims=True)
            pale = np.clip(1 - (s.max(2, keepdims=True) - low - .08) / .08, 0, 1)
            m = m + (np.maximum(m @ LUM, low[..., 0])[..., None] * np.array([.985, .995, 1.02]) - m) * np.clip((low - .42) / .25, 0, 1) * pale
            # water takes Blue Marble's depth tone; only real structure (shoals, silt, wakes) rides on top,
            # so the mosaic's coastal strips do not end in an edge
            wet = water_of(s)
            if (wet > .5).mean() > .002:
                rest = s - np.median(s[wet > .5], 0)
                rest = np.sign(rest) * np.maximum(np.abs(rest) - .045, 0) * 1.5
                m = m + (np.clip(deep + rest, 0, 1) - m) * wet[..., None]
            # hazy strips the mosaic lays along some coasts, over what Blue Marble knows is open sea
            open_sea = np.clip((fill[..., 2] - np.maximum(fill[..., 0], fill[..., 1] * .92) - .05) / .06, 0, 1) * np.clip((.62 - s.max(2)) / .15, 0, 1)
            lean = nd.gaussian_filter(open_sea, 2.0)[..., None] * {3.0: .92, 0.9: .6}.get(span, 0)
            m = m * (1 - lean) + fill * lean
            blank = nd.uniform_filter(blank_of(s).astype('f4'), 9)[..., None]          # holes in the mosaic
            if blank.max() > .5:
                gone = np.clip(nd.gaussian_filter(blank[..., 0], 12)[..., None] * 2 - .3, 0, 1) if blank.mean() < .9 else np.clip(blank * 2 - .6, 0, 1)
                m = m * (1 - gone) + (deep if blank.mean() < .9 else fill) * gone
                if span == SPAN_B[-1] and blank.mean() > .9:
                    isle = reef(lat, lon, span, f'{s2}/{pid}_{lat}_{lon}_hls.jpg')
                    if isle is not None:
                        # keep the reef's own colour, sit it on the surrounding ocean tone
                        m = np.clip(fill + (isle - np.median(isle.reshape(-1, 3), 0)) * 1.15, 0, 1)
            stack.append(u8(m))
        webp(Image.fromarray(np.vstack(stack)), f'{out}/{pid}.b.webp', 72)
        done[pid] = [lat, lon]
        print(pid, *(os.path.getsize(f'{out}/{pid}.{k}.webp') // 1024 for k in 'ab'), 'KB', flush=True)
        json.dump({'spanA': SPAN_A, 'spanB': SPAN_B, 'places': done}, open(idx, 'w'), indent=0)
    live = {p['id'] for p in places}
    if a.prune:
        for f in sorted(os.listdir(out)):
            if f.endswith(('.a.webp', '.b.webp')) and f[:-7] not in live:
                os.remove(os.path.join(out, f))
                print('removed', f)
    json.dump({'spanA': SPAN_A, 'spanB': SPAN_B, 'places': {k: v for k, v in done.items() if k in live}}, open(idx, 'w'), indent=0)


main()
