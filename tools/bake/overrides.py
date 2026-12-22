"""Author corrections, see docs/BAKE.md. Coordinates are view degrees: yaw from the image's left edge, pitch up."""
import json
from pathlib import Path

import cv2
import numpy as np

CLASSES = ("water", "sky", "veg", "emissive", "b", "depth")
DIR = Path(__file__).parent / "overrides"


def files(pid):
    d = DIR / pid
    return sorted(p for p in d.glob("*") if p.suffix in (".json", ".png")) if d.is_dir() else []


def _shape_mask(op, W, H):
    m = np.zeros((H, W), np.uint8)
    pts = np.array(op.get("polygon") or op.get("stroke"), np.float64)
    for off in (-360, 0, 360):  # yaw may run past 0/360 to cross the seam
        xy = np.stack([(pts[:, 0] + off) / 360 * W, (90 - pts[:, 1]) / 180 * H], -1)
        q = np.round(xy * 16).astype(np.int32)
        if "polygon" in op:
            cv2.fillPoly(m, [q], 255, cv2.LINE_AA, 4)
        else:
            cv2.polylines(m, [q], False, 255, max(1, round(op.get("width", 1) / 360 * W)), cv2.LINE_AA, 4)
    a = m.astype(np.float32) / 255
    f = op.get("feather", 0) / 360 * W
    return cv2.GaussianBlur(a, (0, 0), f) if f > 0.3 else a


def load(pid, W, H):
    """[(class, op, stage, mask 0..1, value)] in application order: json ops, then PNGs by name."""
    out = []
    for p in files(pid):
        if p.suffix == ".json":
            for op in json.loads(p.read_text()):
                if op["class"] not in CLASSES or op["op"] not in ("add", "sub", "keep", "set"):
                    raise ValueError(f"{p}: bad override {op}")
                out.append((op["class"], op["op"], op.get("stage", "post"), _shape_mask(op, W, H), op.get("value", 1.0)))
        else:  # water.add.png, sky.sub.pre.png
            parts = p.name.split(".")
            if parts[0] not in CLASSES or parts[1] not in ("add", "sub", "keep"):
                raise ValueError(f"{p}: expected <class>.<add|sub|keep>[.pre].png")
            m = cv2.resize(cv2.imread(str(p), cv2.IMREAD_GRAYSCALE), (W, H), interpolation=cv2.INTER_AREA)
            out.append((parts[0], parts[1], "pre" if "pre" in parts else "post", m.astype(np.float32) / 255, 1.0))
    return out


def apply(ops, stage, cls, a):
    for c, op, st, m, v in ops:
        if c != cls or st != stage:
            continue
        if op == "add":
            a = np.maximum(a, m * v)
        elif op == "sub":
            a = a * (1 - m)
        elif op == "keep":
            a = a * m
        else:
            a = a * (1 - m) + v * m
    return a
