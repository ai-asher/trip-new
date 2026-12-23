"""Turn field recordings into loop-ready assets/audio/*.m4a and tools/audio/library.json.

  python master.py <dir with decoded 48 kHz source wavs> <repo root> [name ...]

Every loop file is written as [0.5 s tail][body of `loop` seconds][0.5 s head]: the signal is periodic with
period `loop`, so the engine may loop any window of exactly `loop` seconds and encoder padding cannot click.
Needs numpy, scipy, soundfile, pyloudnorm and macOS afconvert.
"""
import json, os, subprocess, sys, tempfile
import numpy as np, soundfile as sf, pyloudnorm as pyln
from scipy.signal import butter, sosfiltfilt, iirnotch, tf2sos, stft, istft

SR = 48000
PAD = 0.5
# name: src(s), a/b seconds, kind, hp/lp Hz, ride = strength 0..1 of slow gain riding, kbps
BED, POINT, SHOT = 'bed', 'point', 'shot'
SPEC = {
  # ── beds (stereo) ──
  'wind-ridge':   dict(src='65130_75224', a=4, b=56, kind=BED, hp=70, ride=.35, even=True),
  'wind-pines':   dict(src='58043_66544', a=62, b=126, kind=BED, hp=45, ride=.2),
  'wind-grass':   dict(src='36256_41588', a=62, b=126, kind=BED, hp=80, ride=.4, x=5),
  'wind-desert':  dict(src='44293_50371', a=58, b=123, kind=BED, hp=110, ride=.5),
  'bund':         dict(src='20599_23926', a=47, b=107, kind=BED, hp=75, ride=.6),
  'seine':        dict(src='52829_60350', a=62, b=128, kind=BED, hp=80, ride=.8),
  'lagoon':       dict(src='34352_39491', a=4, b=74, kind=BED, hp=75, ride=.5),
  'cove':         dict(src='41074_46871', a=3, b=70, kind=BED, hp=150, ride=.3),
  'ocean-far':    dict(src='58047_66548', a=4, b=68, kind=BED, hp=45, ride=.2),
  'reef':         dict(src='38523_44034', src2='64069_73885', a=78, b=142, kind=BED, hp=350, lp2=170, ride=.3, deco=41.0, ceil=-8),
  'cathedral':    dict(src='30282_34852', a=52, b=118, kind=BED, hp=150, ride=.6),
  'wind-snow':    dict(src='abiskowind', a=1.2, b=43.2, kind=BED, hp=150, ride=.9, x=6, ceil=-6, even=True),
  # ── positioned sources (mono) ──
  'surf-rocks':   dict(src='58002_66467', a=52, b=122, kind=POINT, hp=50, ride=.25),
  'surf-beach':   dict(src='63151_72659', a=40, b=102, kind=POINT, hp=55, ride=.1),
  'pebbles':      dict(src='37804_43263', a=57, b=112, kind=POINT, hp=90, ride=.3),
  'lake-lap':     dict(src='55366_63266', a=26, b=84, kind=POINT, hp=80, ride=.4),
  'waterfall':    dict(src='58662_67311', a=6, b=54, kind=POINT, hp=40, ride=.2),
  'stream':       dict(src='65016_75099', a=1, b=52, kind=POINT, hp=90, ride=.2),
  'leaves':       dict(src='64336_74242', a=6, b=62, kind=POINT, hp=170, ride=.3),
  'traffic-far':  dict(src='20822_24168', a=170, b=230, kind=POINT, hp=60, lp=520, ride=.5),
  'mooring':      dict(src='53018_60587', a=118, b=172, kind=POINT, hp=110, ride=.7),
  'drip':         dict(src='11780_13838', a=6, b=60, kind=POINT, hp=1100, ride=0, ceil=-6, dn=(61.0, 62.5)),
  # ── one-shots (mono) ──
  'bell-otagi':   dict(src='70093_81640', a=197.4, b=210, kind=SHOT, hp=180, lp=1100, fi=.02, fo=5),
  'ship-horn':    dict(src='72001_84085', a=8.3, b=18.6, kind=SHOT, hp=85, lp=3000, fi=.25, fo=1.6, dn=(36, 44)),
  'bund-clock':   dict(src='20822_24168', a=149.0, b=165.5, kind=SHOT, hp=240, lp=5000, fi=.05, fo=2.5, dn=(172, 182)),
  'thunder':      dict(src='thunder12', a=174.2, b=200, kind=SHOT, hp=28, lp=1800, fi=1.5, fo=8),
  'icefall':      dict(src='58692_67344', a=58, b=76, kind=SHOT, hp=160, fi=1.5, fo=4, dn=(28, 48)),
  'lake-ice':     dict(src='31033_35675', a=158.2, b=164.5, kind=SHOT, hp=60, lp=6000, fi=.02, fo=2.5, dn=(182, 200)),
  'robin':        dict(src='robin', a=19.7, b=22.6, kind=SHOT, hp=2200, fi=.05, fo=.5, dn=(12, 18)),
  'neddicky':     dict(src='neddicky', a=.05, b=2.8, kind=SHOT, hp=2600, fi=.05, fo=.3, dn=(2.9, 3.3)),
  'gull':         dict(src='gull_fuscus', a=9.75, b=12.7, kind=SHOT, hp=850, fi=.05, fo=.35, dn=(10.55, 11.75)),
  'train-valley': dict(src='13907_16224', a=104, b=160, kind=SHOT, hp=90, lp=1400, fi=9, fo=12),
  'barking-gecko':dict(src='gecko2', a=5.9, b=11.9, kind=SHOT, hp=2500, lp=6500, fi=.2, fo=.6, dn=(12.2, 13.0)),
}
KBPS = {BED: 96000, POINT: 56000, SHOT: 56000}
TARGET = {BED: -24.0, POINT: -24.0, SHOT: -22.0}  # integrated LUFS-ish; the design sets the mix
meter = pyln.Meter(SR)

def band(x, hp=None, lp=None, notch=()):
    if hp: x = sosfiltfilt(butter(2, hp, 'high', fs=SR, output='sos'), x, axis=0)
    if lp: x = sosfiltfilt(butter(2, lp, 'low', fs=SR, output='sos'), x, axis=0)
    for f in notch: x = sosfiltfilt(tf2sos(*iirnotch(f, 25, SR)), x, axis=0)
    return x

def even(x):
    """Give both channels the same long-term colour and level. One microphone in the wind is louder than the other,
    and in headphones that reads as a lean to one side that no turn of the head removes."""
    f, _, X = stft(x, SR, nperseg=4096, noverlap=3072, axis=0)          # (freq, channel, time)
    m = 10 * np.log10((np.abs(X) ** 2).mean(-1) + 1e-20); o = np.log2(np.maximum(f, 20))
    s = np.stack([[np.average(m[:, c], weights=np.exp(-((o - v) / .35) ** 2)) for v in o] for c in (0, 1)], 1)
    g = 10 ** (np.clip(s.mean(1, keepdims=True) - s, -9, 9) / 20)
    _, y = istft(X * g[:, :, None], SR, nperseg=4096, noverlap=3072, time_axis=-1, freq_axis=0)
    return (y.T if y.shape[0] == 2 else y)[:len(x)]

def ride(x, k, win=5.0):
    """Even out slow level drift (passing boats, gust swells) without touching anything faster than ~win."""
    if not k: return x
    hop = SR // 10
    r = np.sqrt([np.mean(x[i:i + hop] ** 2) + 1e-12 for i in range(0, len(x) - hop, hop)])
    db = 20 * np.log10(r); n = int(win * 10); w = np.hanning(2 * n + 1); w /= w.sum()
    s = np.convolve(np.pad(db, n, 'edge'), w, 'valid')
    g = 10 ** (-(s - np.median(s)) * k / 20)
    return x * np.interp(np.arange(len(x)), (np.arange(len(g)) + .5) * hop, g)[:, None]

def denoise(x, noise, floor=.06):
    """Gentle spectral gate: only for one-shots lifted out of a noisy recording."""
    f, t, N = stft(noise, SR, nperseg=2048, noverlap=1536, axis=0)
    th = np.sqrt((np.abs(N) ** 2).mean(-1, keepdims=True)) * 1.9
    f, t, X = stft(x, SR, nperseg=2048, noverlap=1536, axis=0)
    m = np.clip(1 - (th / (np.abs(X) + 1e-9)) ** 2, floor ** 2, 1) ** .5
    k = np.ones((3, 5)) / 15
    from scipy.ndimage import convolve
    m = convolve(m, k[:, None, :], mode='nearest')
    _, y = istft(X * m, SR, nperseg=2048, noverlap=1536, time_axis=-1, freq_axis=0)
    y = y.T if y.shape[0] < y.shape[-1] else y
    return y[:len(x)].reshape(len(x), -1)

def limit(x, db=-3):
    """Look-ahead peak limiter so splashes keep their shape but nothing exceeds -3 dBFS."""
    from scipy.ndimage import minimum_filter1d, gaussian_filter1d
    ceil = 10 ** (db / 20); p = np.abs(x).max(1); g = np.minimum(1, ceil / (p + 1e-9))
    g = gaussian_filter1d(minimum_filter1d(g, int(.02 * SR)), .004 * SR)
    return np.clip(x * g[:, None], -ceil, ceil)

def loudness(x):
    return meter.integrated_loudness(x)

def tile(x, L, X):
    """x holds L+X seconds. Equal-power fold of the tail onto the head -> periodic body of L seconds, padded."""
    l, n = int(round(L * SR)), int(round(X * SR)); p = int(PAD * SR)
    body = x[:l].copy(); t = np.linspace(0, np.pi / 2, n)[:, None]
    a, b = x[l:l + n], x[:n]
    rho = float(np.clip((a * b).sum() / np.sqrt((a ** 2).sum() * (b ** 2).sum() + 1e-20), 0, 1))
    body[:n] = (a * np.cos(t) + b * np.sin(t)) / np.sqrt(1 + rho * np.sin(2 * t))
    return np.concatenate([body[-p:], body, body[:p]])

def encode(x, path, bps):
    with tempfile.NamedTemporaryFile(suffix='.wav') as f:
        sf.write(f.name, x, SR, subtype='PCM_24')
        subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', '-b', str(bps), '-q', '127', '-s', '2', f.name, path], check=True)
    return os.path.getsize(path)

def load(src, name, a, b):
    x, sr = sf.read(f'{src}/{name}.wav', always_2d=True, start=int(a * SR), stop=int(b * SR)); assert sr == SR
    return x - x.mean(0)

def main():
    src, root, only = sys.argv[1], sys.argv[2], sys.argv[3:]
    lib_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'library.json')
    lib = json.load(open(lib_path)) if os.path.exists(lib_path) else {}
    for name, s in SPEC.items():
        if only and name not in only: continue
        k = s['kind']; a, b = s['a'], s['b']; x = load(src, s['src'], a, b)
        if 'dn' in s: x = denoise(x.mean(1, keepdims=True), load(src, s['src'], *s['dn']).mean(1, keepdims=True))
        if 'deco' in s:  # mono hydrophone -> decorrelated stereo from two moments of the same recording
            y = load(src, s['src'], a - s['deco'], b - s['deco']); x = np.stack([x.mean(1), y.mean(1)], 1)
        x = band(x, s.get('hp'), s.get('lp'), s.get('notch', ()))
        if 'src2' in s:
            z = np.stack([load(src, s['src2'], 128, 128 + b - a).mean(1), load(src, s['src2'], 60, 60 + b - a).mean(1)], 1)
            z = band(z, 32, s['lp2']); x = x / x.std() + .9 * z / z.std()
        if s.get('even'): x = even(x)
        x = ride(x, s.get('ride', 0))
        if k != BED: x = x.mean(1, keepdims=True) if 'dn' in s else x[:, :1] if s.get('left') else x.mean(1, keepdims=True)
        out = f'assets/audio/{name}.m4a'; e = dict(src=out, kind=k)
        if k == SHOT:
            n1, n2 = int(s['fi'] * SR), int(s['fo'] * SR)
            x[:n1] *= np.sin(np.linspace(0, np.pi / 2, n1))[:, None] ** 2; x[-n2:] *= np.cos(np.linspace(0, np.pi / 2, n2))[:, None] ** 2
            x *= 10 ** ((-6 - 20 * np.log10(np.abs(x).max())) / 20)
            e['dur'] = round(len(x) / SR, 2); y = x
        else:
            X = s.get('x', 4 if k == BED else 3); L = s.get('L') or int((b - a - X) * 10) / 10
            y = tile(x, L, X); body = y[int(PAD * SR):-int(PAD * SR)]
            y = limit(y * 10 ** ((TARGET[k] - loudness(body)) / 20), s.get('ceil', -3)); e.update(loop=L, start=PAD / 2)
        e['bytes'] = encode(y, os.path.join(root, out), KBPS[k])
        if k == BED:  # 9 s low-bitrate opening, so a place can sound before its full bed has arrived
            hl, hx = 9.0, 2.5; h = tile(x[:int((hl + hx) * SR)], hl, hx)
            h = limit(h * 10 ** ((TARGET[k] - loudness(h)) / 20), s.get('ceil', -3)); hp = f'assets/audio/{name}.head.m4a'
            e['head'] = dict(src=hp, loop=hl, start=PAD / 2, bytes=encode(h, os.path.join(root, hp), 48000))
        e['lufs'] = round(float(loudness(y)), 1) if len(y) > SR * .5 else None
        lib[name] = e; print(name, e, flush=True)
    json.dump(lib, open(lib_path, 'w'), indent=1, ensure_ascii=False)
    print('total', sum(e['bytes'] + e.get('head', {}).get('bytes', 0) for e in lib.values()) / 1e6, 'MB')

main()
