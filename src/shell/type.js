// Setting place names. CJK text breaks between any two characters, which leaves orphans and splits words;
// here every line break is chosen: at "·" or a space first, then between words, never leaving one character alone.
const FAMILY = '"Trip Latin", "Trip Song", "Songti SC", serif';
const pen = document.createElement('canvas').getContext('2d');
const words = globalThis.Intl?.Segmenter ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;
const CJK = /[\u2e80-\u9fff\uff00-\uffef]/;

function measure(text, spacing) {
  pen.font = `300 100px ${FAMILY}`;
  return pen.measureText(text).width / 100 + [...text].length * spacing;   // in em
}

/** Tokens with the cost of breaking after each: 0 at a natural pause, more inside a phrase. */
function tokenise(name) {
  const out = [], inside = /[·・\s]/.test(name) ? 0.55 : 0.22;     // with a natural pause on offer, splitting a phrase is a last resort
  for (const part of name.split(/([·・\s]+)/)) {
    if (!part) continue;
    if (/^[·・\s]+$/.test(part)) { if (out.length) { out.at(-1).cost = 0; out.at(-1).sep = part.trim() ? '·' : ' '; } continue; }
    const pieces = words && CJK.test(part) ? [...words.segment(part)].map((s) => s.segment) : CJK.test(part) ? part.match(/[\x20-\u024f]+|.{1,2}/gu) : [part];
    for (const p of pieces) out.push({ text: p, sep: '', cost: inside });
  }
  return out;
}

const join = (tokens) => tokens.map((t, i) => t.text + (i < tokens.length - 1 ? t.sep : '')).join('');

/** Choose lines and size: as large as possible, as few lines as possible, balanced, no orphans. */
export function setLines(name, { max, min, width, maxLines = 2, spacing = 0.04 }) {
  const tokens = tokenise(name);
  let best = null;
  const consider = (lines, cost) => {
    const w = lines.map((l) => measure(l, spacing));
    const size = Math.min(max, width / Math.max(...w));
    const orphan = lines.some((l) => [...l].length < 2) ? 3 : 0;
    const ragged = lines.length > 1 ? 0.25 * (1 - Math.min(...w) / Math.max(...w)) : 0;
    const score = Math.log(size / max) * 1.15 - cost - orphan - ragged - (lines.length - 1) * 0.3 - (size < min ? 1 : 0);
    if (!best || score > best.score) best = { score, lines, size };
  };
  const walk = (from, lines, cost) => {
    consider([...lines, join(tokens.slice(from))], cost);
    if (lines.length + 1 >= maxLines) return;
    for (let i = from + 1; i < tokens.length; i++) walk(i, [...lines, join(tokens.slice(from, i))], cost + tokens[i - 1].cost);
  };
  walk(0, [], 0);
  return { lines: best.lines, size: Math.floor(best.size * 10) / 10 };
}

/** Fill an element with a name, one unbreakable span per line. Re-set on resize and when the fonts arrive. */
const placed = new Map();
export function setName(el, name, options) {
  placed.set(el, { name, options });
  const { lines, size } = setLines(name, options());
  el.style.fontSize = `${size}px`;
  el.replaceChildren(...lines.map((l) => Object.assign(document.createElement('span'), { className: 'ln', textContent: l })));
  el.setAttribute('aria-label', name);
}
export function resetNames() { for (const [el, { name, options }] of placed) setName(el, name, options); }

/** The first screen waits this long for its type, then goes ahead with the system serif. */
export function fontsReady(sample, ms = 1600) {
  if (!document.fonts?.load) return Promise.resolve();
  const loads = [`300 40px "Trip Song"`, `500 16px "Trip Song"`, `400 16px "Trip Latin"`].map((f) => document.fonts.load(f, sample).catch(() => {}));
  const all = Promise.all(loads).then(resetNames);
  return Promise.race([all, new Promise((r) => setTimeout(r, ms))]);
}
