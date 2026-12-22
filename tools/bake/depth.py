"""Panoramic distance from DA-2 (vendored, Apache-2.0), run on two rolls and merged so the seam is consistent."""
import sys
from pathlib import Path

import cv2
import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).parent / "vendor"))
REPO = ("haodongli/DA-2", "0d55ccb5e46b8ed4715fae3a4c04fc897f1689f3")
CONFIG = {
    "inference": {"min_pixels": 580000, "max_pixels": 620000},
    "spherevit": {
        "vit_w_esphere": {"input_dims": [1024] * 4, "hidden_dim": 512, "num_heads": 8, "expansion": 4,
                          "num_layers_head": [2, 2, 2], "dropout": 0.0, "layer_scale": 0.0001, "out_dim": 64,
                          "kernel_size": 3, "num_prompt_blocks": 1, "use_norm": False},
        "sphere": {"width": 1092, "height": 546, "hfov": 6.2832, "vfov": 3.1416}},
}
DEV = "mps" if torch.backends.mps.is_available() else "cpu"
_model = None


def _load():
    global _model
    if _model is None:
        from da2.spherevit import SphereViT
        _model = SphereViT.from_pretrained(REPO[0], revision=REPO[1], config=CONFIG).eval()
        _model = _model.to(torch.device(DEV))
    return _model


@torch.no_grad()
def _run(img):
    x = torch.from_numpy(img).float().permute(2, 0, 1)[None].to(DEV) / 255
    return _load()(x)[0].float().cpu().numpy()


def distance(img):
    """img: equirect uint8. Returns log-distance (H=546, W=1092), arbitrary scale."""
    W, H = 1092, 546
    small = cv2.resize(img, (W, H), interpolation=cv2.INTER_AREA)
    acc, ws, ref = np.zeros((H, W)), np.zeros((H, W)), None
    x = (np.arange(W) + 0.5) / W
    w1 = np.clip(np.minimum(x, 1 - x) / 0.25, 0.0, 1)[None] ** 2 + 1e-4  # distrust the borders of each roll
    for k in range(3):
        s = k * W // 3
        d = np.log(np.maximum(_run(np.roll(small, -s, 1)), 1e-4))
        d, w = np.roll(d, s, 1), np.roll(np.broadcast_to(w1, (H, W)), s, 1)
        if ref is None:
            ref = d
        else:
            d = d + np.median(ref - d)
        acc += d * w
        ws += w
    return (acc / ws).astype(np.float32)
