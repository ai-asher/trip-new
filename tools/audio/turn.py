"""turn.py <render dir> <repo> : one full turn of the head per source (measure.mjs turn). Is each source where the design says?"""
import json, sys, glob, os, numpy as np
from scipy.signal import butter, sosfilt
d, root = sys.argv[1:3]; book = json.load(open(f'{root}/data/sound.json')); R = 48000; bad = 0; hp = butter(2, 700, 'high', fs=R, output='sos')
for p in sorted(glob.glob(f'{d}/turn.*.f32')):
    _, k, i, _ = os.path.basename(p).split('.'); x = np.fromfile(p, np.float32).reshape(-1, 2).astype(float); des = book['places'][k]
    s = des['bed'] if i == 'bed' else des['sources'][int(i)]; y = x if i == 'bed' else sosfilt(hp, x, axis=0)
    e = np.array([(y[j * R:(j + 1) * R] ** 2).mean(0) for j in range(36)]) + 1e-15; yaw = np.arange(36) * 10 + 5
    ild = 10 * np.log10(e[:, 1] / e[:, 0]); a = np.radians(s['yaw'] - yaw)          # + = right ear louder, a > 0 = source to the right
    c = np.polyfit(np.sin(a), ild, 1); fit = np.corrcoef(np.sin(a), ild)[0, 1]; tot = 10 * np.log10(e.sum(1)); front = tot[np.cos(a) > .8].mean() - tot[np.cos(a) < -.8].mean()
    ok = c[0] > 0 and (i == 'bed' or fit > .85); bad += not ok
    if i == 'bed' or not ok or abs(c[1]) > 1.5: print(f"{k:22s} {i:4s} {s['file']:12s} ILD swing={2 * c[0]:5.1f} dB offset={c[1]:+4.1f} fit={fit:4.2f} front-back={front:+4.1f} dB {'' if ok else '<-- WRONG'}")
print('renders', len(glob.glob(f'{d}/turn.*.f32')), 'wrong', bad)
