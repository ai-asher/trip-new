"""Sound design of every place. Writes data/sound.json and the "## Sound" section of CREDITS.md.
  python design.py <raw dir with */meta.json> <repo root>
`levels.json` (written by measure.mjs from real renders of the engine) brings each place to its target loudness."""
import hashlib, json, os, re, sys
raw, root = sys.argv[1:3]; here = os.path.dirname(os.path.abspath(__file__))
lib = json.load(open(f'{here}/library.json')); lv = f'{here}/levels.json'; levels = json.load(open(lv)) if os.path.exists(lv) else {}

def bed(file, yaw, gain=0, breath=1.5, **k): return dict(file=file, yaw=yaw, gain=gain, breath=breath, **k)
def src(file, yaw, pitch, distance, gain=0, spread=0, **k): return dict(file=file, yaw=yaw, pitch=pitch, distance=distance, gain=gain, spread=spread, **k)
def shot(file, yaw, pitch, distance, every, gain=0, **k): return dict(file=file, yaw=yaw, pitch=pitch, distance=distance, every=every, gain=gain, **k)
# target: integrated LUFS at slider 1.0. Loud places are allowed to be only 6-7 dB louder than silent ones.
def P(target, room, b, s=(), e=(), real='', generic=''): return dict(target=target, room=room, bed=b, sources=list(s), shots=list(e), real=real, generic=generic)

PLACES = {
 'shanghai-bund': P(-25, 'open', bed('bund', 222, 0, .5),
   [src('traffic-far', 35, 5, 60, 0, 60), src('lake-lap', 205, -25, 14, -9, 40)],
   [shot('ship-horn', [130, 290], 0, 700, [100, 240], 10), shot('bund-clock', 332, 18, 180, [240, 540], 6)],
   'Crowd, far traffic and the Customs House clock were recorded on the Bund itself.', 'River lapping (a Belgian lake) and the ship horn (Valparaiso harbour).'),
 'hulun-lake': P(-27, 'open', bed('wind-grass', 220, -1), [src('lake-lap', 75, -30, 30, 1, 50), src('lake-lap', 320, -30, 40, 0, 40)],
   (), '', 'Dune-grass wind (Wales) and small lake waves (Belgium).'),
 'arashiyama': P(-28, 'valley', bed('wind-pines', 240, -5, 2), [src('stream', 163, -4, 40, 3, 30), src('lake-lap', 260, -15, 14, -4, 20)],
   [shot('bell-otagi', 253, 6, 450, [80, 200], 9)], 'The bell is from Otagi temple, about 2 km away; its bearing here is approximate.', 'Stream (Austria), lapping water (Belgium), wind.'),
 'medeu-almaty': P(-29, 'valley', bed('wind-ridge', 82), [src('traffic-far', 150, -45, 120, -2, 20), src('stream', 355, -45, 160, 1)],
   (), '', 'Mountain wind (Norway), valley road and river stand-ins.'),
 'skazka-canyon': P(-29, 'open', bed('wind-desert', 10, 0, 1), [src('surf-beach', 10, -8, 900, 6, 50)],
   (), '', 'Desert wind (Morocco); a trace of shore towards Issyk-Kul (an Italian beach).'),
 'jeti-oguz': P(-28, 'valley', bed('wind-pines', 165, 0, 2), [src('stream', 165, -12, 180, 5, 20)], (), '', 'Conifer wind (Chile) and a valley stream (Austria).'),
 'zumsteinspitze': P(-27, 'open', bed('wind-ridge', 300, 0, 2.5), (), [shot('icefall', [265, 320], [-20, -8], 260, [70, 180], 8)], '', 'Summit wind (Norway), falling ice (Iceland).'),
 'otemma-glacier': P(-28, 'valley', bed('wind-ridge', 200, -4, 2), [src('stream', 200, -28, 220, 6, 40), src('waterfall', 330, -5, 500, 5)],
   [shot('icefall', [320, 340], 5, 300, [90, 220], 12)], '', 'Wind (Norway), meltwater (Austria), falling ice (Iceland).'),
 'fiamma-bregaglia': P(-29, 'valley', bed('wind-ridge', 250, 0, 2.5), [src('waterfall', 250, -25, 700, 6, 20)], (), '', 'Ridge wind (Norway); distant falling water from the reservoir side is an assumption.'),
 'obersee-glarus': P(-31, 'valley', bed('wind-pines', 45, 0, 2), (), [shot('lake-ice', [140, 290], [-10, -3], 90, [35, 110], 12, vary=.06)], '', 'Conifer wind (Chile), forming lake ice (Korea).'),
 'venice-molo': P(-26, 'open', bed('lagoon', 250, 0, .5), [src('mooring', 262, -18, 6, -4, 30), src('lake-lap', 215, -25, 12, -6, 40)],
   (), 'Gondolas bobbing on the waves, recorded at San Marco.', 'Extra rope and hull creaks (Alicante), close lapping (Belgium).'),
 'paris-bir-hakeim': P(-27, 'open', bed('seine', 105, 0, .5), [src('traffic-far', 250, 8, 40, -3, 50), src('lake-lap', 105, -35, 12, -6, 40)],
   (), 'Waves of the Seine recorded at Quai Voltaire, 3 km upstream.', 'Traffic (Shanghai), close lapping (Belgium).'),
 'loch-lomond': P(-28, 'valley', bed('wind-pines', 190, -4, 2), [src('lake-lap', 120, -25, 5, 0, 20), src('lake-lap', 215, -12, 30, 0, 50), src('leaves', 25, 20, 15, -4, 40)],
   [shot('robin', [0, 50], [8, 25], 16, [18, 55], -6, vary=.02)], 'European robin recorded at Callander, about 25 km away.', 'Lapping (Belgium), wind and leaves.'),
 'abisko-rihtonjira': P(-25, 'open', bed('wind-pines', 160, -8, 2), [src('waterfall', 250, -4, 9, 1, 50), src('stream', 80, -22, 6, 0, 30)], (), '', 'Waterfall (Iceland) and stream (Austria).'),
 'paros': P(-26, 'open', bed('cove', 280, -3, 1), [src('pebbles', 95, -12, 14, 0, 30), src('surf-beach', 245, -10, 22, 1, 40), src('leaves', 150, 8, 15, -8)],
   (), 'The bed is the sea at Stavros on Tinos, about 60 km away.', 'Pebble waves (Crete), beach (Tuscany), leaves (Cyprus).'),
 'poetto-cagliari': P(-28, 'open', bed('ocean-far', 110, -2, 1), [src('surf-beach', 190, -40, 60, 2, 30), src('surf-beach', 30, -40, 70, 1, 30), src('traffic-far', 270, -30, 200, -2, 40)],
   (), '', 'Sea from above (Chile), beach (Tuscany), traffic (Shanghai).'),
 'laon-cathedral': P(-30, 'cathedral', bed('cathedral', 0, 0, .3), (), (), '', 'The room tone is Reims cathedral, a sister building about 45 km away. Distant visitors can be heard.'),
 'table-mountain': P(-28, 'open', bed('wind-ridge', 290, 0, 2.5), (), [shot('neddicky', [70, 190], [-12, 0], 26, [22, 70], -11, vary=.02)], 'Neddicky (a fynbos warbler) recorded at Hout Bay, below the mountain.', 'Wind (Norway).'),
 'goegap-night': P(-32, 'open', bed('wind-desert', 165, -4, 1), (), [shot('barking-gecko', [0, 360], [-6, 0], 40, [14, 45], 0, vary=.05), shot('barking-gecko', [0, 360], [-4, 0], 120, [20, 60], 3, vary=.05)],
   'Barking geckos (Ptenopus garrulus), recorded at Sesriem in Namibia, several hundred km north; the species lives here too.', 'Desert wind (Morocco).'),
 'cape-of-good-hope': P(-24, 'open', bed('ocean-far', 70, 0, 1), [src('surf-rocks', 90, -28, 45, 3, 60), src('surf-rocks', 325, -15, 140, 2, 40)], (), '', 'Pacific swell heard from a cliff, and waves on rocks, both near Valdivia, Chile.'),
 'barranca-huentitan': P(-28, 'valley', bed('wind-pines', 95, -1, 2), [src('stream', 90, -22, 420, 5, 40), src('traffic-far', 220, 0, 200, -2, 50)],
   [shot('thunder', [10, 60], 8, 900, [60, 160], 17), shot('thunder', [280, 320], 8, 1400, [90, 240], 17)], 'Thunder recorded in Aguascalientes, about 180 km away.', 'Wind, river and city stand-ins.'),
 'volcan-yates': P(-28, 'valley', bed('wind-ridge', 90, 0, 2.5), (), [shot('icefall', [0, 20], -30, 300, [60, 160], 11), shot('icefall', [200, 220], -30, 350, [90, 220], 11)], '', 'Summit wind (Norway), falling ice (Iceland).'),
 'heron-island': P(-28, 'water', bed('reef', 205, 0, .5, rear=-2), (), (), '', 'Snapping shrimp (South Africa) and underwater swell (Madeira): the same kinds of sound as this reef, from other seas.'),
 'lady-elliot-island': P(-27, 'water', bed('reef', 285, -1, .5, rear=-2), [src('lake-lap', 230, 3, 3, -5, 70)], (), '', 'Snapping shrimp (South Africa), swell (Madeira), ripples at the surface (Belgium).'),
 # The Moon has no air. `silent` is a design, not a gap: nothing is fetched and nothing sounds.
 'taurus-littrow': dict(silent=True, generic='No air, no sound. The silence is deliberate.'),
 'south-pole': P(-32, 'open', bed('wind-snow', 20, 0, 2), (), (), '', 'Wind driving snow in the polar night, recorded at Abisko, 68 degrees north. Its bearing (from the open plain, away from the station) is an assumption.'),
 'machapuchare': P(-29, 'open', bed('wind-grass', 225, 0, 2.5), (), (), '', 'Wind in dune grass (Wales), coming up from the valley side. The mule bell of the story is not heard: there is no honest recording of one.'),
 'lofoten-hamnoy': P(-30, 'valley', bed('ocean-far', 0, -9, 1, lowpass=2200), [src('lake-lap', 238, -25, 60, 2, 30), src('lake-lap', 350, -15, 100, 2, 50)],
   [shot('gull', [285, 390], [-6, 12], 130, [28, 90], 2, vary=.03), shot('gull', [215, 265], [-14, 4], 260, [60, 170], 3, vary=.04)],
   'Lesser black-backed gull recorded in Bergen; the species breeds along this whole coast.', 'Open sea beyond the road (Chile), water on the skerry and the near shore (Belgium).'),
 'grenzgletscher': P(-29, 'valley', bed('wind-ridge', 165, 0, 2.5), (), [shot('icefall', [140, 240], [-45, -20], 220, [55, 150], 11), shot('icefall', [175, 205], 3, 1200, [120, 300], 18)],
   '', 'Mountain wind (Norway) coming down the glacier, falling ice (Iceland) in the crevasse field and the seracs above it.'),
 'rhone-fog': P(-31, 'valley', bed('wind-ridge', 104, -4, 1.5, lowpass=2500), [src('traffic-far', 243, -30, 500, 5, 40), src('traffic-far', 345, -45, 420, 2, 30)],
   [shot('train-valley', 225, -25, 900, [70, 200], 11, lowpass=700)], '', 'High air (Norway), the motorway and the town under the fog (Shanghai), and a train heard from a hillside above the Elbe (Czech Republic).'),
 'santorini-imerovigli': P(-28, 'open', bed('wind-grass', 330, 0, 2.5), [src('surf-rocks', 20, -43, 260, 6, 40), src('surf-rocks', 325, -40, 240, 6, 40)],
   (), '', 'Grass wind (Wales) rising from the caldera, waves on the rocks far below (Chile).'),
 'misty-pines': P(-32, 'open', bed('wind-pines', 185, -2, 1.5, lowpass=3500), [src('drip', 165, 5, 6, 4, 0), src('drip', 272, 5, 9, 2, 20)],
   (), '', 'Conifer wind (Chile); drops falling from wet trees in a forest (Lithuania), placed under the two nearest crowns.'),
 'drakensberg-forest': P(-28, 'open', bed('wind-pines', 200, -7, 1.5), [src('stream', 40, -35, 4, 0, 25), src('stream', 222, -5, 12, 0, 0), src('lake-lap', 160, -42, 4, -8, 20)],
   (), '', 'Alpine stream (Austria) where the water runs in the picture, slow water between the stones (Belgium), wind in the crowns (Chile).'),
 'maunakea': P(-30, 'open', bed('wind-ridge', 350, 0, 2.5), (), (), '', 'Summit wind (Norway). The sun sets at yaw 178, so the trade wind comes from behind the hero view.'),
}
FALLBACK = {   # for a place that has no design yet, chosen by its `ambience`
 'wind': P(-28, 'open', bed('wind-pines', 0, 0, 2)), 'city': P(-28, 'open', bed('wind-pines', 0, -4, 2), [src('traffic-far', 0, -10, 60, 0, 60)]),
 'water': P(-28, 'open', bed('wind-pines', 0, -5, 2), [src('stream', 0, -10, 20, 0, 30)]), 'ocean': P(-26, 'open', bed('ocean-far', 0, 0, 1)),
 'snow': P(-29, 'open', bed('wind-ridge', 0, 0, 2)), 'night': P(-31, 'open', bed('wind-desert', 0, 0, 1)), 'desert': P(-30, 'open', bed('wind-desert', 0, 0, 1)), 'forest': P(-29, 'open', bed('wind-pines', 0, 0, 2)),
}

# ── provenance ──
src_txt = open(f'{here}/master.py').read(); SPEC = eval(re.search(r"SPEC = (\{.*?\n\})", src_txt, re.S).group(1), dict(BED='bed', POINT='point', SHOT='shot'))
def lic(url_or_name):
    t = str(url_or_name)
    if 'publicdomain/zero' in t or t.upper().startswith('CC0'): return 'CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/'
    if 'publicdomain' in t.lower().replace(' ', '') or 'public domain' in t.lower(): return 'Public domain (PDM 1.0)', 'https://creativecommons.org/publicdomain/mark/1.0/'
    m = re.search(r'licenses/(by(?:-sa)?)/([\d.]+)', t) or re.search(r'(by(?:-sa)?)[ -]([\d.]+)', t.lower())
    if not m and re.fullmatch(r'cc[- ]by(-sa)?', t.lower().strip()): m = re.match(r'cc[- ](by(?:-sa)?)()', t.lower().strip())
    assert m, t
    v = m.group(2) or '4.0'; return f'CC {m.group(1).upper()} {v}', f'https://creativecommons.org/licenses/{m.group(1)}/{v}/'
def origin(k):
    m = json.load(open(f'{raw}/{k}/meta.json'))
    if 'meta' in m:
        d = m['meta']; one = lambda v: v[0] if isinstance(v, list) else v
        a = str(one(d.get('creator'))).replace(',', ', '); a = a.split('@')[0] if '@' in a else a
        o = dict(title=re.sub(r'\s+', ' ', str(one(d['title']))), author=a, source=f"https://archive.org/details/aporee_{k}"); l = one(d['licenseurl'])
    else: o = dict(title=str(m['title']).strip() or k, author=str(m['author']).strip(), source=m['source']); l = m['license']
    o['license'], o['licenseUrl'] = lic(l); assert not re.search(r'nc|nd', o['license'].lower().replace('domain', '')), o
    return o
sources = {}
for n, e in lib.items():
    e['v'] = hashlib.sha256(open(f"{root}/{e['src']}", 'rb').read()).hexdigest()[:10]
    if 'head' in e: e['head']['v'] = hashlib.sha256(open(f"{root}/{e['head']['src']}", 'rb').read()).hexdigest()[:10]
    ks = [SPEC[n][k] for k in ('src', 'src2') if k in SPEC[n]]
    for k in ks: sources.setdefault(k, origin(k))
    e['from'] = ks

def finish(k, d):
    if d.get('silent'): return dict(silent=True, note=dict(generic=d['generic']))
    d = dict(d); used = [d['bed']['file']] + [s['file'] for s in d['sources']] + [s['file'] for s in d['shots']]
    for u in used: assert u in lib, u
    d['note'] = {a: d.pop(a) for a in ('real', 'generic') if d[a]} if k in PLACES else {}
    for a in ('real', 'generic'): d.pop(a, None)
    d['level'] = round(levels.get(k, 0), 1); return {a: v for a, v in d.items() if v not in ([], ())}
places = json.load(open(f'{root}/data/places.json')); ids = {p['id'] for p in places}
print('no design:', ids - set(PLACES), ' design without place:', set(PLACES) - ids)
used = {s['file'] for d in [*PLACES.values(), *FALLBACK.values()] if not d.get('silent') for s in [d['bed'], *d['sources'], *d['shots']]}
print('unused files:', set(lib) - used)
out = dict(units=dict(yaw='degrees from the left edge of the panorama, as place.pano.yaw', gain='dB', distance='metres', every='seconds between events', level='dB, whole place', target='LUFS'),
  library=lib, sources=sources, places={k: finish(k, d) for k, d in PLACES.items()}, fallback={k: finish('~' + k, d) for k, d in FALLBACK.items()})
for k in FALLBACK: out['fallback'][k]['level'] = round(levels.get('~' + k, 0), 1)
json.dump(out, open(f'{root}/data/sound.json', 'w'), indent=1, ensure_ascii=False)
json.dump({k: {a: v for a, v in e.items() if a not in ('from',)} for k, e in lib.items()}, open(f'{here}/library.json', 'w'), indent=1)
rows = ['## Sound', '', 'Field recordings, shortened, filtered, levelled and made to loop for this site. The adapted versions of CC BY-SA recordings (the files named in their rows) are offered under the same licence.',
 'Which recording plays where, and what is from the place itself, is in `data/sound.json`.', '', '| File in `assets/audio/` | Recording | Author | License | Source |', '|---|---|---|---|---|']
for k, s in sources.items():
    files = ', '.join(f'`{n}`' for n, e in lib.items() if k in e['from']); esc = lambda t: t.replace('|', '\\|')
    rows.append(f"| {files} | {esc(s['title'])} | {esc(s['author'])} | [{s['license']}]({s['licenseUrl']}) | {s['source']} |")
c = open(f'{root}/CREDITS.md').read(); block = '\n'.join(rows) + '\n'; c, n = re.subn(r'## Sound\n.*?(?=\n## |\Z)', lambda _: block, c, flags=re.S); assert n == 1
open(f'{root}/CREDITS.md', 'w').write(c); print('\n'.join(rows[4:]))
