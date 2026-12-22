"""Decode every encoded asset, loop it as the engine does and measure it. check.py <repo> [png dir]"""
import json, subprocess, sys, os, numpy as np, imageio_ffmpeg, pyloudnorm as pyln
FF = imageio_ffmpeg.get_ffmpeg_exe(); SR = 48000; root = sys.argv[1]; png = sys.argv[2] if len(sys.argv) > 2 else None
lib = json.load(open(f'{root}/tools/audio/library.json')); M = pyln.Meter(SR)
def dec(p, ch):
    r = subprocess.run([FF, '-v', 'error', '-i', f'{root}/{p}', '-f', 'f32le', '-ar', str(SR), '-ac', str(ch), '-'], capture_output=True)
    assert not r.stderr, r.stderr; return np.frombuffer(r.stdout, np.float32).reshape(-1, ch).astype(float)
bad = 0; imgs = []
for n, e in lib.items():
    for tag, s in [('', e)] + ([('.head', e['head'])] if 'head' in e else []):
        ch = 2 if e['kind'] == 'bed' else 1; x = dec(s['src'], ch); pk = 20 * np.log10(np.abs(x).max() + 1e-9); dc = np.abs(x.mean(0)).max()
        line = f"{n + tag:20s} dur={len(x) / SR:6.2f} peak={pk:6.1f} dc={dc:.1e}"
        if 'loop' in s:
            a = int(s['start'] * SR); L = int(round(s['loop'] * SR)); body = x[a:a + L]
            assert len(body) == L, n
            d = np.abs(np.diff(body, axis=0)); seam = np.abs(body[0] - body[-1]).max(); q = np.quantile(d, .999)
            # level step and spectral step across the seam vs. the distribution of the same step elsewhere
            w = int(.25 * SR); lv = np.array([10 * np.log10((body[i:i + w] ** 2).mean() + 1e-12) for i in range(0, L - w + 1, w)])
            st = np.abs(np.diff(lv)); ss = abs(lv[0] - lv[-1])
            line += f" LUFS={M.integrated_loudness(body):6.1f} seam/q99.9={seam / q:4.2f} step={ss:4.1f}dB (p95 {np.quantile(st, .95):4.1f})"
            if ch == 2: line += f" corr={np.corrcoef(body.T)[0, 1]:5.2f}"
            if seam > 1.5 * q or ss > max(3, 1.5 * np.quantile(st, .95)): line += '  <-- CHECK'; bad += 1
            y = np.concatenate([body[-8 * SR:], body[:8 * SR]])
        else: y = x
        if pk > -1 or dc > 1e-3: line += '  <-- LEVEL'; bad += 1
        print(line)
        if not tag: imgs.append((n, y.mean(1), 'loop' in s, x.mean(1)))
print('problems:', bad)
if png:
    import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
    from scipy.signal import stft
    def spec(a, x):
        f, t, Z = stft(x, SR, nperseg=4096, noverlap=3072); D = 20 * np.log10(np.abs(Z) + 1e-7); fg = np.geomspace(40, 20000, 200); D = D[np.searchsorted(f, fg).clip(0, len(f) - 1)]
        r = np.percentile(D, 99.5); a.imshow(D, origin='lower', aspect='auto', extent=[0, t[-1], 0, 200], vmin=r - 75, vmax=r, cmap='magma'); a.set_yticks([np.searchsorted(fg, v) for v in (100, 1000, 8000)]); a.set_yticklabels(['100', '1k', '8k'], fontsize=6); a.tick_params(axis='x', labelsize=6)
    for k in range(0, len(imgs), 10):
        g = imgs[k:k + 10]; fig, ax = plt.subplots(len(g), 2, figsize=(19, 1.9 * len(g)), squeeze=False)
        for (n, y, lp, x), (a, b) in zip(g, ax):
            spec(a, x); a.set_title(n + ' (whole file)', fontsize=7, loc='left'); spec(b, y); b.set_title('8 s either side of the loop seam' if lp else 'one-shot', fontsize=7, loc='left')
            if lp: b.axvline(8, color='c', lw=.4)
        plt.tight_layout(); plt.savefig(f'{png}/asset{k // 10}.png', dpi=90); plt.close()
