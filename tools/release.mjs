#!/usr/bin/env node
// Stamp a release. Run before every deploy, after all other changes:   node tools/release.mjs
//   index.html   stylesheet/preload URLs and an import map carrying content hashes, plus the release id
//   credits.html  the readable form of CREDITS.md
//   sw.js        the release id and the list of files with their hashes
// `--check` changes nothing and exits 1 if the stamps are out of date (for a pre-commit hook or CI).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(join(ROOT, p));
const hash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 10);
const walk = (dir) => (existsSync(join(ROOT, dir)) ? readdirSync(join(ROOT, dir), { withFileTypes: true, recursive: true }) : [])
  .filter((e) => e.isFile() && !e.name.startsWith('.') && !/\.(txt|md)$/.test(e.name))
  .map((e) => relative(ROOT, join(e.parentPath ?? e.path, e.name)).replaceAll('\\', '/')).sort();

const modules = walk('src').filter((p) => p.endsWith('.js'));
const threeUsed = new Set();
(function follow(files) {                                      // only the parts of three that are really imported
  for (const f of files) for (const m of read(f).toString().matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
    const p = relative(ROOT, join(ROOT, f, '..', m[1])).replaceAll('\\', '/');
    if (p.startsWith('vendor/') && existsSync(join(ROOT, p)) && !threeUsed.has(p)) { threeUsed.add(p); follow([p]); }
  }
})(modules);

const styles = ['assets/fonts/fonts.css', 'src/shell.css'];
const shellFiles = [...styles, ...walk('assets/fonts').filter((p) => p.endsWith('.woff2')), ...modules, ...threeUsed,
  ...walk('data').filter((p) => /^data\/[^/]+\.json$/.test(p)), 'assets/icon/mark.svg', 'manifest.webmanifest'];
const assetFiles = ['assets/earth', 'assets/pano', 'assets/scene', 'assets/thumb', 'assets/audio', 'data/scenes'].flatMap(walk);

const table = (files) => Object.fromEntries(files.map((p) => [p, hash(read(p))]));
const SHELL = table(shellFiles), ASSETS = table(assetFiles);
const release = hash(JSON.stringify([SHELL, ASSETS, read('index.html').toString().replace(/<!-- release:begin[\s\S]*release:end -->/, '').replace(/main\.js\?v=\w+/, 'main.js')]));

const at = (p) => `${p}?v=${SHELL[p]}`;
// JSON is in the map too: shell/util.js resolves data URLs through import.meta.resolve().
const mapped = [...modules, ...threeUsed, ...shellFiles.filter((p) => p.endsWith('.json'))].filter((p) => p !== 'src/main.js');
const eager = ['src/globe.js', ...modules.filter((p) => p.startsWith('src/shell/') || p.startsWith('src/globe/')), ...[...threeUsed].filter((p) => p.endsWith('three.module.min.js'))];
const head = `<!-- release:begin (written by tools/release.mjs; edit nothing between these markers) -->
<meta name="release" content="${release}">
<script type="importmap">${JSON.stringify({ imports: Object.fromEntries(mapped.map((p) => [`./${p}`, `./${at(p)}`])) })}</script>
${styles.map((p) => `<link rel="stylesheet" href="${at(p)}">`).join('\n')}
${['latin', 'display', 'text'].map((n) => `assets/fonts/trip-${n}.woff2`).filter((p) => SHELL[p]).map((p) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${at(p)}">`).join('\n')}
${eager.filter((p) => SHELL[p]).map((p) => `<link rel="modulepreload" href="${at(p)}">`).join('\n')}
<!-- release:end -->`;
const worker = `/* release:begin */\nconst RELEASE = '${release}';\nconst SHELL = ${JSON.stringify(SHELL)};\nconst ASSETS = ${JSON.stringify(ASSETS)};\n/* release:end */`;

// ── credits.html, from CREDITS.md ──
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const URL_RE = String.raw`https?:\/\/(?:[^\s|()]|\([^\s|()]*\))+`;
const inline = (t) => t.split(new RegExp('(`[^`]+`|\\[[^\\]]+\\]\\((?:[^\\s()]|\\([^\\s()]*\\))+\\)|' + URL_RE + ')')).map((part, i) => {
  if (!(i % 2)) return esc(part);
  if (part[0] === '`') return `<code>${esc(part.slice(1, -1))}</code>`;
  const m = /^\[([^\]]+)\]\((.+)\)$/.exec(part);
  const href = m ? m[2] : part.replace(/[.,;]+$/, ''), rest = m ? '' : part.slice(href.length);
  let text = m ? m[1] : href;
  if (!m) try { const u = new URL(href); text = u.hostname.replace(/^www\./, '') + (u.pathname.length > 1 ? ' ↗' : ''); } catch { /* shown as written */ }
  return `<a href="${esc(href)}" rel="noopener">${esc(text)}</a>${rest}`;
}).join('');
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
function markdown(md) {
  const out = [], lines = md.split('\n');
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const h = /^(#+)\s+(.*)/.exec(line);
    if (h) { out.push(`<h${Math.max(2, h[1].length)}>${inline(h[2])}</h${Math.max(2, h[1].length)}>`); i++; }
    else if (line.startsWith('|')) {
      const rows = []; while (lines[i]?.startsWith('|')) rows.push(cells(lines[i++]));
      const [head, , ...body] = rows;
      out.push(`<ul>${body.map((r) => `<li>${r.map((c, k) => (c ? `<p${k ? ` data-k="${esc(head[k] ?? '')}"` : ' class="what"'}>${(!k && placeNames.get(c.replace(/`/g, ''))) || inline(c)}</p>` : '')).join('')}</li>`).join('')}</ul>`);
    } else if (/^[-*]\s/.test(line)) { const items = []; while (/^[-*]\s/.test(lines[i] ?? '')) items.push(lines[i++].slice(2)); out.push(`<ul class="plain">${items.map((t) => `<li>${inline(t)}</li>`).join('')}</ul>`); }
    else if (line.trim()) { const para = []; while (lines[i]?.trim() && !/^(#|\||[-*]\s)/.test(lines[i])) para.push(lines[i++]); out.push(`<p>${inline(para.join(' '))}</p>`); }
    else i++;
  }
  return out.join('\n');
}
// Visitors read about the pictures first and the viewer's test material last; a place goes by its name, not its id.
const ordered = (md) => { const parts = md.split(/^(?=## )/m), last = parts.filter((x) => x.startsWith('## Panorama viewer')); return [...parts.filter((x) => !last.includes(x)), ...last].join('\n'); };
const placeNames = new Map(JSON.parse(read('data/places.json')).map((p) => [p.id, p.name]));
const credits = read('tools/credits.template.html').toString()
  .replace('{{fonts}}', () => at('assets/fonts/fonts.css')).replace('{{body}}', () => markdown(ordered(read('CREDITS.md').toString())));

const outputs = {
  'credits.html': credits,
  'index.html': read('index.html').toString()
    .replace(/<!-- release:begin[\s\S]*release:end -->/, () => head)
    .replace(/src="src\/main\.js(\?v=\w+)?"/, () => `src="${at('src/main.js')}"`),
  'sw.js': read('sw.js').toString().replace(/\/\* release:begin \*\/[\s\S]*\/\* release:end \*\//, () => worker),
};
const stale = Object.entries(outputs).filter(([p, text]) => !existsSync(join(ROOT, p)) || read(p).toString() !== text);
if (process.argv.includes('--check')) {
  console.log(stale.length ? `out of date: ${stale.map(([p]) => p).join(', ')} (run node tools/release.mjs)` : `release ${release} is up to date`);
  process.exit(stale.length ? 1 : 0);
}
for (const [p, text] of stale) writeFileSync(join(ROOT, p), text);
console.log(`release ${release}: ${shellFiles.length} shell files, ${assetFiles.length} assets, sw.js ${(outputs['sw.js'].length / 1024).toFixed(1)} KB${stale.length ? '' : ' (unchanged)'}`);
