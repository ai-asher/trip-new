"""Equirectangular <-> perspective geometry. Yaw 0 = image left edge + 180 deg is NOT assumed:
yaw here is degrees from the image's left edge (same as places.json), pitch up is positive."""
import cv2
import numpy as np


def _rot(yaw_deg, pitch_deg):
    y, p = np.radians([yaw_deg, pitch_deg])
    ry = np.array([[np.cos(y), 0, np.sin(y)], [0, 1, 0], [-np.sin(y), 0, np.cos(y)]])
    rx = np.array([[1, 0, 0], [0, np.cos(p), -np.sin(p)], [0, np.sin(p), np.cos(p)]])
    return ry @ rx  # camera (x right, y down, z forward) -> world


def view_to_equirect_map(yaw, pitch, fov, size, W, H):
    """For each view pixel: equirect pixel coordinates."""
    f = 0.5 * size / np.tan(np.radians(fov) / 2)
    c = (np.arange(size) + 0.5 - size / 2) / f
    x, y = np.meshgrid(c, c)
    d = np.stack([x, y, np.ones_like(x)], -1) @ _rot(yaw, pitch).T
    d /= np.linalg.norm(d, axis=-1, keepdims=True)
    lon = np.degrees(np.arctan2(d[..., 0], d[..., 2])) % 360
    lat = np.degrees(np.arcsin(np.clip(-d[..., 1], -1, 1)))
    return (lon / 360 * W - 0.5).astype(np.float32), ((90 - lat) / 180 * H - 0.5).astype(np.float32)


def sample_view(img, yaw, pitch, fov, size):
    H, W = img.shape[:2]
    mx, my = view_to_equirect_map(yaw, pitch, fov, size, W, H)
    pad = 8  # horizontal wrap so interpolation is correct across the seam
    src = np.concatenate([img[:, -pad:], img, img[:, :pad]], 1)
    # remap is limited to 32767 px per side, fine for 8k
    return cv2.remap(src, mx + pad, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


def equirect_to_view_map(yaw, pitch, fov, size, W, H):
    """For each equirect pixel: view pixel coordinates and a feathered blend weight (0 outside)."""
    lon = np.radians((np.arange(W) + 0.5) / W * 360)
    lat = np.radians(90 - (np.arange(H) + 0.5) / H * 180)
    lon, lat = np.meshgrid(lon, lat)
    d = np.stack([np.cos(lat) * np.sin(lon), -np.sin(lat), np.cos(lat) * np.cos(lon)], -1)
    d = d @ _rot(yaw, pitch)
    z = d[..., 2]
    t = np.tan(np.radians(fov) / 2)
    ok = z > 1e-3
    zz = np.where(ok, z, 1)
    u, v = d[..., 0] / zz / t, d[..., 1] / zz / t
    edge = np.clip(1 - np.maximum(np.abs(u), np.abs(v)), 0, 1)
    w = np.where(ok, np.clip(edge / 0.35, 0, 1), 0)
    w = (w * w * (3 - 2 * w)).astype(np.float32)
    return ((u + 1) / 2 * size - 0.5).astype(np.float32), ((v + 1) / 2 * size - 0.5).astype(np.float32), w


# (yaw, pitch, fov): wide views give context, narrow ones along the horizon give edges.
WIDE = ([(y, 0, 90) for y in range(0, 360, 45)] + [(y, 45, 90) for y in range(0, 360, 60)]
        + [(y, -45, 90) for y in range(30, 390, 60)] + [(0, 90, 100), (0, -90, 100)])
NARROW = [(y, p, 58) for p in (14, -22) for y in range(0, 360, 30)]
