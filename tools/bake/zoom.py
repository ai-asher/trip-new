#!/usr/bin/env python3
"""Close-up of a matte edge: zoom.py <id> <yaw> <pitch> [fov=25] [class=sky] -> dev/bake/zoom-<id>-<class>-<yaw>.jpg
Left: photo. Middle: matte. Right: photo with the class replaced by flat magenta (halos show up here)."""
import sys

import cv2
import numpy as np

from bake import SCENE, SHEETS, load_places, source_of
from geom import sample_view


def main():
    pid, yaw, pitch = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
    fov = float(sys.argv[4]) if len(sys.argv) > 4 else 25
    cls = sys.argv[5] if len(sys.argv) > 5 else "sky"
    tex, ch = {"water": ("seg", 0), "sky": ("seg", 1), "veg": ("seg", 2),
               "depth": ("aux", 0), "emissive": ("aux", 1), "b": ("aux", 2)}[cls]
    place = next(p for p in load_places() if p["id"] == pid)
    img = cv2.imread(str(source_of(place)))
    m = cv2.imread(str(SCENE / f"{pid}.{tex}.webp"))[..., 2 - ch]
    a = sample_view(img, yaw, pitch, fov, 800)
    b = sample_view(m[..., None].repeat(3, -1), yaw, pitch, fov, 800)
    t = b.astype(np.float32) / 255
    c = a * (1 - t) + np.array([255, 0, 255]) * t
    SHEETS.mkdir(parents=True, exist_ok=True)
    out = SHEETS / f"zoom-{pid}-{cls}-{yaw:g}.jpg"
    cv2.imwrite(str(out), np.hstack([a, b, c.astype(np.uint8)]))
    print(out)


if __name__ == "__main__":
    main()
