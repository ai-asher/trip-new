"""Turn coarse class evidence into soft, image-accurate mattes. Works at 4096x2048, outputs 2048x1024."""
import cv2
import numpy as np

WW, WH = 4096, 2048
OW, OH = 2048, 1024
PAD = 256
f32 = np.float32


def smooth(x, a, b):
    t = np.clip((x - a) / (b - a), 0, 1)
    return (t * t * (3 - 2 * t)).astype(f32)


def wrap(a, p=PAD):
    return np.concatenate([a[:, -p:], a, a[:, :p]], 1)


def unwrap(a, p=PAD):
    return a[:, p:-p]


def up(a):
    """Resize to working size with horizontal wrap."""
    k = WW // a.shape[1]
    p = PAD // k
    return unwrap(cv2.resize(wrap(a.astype(f32), p), (WW + 2 * p * k, WH), interpolation=cv2.INTER_CUBIC), p * k)


def down(a):
    return cv2.resize(a, (OW, OH), interpolation=cv2.INTER_AREA)


def box(a, r):
    return cv2.blur(a, (2 * r + 1, 2 * r + 1))


def guided(I, p, r, eps):
    """Colour guided filter (He et al.). I: HxWx3 in 0..1, p: HxW."""
    mI = box(I, r)
    mp = box(p, r)
    cov = box(I * p[..., None], r) - mI * mp[..., None]
    rr, rg, rb = (box(I[..., 0] * I[..., k], r) - mI[..., 0] * mI[..., k] for k in range(3))
    gg, gb = (box(I[..., 1] * I[..., k], r) - mI[..., 1] * mI[..., k] for k in (1, 2))
    bb = box(I[..., 2] ** 2, r) - mI[..., 2] ** 2
    rr, gg, bb = rr + eps, gg + eps, bb + eps
    i11, i12, i13 = gg * bb - gb * gb, gb * rb - rg * bb, rg * gb - gg * rb
    i22, i23, i33 = rr * bb - rb * rb, rb * rg - rr * gb, rr * gg - rg * rg
    det = rr * i11 + rg * i12 + rb * i13
    c0, c1, c2 = cov[..., 0], cov[..., 1], cov[..., 2]
    a = np.stack([i11 * c0 + i12 * c1 + i13 * c2, i12 * c0 + i22 * c1 + i23 * c2,
                  i13 * c0 + i23 * c1 + i33 * c2], -1) / det[..., None]
    b = mp - (a * mI).sum(-1)
    return ((box(a, r) * I).sum(-1) + box(b, r)).astype(f32)


def spread(I, mask, sigmas):
    """Local mean colour of I over mask, falling back to ever larger neighbourhoods."""
    out = np.zeros_like(I)
    done = np.zeros(mask.shape, f32)
    m = mask.astype(f32)
    for s in sigmas:
        k = max(1, int(s / 4))  # large blurs on a reduced grid
        sm = (mask.shape[1] // k, mask.shape[0] // k)
        num = cv2.GaussianBlur(cv2.resize(I * m[..., None], sm, interpolation=cv2.INTER_AREA), (0, 0), s / k)
        den = cv2.GaussianBlur(cv2.resize(m, sm, interpolation=cv2.INTER_AREA), (0, 0), s / k)
        num = cv2.resize(num, mask.shape[::-1])
        den = cv2.resize(den, mask.shape[::-1])
        w = np.clip(den / 0.05, 0, 1) * (1 - done)
        out += w[..., None] * num / np.maximum(den, 1e-5)[..., None]
        done += w
    return out / np.maximum(done, 1e-5)[..., None], done


def ell(r):
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def fill_sky(p, ground_pitch=12):
    """Models lose confidence on featureless or starry sky near the zenith. Anything 'not sky' that is not
    connected to the ground is sky, and so is everything well away from real foreground."""
    s = cv2.resize(p, (1024, 512), interpolation=cv2.INTER_AREA)
    w = wrap(s, 256)
    n, lab = cv2.connectedComponents((w < 0.55).astype(np.uint8), connectivity=8)
    row = int((90 - ground_pitch) / 180 * 512)
    grounded = np.zeros(n, bool)
    grounded[np.unique(lab[row:])] = True
    grounded[0] = False
    fg = grounded[lab]
    d = cv2.distanceTransform((~fg).astype(np.uint8), cv2.DIST_L2, 5)
    lift = unwrap(smooth(d, 3, 14), 256)
    return np.maximum(p, cv2.resize(lift, p.shape[::-1])) if fg.any() else p


def sky_matte(I, p, veg, gaps=True):
    """I, p, veg are wrapped working-size arrays. Colour-unmixes the sky edge and the gaps in foliage."""
    g = np.clip(guided(I, p, 10, 1e-4), 0, 1)
    sure_sky = cv2.erode((p > 0.9).astype(np.uint8), ell(5)) > 0
    sure_fg = cv2.erode((p < 0.1).astype(np.uint8), ell(5)) > 0
    band = cv2.dilate(((p > 0.05) & (p < 0.95)).astype(np.uint8), ell(4)) > 0
    F, fs = spread(I, sure_sky, (20, 60))
    # Foreground colour: only pixels that do not already look like sky, so gaps do not pollute it.
    looks_sky = np.linalg.norm(I - F, axis=-1) < 0.12
    B, bs = spread(I, sure_fg & ~looks_sky, (14, 50))
    d = F - B
    n2 = (d * d).sum(-1)
    a = ((I - B) * d).sum(-1) / np.maximum(n2, 1e-4)
    resid = np.linalg.norm(I - (B + np.clip(a, 0, 1.2)[..., None] * d), axis=-1)
    conf = smooth(np.sqrt(n2), 0.12, 0.3) * np.minimum(fs, bs)
    a = smooth(a, 0.12, 0.88)
    out = g * (1 - band) + band * (g * (1 - conf) + a * conf)
    if gaps:
        near = cv2.GaussianBlur(cv2.resize(sure_sky.astype(f32), None, fx=.125, fy=.125, interpolation=cv2.INTER_AREA), (0, 0), 8)
        near = smooth(cv2.resize(near, p.shape[::-1]), 0.02, 0.15)
        w = near * smooth(cv2.GaussianBlur(veg, (0, 0), 3), 0.25, 0.6) * conf * (1 - smooth(resid, 0.06, 0.16))
        out = np.maximum(out, w * smooth(a, 0.35, 0.95))
    out = np.where(sure_sky & ~band, 1, out)
    return np.clip(out, 0, 1).astype(f32)


def class_matte(I, p, r=8, eps=2e-4, lo=0.25, hi=0.75):
    return smooth(np.clip(guided(I, p, r, eps), 0, 1), lo, hi)


def pole_smooth(a, strength=1.0):
    """Blur along longitude proportionally to equirect stretching so the poles do not pinch."""
    H, W = a.shape
    out = a.copy()
    lat = np.abs((np.arange(H) + 0.5) / H - 0.5) * 180
    for y in np.where(lat > 60)[0]:
        s = strength * 1.5 / max(np.cos(np.radians(lat[y])), 1e-3)
        s = min(s, W / 6)
        k = np.fft.rfftfreq(W) * 2 * np.pi
        out[y] = np.fft.irfft(np.fft.rfft(a[y]) * np.exp(-0.5 * (k * s) ** 2), W)
    return out.astype(f32)


def extend_from(vals, valid):
    """Nearest valid value for every invalid pixel (keeps foreground depth right up to the silhouette)."""
    _, lab = cv2.distanceTransformWithLabels((~valid).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    lut = np.zeros(lab.max() + 1, f32)
    lut[lab[valid]] = vals[valid]
    return np.where(valid, vals, lut[lab])


def emissive(I, sky, floor=0.45):
    """Compact bright things that are clearly brighter than their surroundings. Broad lit facades drop out."""
    V = I.max(-1)
    bg = cv2.resize(cv2.GaussianBlur(cv2.resize(V, None, fx=.25, fy=.25, interpolation=cv2.INTER_AREA), (0, 0), 7), V.shape[::-1])
    e = smooth(V - bg, 0.12, 0.4) * smooth(V, floor, floor + 0.35)
    return e * (1 - smooth(sky, 0.3, 0.9))


def foam(I, water):
    """Whitewater: bright and desaturated relative to the surrounding water."""
    V, m = I.max(-1), I.min(-1)
    sat = (V - m) / np.maximum(V, 1e-3)
    base, _ = spread(V[..., None].repeat(3, -1), water > 0.6, (40, 120))
    return water * smooth(V - base[..., 0] * 0.6, 0.12, 0.42) * (1 - smooth(sat, 0.18, 0.4)) * smooth(V, 0.45, 0.75)


def rapids(I, water):
    """Water broken up by rocks: keep only pixels that look like moving white water, so rocks stay still."""
    V, m = I.max(-1), I.min(-1)
    sat = (V - m) / np.maximum(V, 1e-3)
    base, _ = spread(V[..., None].repeat(3, -1), water > 0.6, (40, 120))
    w = smooth(V - base[..., 0] * 0.75, 0.0, 0.3) * (1 - smooth(sat, 0.22, 0.45))
    return water * np.clip(cv2.GaussianBlur(w, (0, 0), 3) * 1.3, 0, 1)
