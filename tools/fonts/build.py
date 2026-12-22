#!/usr/bin/env python3
"""Subset the site's fonts to exactly the glyphs it uses. Rerun whenever data/places.json or any UI string changes.

    python3 -m venv .venv && .venv/bin/pip install fonttools brotli
    .venv/bin/python tools/fonts/build.py            # sources are downloaded once into tools/fonts/.cache
    .venv/bin/python tools/fonts/build.py --check    # exit 1 if a glyph the site needs is missing from the build

Output (assets/fonts/): four woff2 files, fonts.css (inlined unicode-ranges) and the OFL licences.
    trip-display  Noto Serif SC 300   place names and UI titles, set large
    trip-text     Noto Serif SC 500   UI, countries, taglines: needed on the first screen
    trip-story    Noto Serif SC 500   everything else in the stories; fetched only when a story is shown
    trip-latin    Ysabeau Office 300-600
"""
import hashlib, json, os, re, sys, urllib.request
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parents[2]
CACHE = Path(os.environ.get("TRIP_FONT_CACHE", Path(__file__).parent / ".cache"))
OUT = ROOT / "assets/fonts"
RAW = "https://raw.githubusercontent.com/google/fonts/main/ofl/"
SOURCES = {
    "NotoSerifSC.ttf": RAW + "notoserifsc/NotoSerifSC%5Bwght%5D.ttf",
    "YsabeauOffice.ttf": RAW + "ysabeauoffice/YsabeauOffice%5Bwght%5D.ttf",
    "OFL-NotoSerifSC.txt": RAW + "notoserifsc/OFL.txt",
    "OFL-Ysabeau.txt": RAW + "ysabeau/OFL.txt",
}
# Dashes, quotes and ellipsis belong to the Chinese face; the modifier okina belongs to the Latin one.
CJK_PUNCT = set("—‘’“”…、。，！？：；（）《》「」〈〉　")
LATIN = set(map(chr, range(0x20, 0x7F))) | set("©®°·×′″–ʻʼ−←→") | {chr(c) for c in range(0xC0, 0x180)}

is_cjk = lambda c: c in CJK_PUNCT or "\u2e80" <= c <= "\u9fff" or "\uf900" <= c <= "\ufaff" or "\uff00" <= c <= "\uffef"
cjk = lambda s: {c for c in s if is_cjk(c)}


def glyph_sets():
    places = json.loads((ROOT / "data/places.json").read_text())
    places = places if isinstance(places, list) else places["places"]
    ui = "".join(p.read_text() for p in [ROOT / "index.html", ROOT / "tools/credits.template.html", ROOT / "src/main.js", *sorted((ROOT / "src/shell").glob("*.js"))])
    ui = re.sub(r"(?m)^\s*//.*$|/\*.*?\*/", "", ui, flags=re.S | re.M)
    titles = "".join(re.findall(r"data-display[^>]*>([^<]+)", ui)) + "目的地漫游落地明信片安静一会儿走过心愿收藏回到轨道零一二三四五六七八九十百年月日"
    names = cjk("".join(p["name"] for p in places) + titles)
    text = cjk(ui + titles + "".join(
        p["name"] + p["country"] + p["region"] + p["tagline"] + p.get("bestSeason", "") + "".join(p.get("themes", [])) for p in places)) | CJK_PUNCT
    story = cjk("".join(p["story"] + p["pano"].get("credit", "") for p in places)) - text
    return names, text, story


def fetch():
    CACHE.mkdir(parents=True, exist_ok=True)
    (CACHE / ".gitignore").write_text("*\n")
    for name, url in SOURCES.items():
        if not (CACHE / name).exists():
            print("fetching", name)
            urllib.request.urlretrieve(url, CACHE / (name + ".part"))
            (CACHE / (name + ".part")).rename(CACHE / name)


def instance(file, wght):
    """A fresh font limited to one weight (or a range), round-tripped so the subsetter sees plain tables."""
    path = CACHE / f"{file}.{wght}.ttf".replace(" ", "")
    if not path.exists():
        instancer.instantiateVariableFont(TTFont(CACHE / file), {"wght": wght}).save(path)
    return TTFont(path)


def write(font, chars, name, features):
    o = subset.Options()
    o.flavor, o.layout_features, o.hinting, o.name_IDs = "woff2", features, False, [0, 1, 2, 13, 14]
    o.notdef_outline = True
    s = subset.Subsetter(o)
    s.populate(unicodes=[ord(c) for c in chars])
    s.subset(font)
    subset.save_font(font, str(OUT / f"{name}.woff2"), o)
    got = {chr(c) for c in font.getBestCmap()}
    print(f"{name:14s}{len(got):5d} glyphs {(OUT / f'{name}.woff2').stat().st_size / 1024:7.1f} KB")
    missing = {c for c in chars - got if is_cjk(c)}
    if missing:
        print("  not in the source font:", "".join(sorted(missing)))
    return got


def digest(name):
    return hashlib.sha256((OUT / f"{name}.woff2").read_bytes()).hexdigest()[:10]   # same stamp as tools/release.mjs


def ranges(chars):
    cps, out = sorted(map(ord, chars)), []
    for c in cps:
        if out and out[-1][1] == c - 1: out[-1][1] = c
        else: out.append([c, c])
    return ",".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in out)


def main():
    names, text, story = glyph_sets()
    if "--check" in sys.argv:
        have = lambda n: {chr(c) for c in TTFont(OUT / f"{n}.woff2").getBestCmap()}
        gaps = {"display": names - have("trip-display"), "text": (text | story) - have("trip-text") - have("trip-story")}
        gaps = {k: "".join(sorted(v)) for k, v in gaps.items() if v}
        print("missing glyphs:" if gaps else "fonts cover every glyph", gaps or "")
        sys.exit(bool(gaps))
    fetch()
    OUT.mkdir(parents=True, exist_ok=True)
    serif = lambda w: instance("NotoSerifSC.ttf", w)
    css = ["/* Generated by tools/fonts/build.py. Noto Serif SC and Ysabeau Office, SIL OFL 1.1. */"]
    face = lambda fam, file, weight, got: css.append(
        f'@font-face{{font-family:"{fam}";src:url("{file}.woff2?v={digest(file)}") format("woff2");font-weight:{weight};font-display:swap;unicode-range:{ranges(got)}}}')
    face("Trip Song", "trip-display", 300, write(serif(300), names, "trip-display", ["halt", "palt"]))
    face("Trip Song", "trip-text", 500, write(serif(500), text, "trip-text", ["halt", "palt"]))
    if story:
        face("Trip Song", "trip-story", 500, write(serif(500), story, "trip-story", ["halt", "palt"]))
    latin = instance("YsabeauOffice.ttf", (300, 600))
    face("Trip Latin", "trip-latin", "300 600", write(latin, LATIN, "trip-latin", ["kern", "liga", "tnum", "lnum", "mark", "ccmp", "case"]))
    (OUT / "fonts.css").write_text("\n".join(css) + "\n")
    for f in ("OFL-NotoSerifSC.txt", "OFL-Ysabeau.txt"):
        (OUT / f).write_text((CACHE / f).read_text())


main()
