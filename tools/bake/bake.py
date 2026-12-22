#!/usr/bin/env python3
"""Bake scene mattes. Usage: bake.py all | <id>... [--force] [--check] [--no-sheet]   (see docs/BAKE.md)"""
import argparse
import hashlib
import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import overrides as ov  # noqa: E402
import refine as rf  # noqa: E402

SCENE, CACHE, SHEETS = ROOT / "assets/scene", HERE / ".cache", ROOT / "dev/bake"
RAW_VERSION = "1"      # bump when model evidence (seg.py, depth.py, geom.py) changes
REFINE_VERSION = "1"   # bump when refine.py / this file changes output
WEIGHTS = {"m2f-ade": 0.45, "m2f-coco": 0.25, "eomt-ade": 0.30}
G = {g: i for i, g in enumerate(["water", "sky", "tree", "grass", "snow", "terrain", "light", "other"])}
DEFAULTS = {
    "b": "none",             # what aux.B means: snow | foam | none
    "sky": True, "water": True, "veg": True,   # False -> matte left empty on purpose
    "rapids": False,         # rocks break the water up: keep only white water, let the stones stand still
    "lights": False,         # emissive matte wanted
    "vegFar": [25, 70],      # vegetation fades out between these distances (in units of the nadir distance)
    "foamFar": [60, 150],    # same units; bright distant water is glare, not foam
    "skyFloor": -8,          # no sky below this pitch (stops reflections being called sky)
    "waterFloor": -90,       # no water below this pitch
    "lightFloor": -90,       # no emissive below this pitch (reflections on wet ground)
    "underwater": False,     # camera is submerged
    "notes": [],
}


def sha(*parts):
    h = hashlib.sha256()
    for p in parts:
        h.update(p if isinstance(p, bytes) else str(p).encode())
    return h.hexdigest()


def load_places():
    d = json.loads((ROOT / "data/places.json").read_text())
    return d if isinstance(d, list) else d["places"]


def source_of(place):
    p = place["pano"]
    for k in ("hi", "src"):
        if p.get(k) and (ROOT / p[k]).exists():
            return ROOT / p[k]
    raise FileNotFoundError(f"{place['id']}: no panorama on disk")


def raw_evidence(pid, img, src_hash, log):
    f = CACHE / f"{pid}-{src_hash[:12]}-r{RAW_VERSION}.npz"
    if not f.exists():
        import depth
        import seg
        assert seg.GROUPS == list(G)
        s = seg.segment(img, log=log)
        d = depth.distance(img)
        CACHE.mkdir(exist_ok=True)
        tmp = f.with_suffix(".tmp.npz")
        np.savez_compressed(tmp, logd=d, **{k: np.round(v.astype(np.float32) * 255).astype(np.uint8) for k, v in s.items()})
        tmp.rename(f)
    return np.load(f)


def compute(img, raw, cfg, ops):
    warn = []
    I = rf.wrap(img.astype(np.float32) / 255)
    pre = lambda c, a: ov.apply(ops, "pre", c, a)      # noqa: E731
    post = lambda c, a: ov.apply(ops, "post", c, a)    # noqa: E731
    ev = sum(raw[k].astype(np.float32) * w for k, w in WEIGHTS.items()) / 255
    U = lambda a: np.clip(rf.up(a), 0, 1)              # noqa: E731
    lat = 90 - (np.arange(rf.WH) + 0.5) / rf.WH * 180

    p_tree, p_grass = U(ev[..., G["tree"]]), U(ev[..., G["grass"]])
    p_veg = np.clip(p_tree + p_grass, 0, 1)
    p_sky = U(ev[..., G["sky"]]) if cfg["sky"] else np.zeros_like(p_veg)
    floor = rf.smooth(lat, cfg["skyFloor"] - 3, cfg["skyFloor"])[:, None]
    lost = float((p_sky * (1 - floor)).mean())
    if lost > 0.002:
        warn.append(f"sky evidence below pitch {cfg['skyFloor']} suppressed ({lost:.1%} of image)")
    if p_sky.max() > 0.5:
        p_sky = rf.fill_sky(p_sky)
    p_sky = pre("sky", p_sky * floor)
    sky = rf.unwrap(rf.sky_matte(I, rf.wrap(p_sky), rf.wrap(p_veg))) if p_sky.max() > 0.5 else np.zeros_like(p_sky)
    sky = post("sky", sky * floor)

    e_w = ev[..., G["water"]]
    if cfg["underwater"]:  # water = open water column incl. the surface seen from below; ADE copes best
        e_w = (raw["m2f-ade"][..., G["water"]].astype(np.float32) + raw["m2f-ade"][..., G["sky"]]) / 255
    p_water = U(e_w) if cfg["water"] else np.zeros_like(p_veg)
    p_water = pre("water", p_water * rf.smooth(lat, cfg["waterFloor"] - 6, cfg["waterFloor"])[:, None])
    water = rf.unwrap(rf.class_matte(I, rf.wrap(p_water))) * (1 - sky)
    if cfg["rapids"]:
        water = rf.unwrap(rf.rapids(I, rf.wrap(water)))
    water = post("water", water)

    # depth: foreground depth is carried up to the silhouette, sky is infinitely far
    logd = cv2.resize(rf.wrap(raw["logd"], 68), (2048 + 256, 1024), interpolation=cv2.INTER_CUBIC)[:, 128:-128]
    s_o = rf.down(sky)
    valid = cv2.erode((s_o < 0.05).astype(np.uint8), rf.ell(3)) > 0
    if valid.mean() > 0.02:
        logd = rf.unwrap(rf.extend_from(rf.wrap(logd, 128), rf.wrap(valid, 128)), 128) if (~valid).any() else logd
    Io = rf.wrap(rf.down(img.astype(np.float32) / 255), 128)
    logd = rf.unwrap(rf.guided(Io, rf.wrap(logd, 128), 6, 1e-3), 128)
    logd = rf.pole_smooth(logd)
    fg = s_o < 0.5
    near = float(np.percentile(logd[fg], 0.5)) if fg.any() else 0.0
    nadir = float(np.median(logd[-60:]))
    inv = np.clip(np.exp(-0.5 * (logd - near)), 0, 1) * (1 - s_o)
    inv = post("depth", cv2.resize(inv, (rf.WW, rf.WH))) if any(o[0] == "depth" for o in ops) else inv
    inv = rf.down(inv) if inv.shape[0] != rf.OH else inv

    rel = cv2.resize(np.exp(logd - nadir), (rf.WW, rf.WH))
    if cfg["veg"]:
        p_v = pre("veg", p_veg * (1 - rf.smooth(rel, *cfg["vegFar"])))
        veg = rf.unwrap(rf.class_matte(I, rf.wrap(p_v), 6, 4e-4, 0.3, 0.8))
    else:
        veg = np.zeros_like(p_veg)
    veg = post("veg", veg * (1 - sky) * (1 - water))

    if cfg["b"] == "snow":
        p_b = pre("b", U(raw["m2f-coco"][..., G["snow"]].astype(np.float32) / 255))
        b = rf.unwrap(rf.class_matte(I, rf.wrap(p_b), 6, 2e-4)) * (1 - sky) * (1 - water)
    elif cfg["b"] == "foam":
        b = pre("b", rf.unwrap(rf.foam(I, rf.wrap(water))) * (1 - rf.smooth(rel, *cfg["foamFar"])))
    else:
        b = np.zeros_like(sky)
    b = post("b", b)
    em = rf.unwrap(rf.emissive(I, rf.wrap(sky))) if cfg["lights"] else np.zeros_like(sky)
    em = em * (1 - veg) * rf.smooth(lat, cfg["lightFloor"] - 1, cfg["lightFloor"])[:, None]
    em = post("emissive", em)

    seg = np.stack([rf.down(a) for a in (water, sky, veg)], -1)
    # keep small lamps visible after the 2x reduction
    em_o = 0.5 * rf.down(em) + 0.5 * cv2.resize(cv2.dilate(em, np.ones((2, 2))), (rf.OW, rf.OH), interpolation=cv2.INTER_AREA)
    aux = np.stack([inv, em_o, rf.down(b)], -1)
    q = lambda a: np.round(np.clip(a, 0, 1) * 255).astype(np.uint8)  # noqa: E731

    def clean(a):  # crush near-0/near-1 dust: invisible, and it halves the file
        a = q(a)
        a[a < 6] = 0
        a[a > 249] = 255
        return a

    seg = clean(seg)
    aux = np.dstack([q(aux[..., :1]), clean(aux[..., 1:])])
    return seg, aux, near, nadir, warn


def coverage(a):
    w = np.cos(np.radians(90 - (np.arange(a.shape[0]) + 0.5) / a.shape[0] * 180))
    return round(float((a.mean(1) / 255 * w).sum() / w.sum()), 4)


def sheet(pid, img, seg, aux, path):
    im = cv2.resize(img, (rf.OW, rf.OH), interpolation=cv2.INTER_AREA).astype(np.float32)
    dim = im.mean(-1, keepdims=True) * 0.55
    dim = np.repeat(dim, 3, -1)

    def over(a, col):
        a = a[..., None].astype(np.float32) / 255
        return dim * (1 - 0.7 * a) + np.array(col, np.float32) * 0.7 * a

    turbo = cv2.applyColorMap(aux[..., 0], cv2.COLORMAP_TURBO)[..., ::-1].astype(np.float32)
    tiles = [("photo", im), ("water", over(seg[..., 0], (40, 140, 255))), ("sky", over(seg[..., 1], (255, 60, 60))),
             ("vegetation", over(seg[..., 2], (60, 255, 60))), ("inverse depth", turbo),
             ("emissive (yellow) + aux.B (cyan)", over(aux[..., 1], (255, 220, 0)) * 0.5 + over(aux[..., 2], (0, 255, 255)) * 0.5)]
    out = []
    for name, t in tiles:
        t = cv2.resize(np.clip(t, 0, 255).astype(np.uint8), (1280, 640), interpolation=cv2.INTER_AREA)
        t[:36, :460] //= 3
        cv2.putText(t, f"{pid}  {name}", (12, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 1, cv2.LINE_AA)
        out.append(t)
    rows = [np.hstack(out[i:i + 2]) for i in range(0, 6, 2)]
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(np.vstack(rows)).save(path, quality=88)


def bake(place, scenes, args):
    pid = place["id"]
    src = source_of(place)
    data = src.read_bytes()
    src_hash = sha(data)
    cfg = {**DEFAULTS, **scenes.get(pid, {})}
    ops_hash = sha(*[x for f in ov.files(pid) for x in (f.name, f.read_bytes())])
    stamp = sha(src_hash, json.dumps(cfg, sort_keys=True), ops_hash, RAW_VERSION, REFINE_VERSION)[:16]
    side, f_seg, f_aux = (SCENE / f"{pid}.{e}" for e in ("json", "seg.webp", "aux.webp"))
    fresh = side.exists() and f_seg.exists() and f_aux.exists() and json.loads(side.read_text()).get("stamp") == stamp
    if args.check:
        print(f"{'ok   ' if fresh else 'STALE'} {pid}")
        return fresh
    if fresh and not args.force:
        print(f"skip {pid}")
        return True
    t0 = time.time()
    print(f"bake {pid} ({src.name})", flush=True)
    img = cv2.cvtColor(cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR), cv2.COLOR_BGR2RGB)
    if img.shape[1] != rf.WW:
        interp = cv2.INTER_AREA if img.shape[1] > rf.WW else cv2.INTER_CUBIC
        img = cv2.resize(img, (rf.WW, rf.WH), interpolation=interp)
    raw = raw_evidence(pid, img, src_hash, lambda m: print(m, flush=True))
    seg, aux, near, nadir, warn = compute(img, raw, cfg, ov.load(pid, rf.WW, rf.WH))
    SCENE.mkdir(parents=True, exist_ok=True)
    Image.fromarray(seg).save(f_seg, lossless=True, quality=100, method=6)
    Image.fromarray(aux).save(f_aux, lossless=True, quality=100, method=6)
    import depth
    import seg as segm
    names = ("water", "sky", "vegetation"), ("emissive", cfg["b"] if cfg["b"] != "none" else "b")
    cov = {n: coverage(seg[..., i]) for i, n in enumerate(names[0])}
    cov.update({n: coverage(aux[..., i + 1]) for i, n in enumerate(names[1])})
    side.write_text(json.dumps({
        "id": pid, "size": [rf.OW, rf.OH], "aux_b": cfg["b"], "coverage": cov,
        "empty": [n for n, v in cov.items() if v < 0.0005],
        "depth": {"encoding": "R/255 = sqrt(near/distance); 0 = sky/infinite", "gamma": 0.5,
                  "nadirOverNear": round(float(np.exp(nadir - near)), 3),
                  "note": "relative scale; distance is radial from the camera"},
        "warnings": list(cfg["notes"]) + warn,
        "overrides": [f.name for f in ov.files(pid)],
        "source": {"file": str(src.relative_to(ROOT)), "sha256": src_hash},
        "models": {**{k: f"{r}@{v[:12]}" for k, (r, v) in segm.MODELS.items()}, "depth": f"{depth.REPO[0]}@{depth.REPO[1][:12]}"},
        "pipeline": f"{RAW_VERSION}.{REFINE_VERSION}", "stamp": stamp}, ensure_ascii=False, indent=1) + "\n")
    if not args.no_sheet:
        sheet(pid, img, seg, aux, SHEETS / f"{pid}.jpg")
    kb = (f_seg.stat().st_size + f_aux.stat().st_size) // 1024
    print(f"  done {time.time() - t0:.0f}s  {kb} KB  {cov} {warn or ''}", flush=True)
    return True


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("ids", nargs="+", help="place ids, or 'all'")
    ap.add_argument("--force", action="store_true", help="rebuild even if up to date (model cache is still used)")
    ap.add_argument("--check", action="store_true", help="only report stale places; exit 1 if any")
    ap.add_argument("--no-sheet", action="store_true")
    args = ap.parse_args()
    places = {p["id"]: p for p in load_places()}
    ids = list(places) if args.ids == ["all"] else args.ids
    unknown = [i for i in ids if i not in places]
    if unknown:
        ap.error(f"not in data/places.json: {', '.join(unknown)}")
    scenes = json.loads((HERE / "scenes.json").read_text())
    results = []
    for i in ids:
        try:
            results.append(bake(places[i], scenes, args))
        except Exception as e:  # keep going through the catalog, report at the end
            print(f"FAIL {i}: {type(e).__name__}: {e}", file=sys.stderr)
            results.append(False)
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
