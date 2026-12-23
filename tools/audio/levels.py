"""levels.py <render dir> <repo> : read level.*.f32, report, and update levels.json so every place meets its target."""
import json, os, sys, glob, numpy as np, pyloudnorm as pyln
d, root = sys.argv[1:3]; here = os.path.dirname(os.path.abspath(__file__)); book = json.load(open(f'{root}/data/sound.json')); M = pyln.Meter(48000)
f = f'{here}/levels.json'; L = json.load(open(f)) if os.path.exists(f) else {}; worst = 0
for p in sorted(glob.glob(f'{d}/level.*.f32')):
    k = os.path.basename(p)[6:-4]; x = np.fromfile(p, np.float32).reshape(-1, 2).astype(float)[48000 * 4:]
    des = book['fallback'][k[1:]] if k[0] == '~' else book['places'][k]; l = M.integrated_loudness(x) if np.abs(x).max() > 0 else -np.inf;
    if des.get('silent'): print(k, 'SILENT design: max |sample| =', np.abs(x).max()); continue
    e = des['target'] - l; worst = max(worst, abs(e))
    P = np.abs(np.fft.rfft(x.mean(1) * np.hanning(len(x)))) ** 2; fr = np.fft.rfftfreq(len(x), 1 / 48000); cen = (P * fr).sum() / P.sum(); low = P[fr < 100].sum() / P.sum()
    print(f"{k:24s} LUFS={l:6.1f} target={des['target']} err={e:+5.1f} peak={20 * np.log10(np.abs(x).max()):6.1f} dc={np.abs(x.mean(0)).max():.0e} centroid={cen:5.0f}Hz <100Hz={low:4.0%} LR={10 * np.log10((x[:, 0] ** 2).mean() / (x[:, 1] ** 2).mean()):+4.1f}dB")
    L[k] = round(des['level'] + e, 2)
json.dump(L, open(f, 'w'), indent=1); print('worst error', round(worst, 2))
