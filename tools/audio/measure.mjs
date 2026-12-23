// Render the real engine offline in Chrome and write 32-bit float stereo files for analysis.
//   node measure.mjs <playwright index.mjs> <chrome binary> <out dir> [levels|turn|zipper ...]
import http from 'node:http';
import { createReadStream, existsSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const [pw, exe, out, ...jobs] = process.argv.slice(2);
const ROOT = fileURLToPath(new URL('../..', import.meta.url)), { chromium } = await import(pw);
mkdirSync(out, { recursive: true });
const TYPE = { '.js': 'text/javascript', '.json': 'application/json', '.m4a': 'audio/mp4', '.html': 'text/html' };
const server = http.createServer((q, r) => {
  const path = normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname));
  if (q.method === 'POST') { const b = []; q.on('data', (d) => b.push(d)).on('end', () => { writeFileSync(join(out, path.slice(1).replace(/[^\w.~-]/g, '_')), Buffer.concat(b)); r.end('ok'); }); return; }
  if (path === '/blank') { r.setHeader('content-type', 'text/html'); return r.end('<!doctype html>'); }
  const f = join(ROOT, path); if (!existsSync(f) || !statSync(f).isFile()) { r.statusCode = 404; return r.end(); }
  r.setHeader('content-type', TYPE[extname(f)] ?? 'application/octet-stream'); createReadStream(f).pipe(r);
}).listen(8804);
const browser = await chromium.launch({ executablePath: exe, headless: false, args: ['--headless=new'] });
const page = await browser.newPage(); page.on('console', (m) => console.log(m.text())); page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
await page.goto('http://localhost:8804/blank'); page.setDefaultTimeout(0);
await page.evaluate(async (jobs) => {
  const { createScene } = await import('/src/audio/scene.js'), { createLibrary } = await import('/src/audio/library.js');
  const library = createLibrary({ budget: 150e6 }); const book = await library.open(); const R = 48000;
  const places = await (await fetch('/data/places.json')).json(), hero = Object.fromEntries(places.map((p) => [p.id, p.pano.yaw]));
  const save = async (name, b) => { const x = new Float32Array(b.length * 2), l = b.getChannelData(0), r = b.getChannelData(1); for (let i = 0; i < b.length; i++) { x[2 * i] = l[i]; x[2 * i + 1] = r[i]; } await fetch(`/${name}.f32`, { method: 'POST', body: x.buffer }); };
  async function render(design, seconds, { yaw = 0, solo, script, model = 'HRTF', reverb = true } = {}) {
    if (design.silent) return new AudioBuffer({ numberOfChannels: 2, length: seconds * R, sampleRate: R });
    const ctx = new OfflineAudioContext(2, seconds * R, R);
    const s = createScene(ctx, design, library, { model, reverb, frugal: false, listener: { yaw, pitch: 0 }, output: ctx.destination });
    const res = await s.start(); for (const r of res) if (r.status === 'rejected') console.log('LOAD FAIL', r.reason);
    s.open(0.01);
    if (solo) for (const [n, l] of Object.entries(s.layers)) l.node.gain.value = n === solo ? 1 : 0, l.node.gain.cancelScheduledValues(0), l.node.gain.setValueAtTime(n === solo ? 1 : 0, 0);
    if (script) script(ctx, s);
    await new Promise((r) => setTimeout(r, 150));     // HRTF tables load in the background
    const b = await ctx.startRendering(); s.dispose(); return b;
  }
  const turning = (from, to, seconds, step) => (ctx, s) => { for (let t = step; t < seconds; t += step) ctx.suspend(t).then(() => { s.turn({ yaw: from + ((to - from) * t) / seconds, pitch: 0 }); ctx.resume(); }); };
  const still = (d) => ({ ...d, shots: [], bed: d.bed && { ...d.bed, breath: 0 }, sources: (d.sources ?? []).map((s) => ({ ...s, breath: 0 })) });
  if (jobs.includes('levels')) for (const [id, d] of [...Object.entries(book.places), ...Object.entries(book.fallback).map(([k, v]) => ['~' + k, v])]) await save(`level.${id}`, await render(still(d), 66, { yaw: hero[id] ?? 0 }));
  if (jobs.includes('turn')) for (const [id, d] of Object.entries(book.places)) {
    if (d.silent) continue;
    const only = { ...d, shots: [], bed: { ...d.bed, breath: 0 }, sources: (d.sources ?? []).map((s) => ({ ...s, breath: 0 })) };
    for (let i = 0; i < (d.sources?.length ?? 0); i++) await save(`turn.${id}.${i}`, await render(only, 36, { solo: `source${i}`, script: turning(0, 360, 36, 0.1), reverb: false }));
    await save(`turn.${id}.bed`, await render(only, 36, { solo: 'bed', script: turning(0, 360, 36, 0.1), reverb: false }));
  }
  if (jobs.includes('zipper')) {
    const { createPoint, createBedRig } = await import('/src/audio/space.js');
    for (const kind of ['point', 'bed']) for (const [name, script] of [['still', null], ['drag', (t) => t * 90], ['flick', (t) => (t < 2 ? 0 : 150)]]) {
      const ctx = new OfflineAudioContext(2, 4 * R, R), osc = new OscillatorNode(ctx, { frequency: 440 }), g = new GainNode(ctx, { gain: 0.3 }), view = { yaw: 0, pitch: 0 }; osc.connect(g); osc.start(); let n;
      if (kind === 'point') { n = createPoint(ctx, { yaw: 40 }, 'HRTF', view); g.connect(n.input); n.output.connect(ctx.destination); }
      else { n = createBedRig(ctx, { yaw: 0 }, view); const m = new ChannelMergerNode(ctx, { numberOfInputs: 2 }); g.connect(m, 0, 0); g.connect(m, 0, 1); n.plug(m, 0); n.output.connect(ctx.destination); }
      if (script) for (let f = 1; f < 239; f++) ctx.suspend(f / 60).then(() => { n.turn({ yaw: script(f / 60), pitch: 0 }); ctx.resume(); });
      await new Promise((r) => setTimeout(r, 200)); await save(`zipper.${kind}.${name}`, await ctx.startRendering());
    }
  }
}, jobs.length ? jobs : ['levels', 'turn', 'zipper']);
await browser.close(); server.close();
