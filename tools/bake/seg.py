"""Semantic evidence: Mask2Former (ADE20K) + Mask2Former (COCO panoptic) + EoMT-DINOv3 (ADE20K) on overlapping perspective views."""
import cv2
import numpy as np
import torch
from geom import NARROW, WIDE, equirect_to_view_map, sample_view

MODELS = {
    "m2f-ade": ("facebook/mask2former-swin-large-ade-semantic", "aa25c92404a40599614215e76514c79b427c7527"),
    "m2f-coco": ("facebook/mask2former-swin-large-coco-panoptic", "85b535928a783691eaf27467a573b26d543336ea"),
    "eomt-ade": ("tue-mps/eomt-dinov3-ade-semantic-large-512", "1d1f172700ab69371df7afe778fe133fff7dd521"),
}
SIZE = {"m2f-ade": 1024, "m2f-coco": 1024, "eomt-ade": 512}
GROUPS = ["water", "sky", "tree", "grass", "snow", "terrain", "light", "other"]
WORDS = {
    "water": {"water", "sea", "river", "lake", "waterfall", "swimming pool", "fountain", "water-other"},
    "sky": {"sky", "sky-other-merged"},
    "tree": {"tree", "palm", "plant", "flower", "tree-merged", "potted plant"},
    "grass": {"grass", "field", "grass-merged"},
    "snow": {"snow"},
    "terrain": {"mountain", "rock", "earth", "sand", "hill", "land", "dirt track", "mountain-merged",
                "rock-merged", "dirt-merged", "path", "gravel"},
    "light": {"lamp", "light", "streetlight", "sconce", "chandelier"},
}
DEV = "mps" if torch.backends.mps.is_available() else "cpu"
_cache = {}


def _group_of(label):
    names = {s.strip() for s in label.lower().split(",")}
    for g, words in WORDS.items():
        if names & words:
            return GROUPS.index(g)
    return GROUPS.index("other")


def _load(key):
    if key not in _cache:
        from transformers import AutoModelForUniversalSegmentation
        repo, rev = MODELS[key]
        m = AutoModelForUniversalSegmentation.from_pretrained(repo, revision=rev).to(DEV).eval()
        n = len(m.config.id2label)
        lut = torch.zeros(n, len(GROUPS))
        for i in range(n):
            lut[i, _group_of(m.config.id2label[i])] = 1
        _cache[key] = (m, lut.to(DEV))
    return _cache[key]


@torch.no_grad()
def _predict(key, rgb):
    m, lut = _load(key)
    x = torch.from_numpy(rgb).to(DEV).float().permute(2, 0, 1)[None] / 255
    mean = torch.tensor([0.485, 0.456, 0.406], device=DEV)[:, None, None]
    std = torch.tensor([0.229, 0.224, 0.225], device=DEV)[:, None, None]
    out = m(pixel_values=(x - mean) / std)
    cls = out.class_queries_logits.softmax(-1)[0, :, :-1]
    masks = out.masks_queries_logits[0].sigmoid()
    g = torch.einsum("qg,qhw->ghw", cls @ lut, masks)
    g = g / g.sum(0, keepdim=True).clamp_min(1e-4)
    return g.permute(1, 2, 0).float().cpu().numpy()


def segment(img, out_w=2048, log=print):
    """img: HxWx3 uint8 equirect. Returns {model: float16 (H,W,groups)} normalised over groups."""
    W, H = out_w, out_w // 2
    res = {}
    for key in MODELS:
        acc = np.zeros((H, W, len(GROUPS)), np.float32)
        ws = np.zeros((H, W), np.float32)
        views = WIDE + NARROW
        for yaw, pitch, fov in views:
            p = _predict(key, sample_view(img, yaw, pitch, fov, SIZE[key]))
            u, v, w = equirect_to_view_map(yaw, pitch, fov, p.shape[0], W, H)
            q = cv2.remap(p, u, v, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
            acc += q * w[..., None]
            ws += w
        res[key] = (acc / np.maximum(ws, 1e-6)[..., None]).astype(np.float16)
        log(f"  seg {key} done")
    return res
