// Regression checks for src/globe.js, driven through dev/globe.html in a real browser.
//   PLAYWRIGHT=/path/to/node_modules/playwright CHROME=/path/to/chrome node tools/earth/check-globe.mjs [http://127.0.0.1:8801] [filter]
// Serve the repository root first, e.g. python3 -m http.server 8801 --bind 127.0.0.1
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const pw = await import(process.env.PLAYWRIGHT ? pathToFileURL(join(process.env.PLAYWRIGHT, 'index.mjs')).href : 'playwright');
const BASE = process.argv[2] ?? 'http://127.0.0.1:8801', ONLY = process.argv[3];
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;

async function check(name, opening, fn, { reduced = false, phone = false } = {}) {
  if (ONLY && !name.includes(ONLY)) return;
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 960, height: 600 }, hasTouch: phone, isMobile: phone, reducedMotion: reduced ? 'reduce' : 'no-preference' }), page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Headless pages are never really hidden: stand in for the tab switch the module listens to.
  await page.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(document, 'hidden', { get: () => hidden });
    window.setHidden = (v) => { hidden = v; document.dispatchEvent(new Event('visibilitychange')); };
  });
  try {
    await page.goto(`${BASE}/dev/globe.html?opening=${opening}`);
    await page.waitForFunction(() => window.__ready, null, { timeout: 30000 });
    const frames = () => page.evaluate(() => globe.debug.stats.frames);
    const t = {
      page,
      expect: (ok, what) => { if (!ok) throw new Error(what); },
      async drawing(when) {
        const a = await frames(); await wait(700); const n = await frames() - a;
        t.expect(n >= 8, `${when}: only ${n} frames in 0.7 s`);
      },
      async still(when) {
        await wait(80); const a = await frames(); await wait(300); const n = await frames() - a;
        t.expect(n === 0, `${when}: still drew ${n} frames`);
      },
      async idle() {
        await page.evaluate(() => globe.opened);
        await page.waitForFunction(() => !globe.debug.info().restless, null, { timeout: 15000 });
        await wait(300);
      },
      /** What is really on the screen: darkest, brightest and mean channel value, first pixel. */
      async pixels() {
        await page.addStyleTag({ content: '#ui,#label{display:none!important}' });
        const png = (await page.screenshot()).toString('base64');
        return page.evaluate(async (b64) => {
          const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
          const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
          const x = c.getContext('2d'); x.drawImage(img, 0, 0);
          const d = x.getImageData(0, 0, c.width, c.height).data; let lo = 255, hi = 0, sum = 0; const ch = [[255, 0], [255, 0], [255, 0]];
          for (let i = 0; i < d.length; i++) { if (i % 4 === 3) continue; lo = Math.min(lo, d[i]); hi = Math.max(hi, d[i]); sum += d[i]; const k = ch[i % 4]; k[0] = Math.min(k[0], d[i]); k[1] = Math.max(k[1], d[i]); }
          return { lo, hi, mean: sum / d.length * 4 / 3, flat: ch.every(([a, b]) => a === b), first: [...d.slice(0, 3)] };
        }, png);
      },
      resolves: (what, ms = 7000) => page.evaluate(([w, limit]) => Promise.race([
        Promise.resolve(w === 'opened' ? globe.opened : w === 'pending' ? window.__pending : globe[w]('paros', { speed: 'short' })).then(() => true),
        new Promise((r) => setTimeout(() => r(false), limit))]), [what, ms]).then((ok) => t.expect(ok, `${what} never resolved`)),
    };
    await fn(t);
    t.expect(!errors.length, `page errors: ${errors.join(' | ')}`);
    console.log(`ok    ${name}`);
  } catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message.split('\n')[0]}`); }
  await context.close();
}

const PAUSES = {
  'setActive off/on': [() => globe.setActive(false), () => globe.setActive(true)],
  'tab hidden/visible': [() => setHidden(true), () => setHidden(false)],
};
for (const [name, [off, on]] of Object.entries(PAUSES)) {
  await check(`idle, ${name}`, 'none', async (t) => {
    await t.idle(); await t.drawing('idle before');
    await t.page.evaluate(off); await t.still('paused');
    await t.page.evaluate(on); await t.drawing('after resuming');
    await t.resolves('dive'); await t.resolves('ascend');
  });
  await check(`idle, ${name}, dive in the same tick`, 'none', async (t) => {
    await t.idle(); await t.page.evaluate(off); await wait(200);
    await t.page.evaluate(`(${on})(); window.__pending = globe.dive('paros', { speed: 'short' }); 0`);
    await t.resolves('pending');
  });
  await check(`during the opening, ${name}`, 'full', async (t) => {
    await wait(500); await t.page.evaluate(off); await t.still('paused');
    await t.page.evaluate(on); await t.drawing('after resuming'); await t.resolves('opened');
  });
  await check(`mid-dive, ${name}`, 'none', async (t) => {
    await t.page.evaluate(() => globe.opened);
    await t.page.evaluate(() => { window.__pending = globe.dive('paros', { speed: 'full' }); });
    await wait(1200); await t.page.evaluate(off); await t.still('paused');
    await t.page.evaluate(on); await t.drawing('after resuming');
    await t.resolves('pending'); await t.resolves('ascend');
  });
}

await check('openings end without onCue', 'none', async (t) => {
  const ok = await t.page.evaluate(async () => {
    const { createGlobe } = await import('../src/globe.js');
    for (const intro of ['full', 'short', 'none']) {
      const el = document.createElement('div'); el.style.cssText = 'position:fixed;inset:0'; document.body.append(el);
      const g = await createGlobe(el, places, { intro });
      g.setActive(false); await g.opened; g.dispose(); el.remove();
    }
    return true;
  });
  t.expect(ok, 'hung');
});

await check('descent keeps to its time budget, near and far', 'none', async (t) => {
  await t.page.evaluate(() => globe.opened);
  for (const [speed, limit] of [['full', 4400], ['short', 2200]]) for (const id of ['arashiyama', 'volcan-yates']) {
    const ms = await t.page.evaluate(async ([id, speed]) => {
      await globe.focus('shanghai-bund');
      const a = performance.now(); await globe.dive(id, { speed }); const d = performance.now() - a;
      await globe.ascend(id, { speed: 'short' }); return d;
    }, [id, speed]);
    t.expect(ms < limit, `${speed} to ${id} took ${ms | 0} ms`);
    console.log(`      ${speed} ${id} ${ms | 0} ms`);
  }
});

const INK = '4,7,13';                          // #04070d, shared with the shell's veil and the panorama's first frame
const MOON = 'taurus-littrow';
const inkNow = async (t, when) => { const p = await t.pixels(); t.expect(p.flat && String(p.first) === INK, `${when}: not flat ink ${JSON.stringify(p)}`); };
for (const phone of [false, true]) {
  await check(`the Moon can be found and clicked, framed over the limb${phone ? ', phone' : ''}`, 'none', async (t) => {
    await t.page.evaluate(() => globe.opened);
    const at = await t.page.evaluate(async (id) => {
      const v = globe.debug.view, out = { home: globe.project(id).visible };
      for (let i = 0; i < 60; i++) {           // turn the globe by hand until it comes round the limb
        globe.debug.look(v.lon * 180 / Math.PI - 2, 9);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        const p = globe.project(id);
        if (p.visible && p.x < innerWidth * 0.8) return { ...out, ...p };
      }
      return out;
    }, MOON);
    t.expect(at.visible && !at.home, `never came into view, or was there from the start ${JSON.stringify(at)}`);
    if (phone) await t.page.touchscreen.tap(at.x + 20, at.y); else await t.page.mouse.click(at.x + 16, at.y);
    await wait(3200);
    const r = await t.page.evaluate((id) => ({ f: globe.focusedId, p: globe.project(id), i: globe.debug.info() }), MOON);
    const p = await t.pixels();
    t.expect(r.f === MOON && r.p.visible && r.i.gaze === 1 && r.i.moon.r > 25 && p.mean > 25, JSON.stringify([r, p]));
  }, { phone });
}

for (const phone of [false, true]) {
  await check(`one turn from any place shows the Moon once, clear of the Earth${phone ? ', phone' : ''}`, 'none', async (t) => {
    await t.page.evaluate(() => globe.opened);
    const bad = await t.page.evaluate(async (moon) => {
      const out = [], v = globe.debug.view, frame = () => new Promise((r) => requestAnimationFrame(r));
      for (const p of places.filter((q) => !q.body)) {
        await globe.focus(p.id, { duration: 0 }); await frame();
        const lat = v.lat, lon = v.lon, dist = v.dist, seen = [];
        for (let k = 0; k < 90; k++) {
          globe.debug.look((lon * 180 / Math.PI) - k * 4, lat * 180 / Math.PI, dist - 1); await frame(); await frame();
          const m = globe.project(moon); if (m.visible && m.x > 12 && m.x < innerWidth - 12) seen.push(m.y / innerHeight);
        }
        if (seen.length < 3 || Math.min(...seen) < 0.10 || Math.max(...seen) > 0.42) out.push([p.id, seen.length, Math.min(...seen).toFixed(2), Math.max(...seen).toFixed(2)]);
      }
      return out;
    }, MOON);
    t.expect(!bad.length, JSON.stringify(bad));
  }, { phone });
}

await check('the flight to the Moon ends on flat ink, and the way back works', 'none', async (t) => {
  await t.page.evaluate(() => globe.opened);
  const ms = await t.page.evaluate(async (id) => { const a = performance.now(); await globe.dive(id, { speed: 'full' }); return performance.now() - a; }, MOON);
  t.expect(ms > 3900 && ms < 4800, `took ${ms} ms`);
  await inkNow(t, 'after the dive');
  await t.page.evaluate((id) => globe.ascend(id, { speed: 'short' }), MOON);
  t.expect(await t.page.evaluate((id) => globe.debug.info().gaze === 1 && globe.project(id).visible, MOON), 'does not come back to the Moon over the limb');
  await t.page.evaluate(() => globe.focus('paros'));
  t.expect(await t.page.evaluate(() => globe.debug.info().gaze === 0 && globe.project('paros').visible), 'focus(earth) does not come back');
  await t.page.evaluate((id) => globe.focus(id), MOON);          // and straight from the long lens down to Earth
  await t.page.evaluate(() => globe.dive('paros', { speed: 'short' }));
  t.expect((await t.pixels()).lo > 180, 'an Earth dive must still end on white haze');
  await t.page.evaluate((id) => globe.ascend(id, { speed: 'short' }), MOON);
  await t.page.evaluate(() => globe.focus(null)); await wait(2500);
  t.expect(await t.page.evaluate(() => globe.debug.info().gaze === 0), 'the lens stays on the Moon after focus(null)');
});

await check('a shared link: ascend from the Moon is the first call', 'short', async (t) => {
  await t.page.evaluate((id) => { window.__pending = globe.ascend(id, { speed: 'short' }); return 0; }, MOON);
  await t.resolves('pending');
  t.expect(await t.page.evaluate((id) => globe.focusedId === id && globe.project(id).visible, MOON), 'not framed');
});

await check('focusing the Moon during the opening waits for daylight, then goes', 'full', async (t) => {
  await wait(600);
  await t.page.evaluate((id) => { window.__pending = globe.focus(id); return 0; }, MOON);
  await t.resolves('pending', 9000);
  t.expect(await t.page.evaluate((id) => globe.debug.info().gaze === 1 && globe.project(id).visible, MOON), 'not framed');
});

await check('dragging lets go of the Moon', 'none', async (t) => {
  await t.page.evaluate(() => globe.opened); await t.page.evaluate((id) => globe.focus(id), MOON);
  await t.page.mouse.move(400, 300); await t.page.mouse.down(); await t.page.mouse.move(470, 310, { steps: 12 }); await wait(1500);
  const a = await t.page.evaluate(() => [globe.debug.info().gaze, globe.debug.view.lon]);
  await t.page.mouse.move(560, 320, { steps: 12 }); await wait(200);
  const b = await t.page.evaluate(() => globe.debug.view.lon); await t.page.mouse.up();
  t.expect(a[0] < 0.02 && Math.abs(a[1] - b) > 0.03, `gaze ${a[0]}, turned ${b - a[1]}`);
});

await check('reduced motion: the Moon is a plain fade through ink', 'none', async (t) => {
  await t.page.evaluate(() => globe.opened); await t.page.evaluate((id) => globe.focus(id), MOON);
  const far = await t.page.evaluate(async (id) => { let m = 0, go = true; (function f() { m = Math.max(m, globe.debug.info().travel); if (go) requestAnimationFrame(f); })(); await globe.dive(id, { speed: 'full' }); go = false; return m; }, MOON);
  t.expect(far === 0, `flew ${far}`); await inkNow(t, 'after the dive');
  await t.page.evaluate((id) => globe.ascend(id, { speed: 'full' }), MOON);
  t.expect(await t.page.evaluate((id) => globe.project(id).visible, MOON), 'not framed afterwards');
}, { reduced: true });

await check('there is a picture all the way down, on Earth and to the Moon', 'none', async (t) => {
  await t.page.evaluate(() => globe.opened); await wait(2500);
  for (const id of ['paros', 'south-pole', MOON]) for (const s of [0.3, 0.6, 0.75, 0.88]) {
    await t.page.evaluate(([i, k]) => { globe.debug.scrub(i, k); }, [id, s]); await wait(150);
    const p = await t.pixels(), dim = id === MOON ? 12 : 60;
    t.expect(p.mean > (id === MOON ? 5 : 40) && p.hi > dim, `${id} at ${s}: ${JSON.stringify(p)}`);
  }
});

await check('the South Pole: pin on the pole, no spin, dive arrives', 'none', async (t) => {
  const r = await t.page.evaluate(async () => {
    await globe.opened; await globe.focus('paros');
    const v = globe.debug.view, lon = v.lon; let turned = 0, bad = 0, go = true;
    (function f() { turned = Math.max(turned, Math.abs(v.lon - lon)); if (!Number.isFinite(v.lon + v.lat + v.dist)) bad++; if (go) requestAnimationFrame(f); })();
    await globe.focus('south-pole'); const p = globe.project('south-pole');
    await globe.dive('south-pole', { speed: 'full' }); const alt = globe.debug.info().alt, lat = v.lat;
    await globe.ascend('south-pole', { speed: 'short' }); const q = globe.project('south-pole'); go = false;
    return { pin: p.visible && q.visible, y: p.y / innerHeight, turned, bad, alt, lat };
  });
  t.expect(r.pin && r.y > 0.2 && r.y < 0.8 && r.turned < 0.2 && !r.bad && r.alt < 0.01 && Math.abs(r.lat + Math.PI / 2) < 1e-3, JSON.stringify(r));
});

await browser.close();
process.exit(failed ? 1 : 0);
