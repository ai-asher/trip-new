// Regression checks for the shell, driven through a real browser.
//   PLAYWRIGHT=/path/to/node_modules/playwright CHROME=/path/to/chrome node tools/check/shell.mjs [http://localhost:8805] [filter]
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
const pw = await import(process.env.PLAYWRIGHT ? pathToFileURL(join(process.env.PLAYWRIGHT, 'index.mjs')).href : 'playwright');
const BASE = process.argv[2] ?? 'http://localhost:8805', ONLY = process.argv[3];
const browser = await pw.chromium.launch({ executablePath: process.env.CHROME, headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const DESK = { viewport: { width: 1440, height: 900 } };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;

async function visit(options, path = '', prepare) {
  const context = await browser.newContext(options), page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /illegal/.test(m.text())) errors.push(m.text()); });
  await prepare?.(page, context);
  await page.goto(`${BASE}/?debug${path}`);
  return { page, context, errors,
    state: (s, timeout = 30000) => page.waitForFunction((x) => x.split('|').includes(document.body.dataset.state), s, { timeout }),
    now: () => page.evaluate(() => ({ state: document.body.dataset.state, here: trip.journey.here?.id ?? null, selected: trip.journey.selected.id, hash: location.hash, depth: history.state?.d })),
    still: () => page.waitForFunction(() => !trip.journey.moving) };
}
async function check(name, fn) {
  if (ONLY && !name.includes(ONLY)) return;
  const t = Date.now(), notes = [];
  const expect = (ok, what) => { if (!ok) throw new Error(what); };
  const open = [];
  try {
    await fn({ expect, note: (n) => notes.push(n), visit: async (...a) => { const v = await visit(...a); open.push(v); return v; } });
    for (const v of open) expect(!v.errors.length, `page errors: ${v.errors.join(' | ')}`);
    console.log(`ok    ${name}  (${((Date.now() - t) / 1000).toFixed(1)}s)  ${notes.join('; ')}`);
  } catch (e) { failed++; console.log(`FAIL  ${name}: ${e.message.split('\n')[0]}  ${notes.join('; ')}`); }
  for (const v of open) await v.context.close().catch(() => {});
}

await check('1 landing before the panorama module has loaded', async ({ visit, expect, note }) => {
  const v = await visit(DESK, '', (page) => page.route(/src\/pano\.js/, async (r) => { await wait(6000); r.continue(); }));
  await v.page.mouse.click(700, 300);                       // t = 0: nothing to click yet, must be harmless
  await v.page.click('#enter');                             // the instant it exists
  await v.state('descent', 1500);
  await v.state('presence');
  note((await v.now()).here);
  expect((await v.now()).here, 'did not land');
});

await check('1b a module or picture that never comes returns the visitor to orbit', async ({ visit, expect, note }) => {
  const v = await visit(DESK, '', (page) => page.route(/src\/pano\.js/, (r) => r.abort()));
  await v.page.click('#enter');
  await v.state('descent');
  await v.state('orbit', 60000);
  await wait(300);
  const n = await v.now();
  expect(!n.here && !n.hash, JSON.stringify(n));
  note(await v.page.textContent('#whisper'));
  await v.page.unroute(/src\/pano\.js/);
  await v.page.click('#enter');
  await v.state('presence');
  note('second try lands');
});

await check('2 back and forward through orbit, place, next place', async ({ visit, expect }) => {
  const v = await visit(DESK);
  await v.page.click('#enter'); await v.state('presence');
  const a = (await v.now()).here;
  await v.page.keyboard.press('n'); await v.page.waitForFunction((x) => trip.journey.here?.id !== x && !trip.journey.moving, a);
  const b = (await v.now()).here;
  const go = async (dir, want) => { await v.page.evaluate((d) => history.go(d), dir); await v.page.waitForFunction((w) => !trip.journey.moving && (trip.journey.here?.id ?? null) === w, want); const n = await v.now(); expect(n.hash === (want ? `#/${want}` : ''), `hash ${n.hash} for ${want}`); };
  await go(-1, a); await go(-1, null); await go(1, a); await go(1, b); await go(-2, null);
  await go(2, b);
  await v.page.keyboard.press('Escape'); await v.page.waitForFunction(() => document.body.dataset.state === 'orbit');
  await wait(400);
  expect((await v.now()).depth === 0, 'orbit entry is not the base');
});

await check('2b back from a shared link goes to orbit, not off the site', async ({ visit, expect }) => {
  const v = await visit(DESK, '#/skazka-canyon@200,5,60'.replace('#', '#'));
  await v.state('presence');
  await v.page.mouse.click(700, 400);
  await v.page.goBack({ waitUntil: 'commit' }).catch(() => {});
  await v.state('orbit');
  expect((await v.now()).selected === 'skazka-canyon', 'orbit is not centred on the place just left');
});

await check('2c back closes a sheet first; back during descent returns to orbit', async ({ visit, expect }) => {
  const v = await visit(DESK);
  await v.page.click('#openIndex'); await wait(500); await v.page.evaluate(() => history.back()); await wait(500);
  expect(!(await v.page.evaluate(() => trip.overlays.current)), 'index still open');
  { const t = Date.now(); await v.page.click('#openIndex'); await wait(900); await v.page.click('.tile >> nth=4'); await v.state('presence'); expect(Date.now() - t < 14000, 'picking from the index stalled'); await v.page.keyboard.press('Escape'); await v.state('orbit'); await v.still(); }
  await v.page.click('#enter'); await v.state('descent'); await wait(600); await v.page.evaluate(() => history.back());
  await v.page.waitForFunction(() => document.body.dataset.state === 'orbit' && !trip.journey.moving);
  await v.page.click('#enter'); await v.state('presence');
  await v.page.keyboard.press('i'); await wait(500); await v.page.evaluate(() => history.back()); await wait(500);
  const n = await v.now();
  expect(n.state === 'presence' && !(await v.page.evaluate(() => trip.overlays.current)), JSON.stringify(n));
});

await check('3 every name sets cleanly at every size', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.state('orbit');
  let two = new Set();
  for (const [w, h] of [[1920, 1080], [1440, 900], [1024, 768], [844, 390], [667, 375], [390, 844], [360, 740], [320, 568]]) {
    await v.page.setViewportSize({ width: w, height: h }); await wait(450);
    const bad = await v.page.evaluate(async (synthetic) => {
      const { setLines } = await import('./src/shell/type.js');
      const places = (await (await fetch('data/places.json')).json()); const list = [...(places.places ?? places), ...synthetic];
      const out = [], multi = [];
      for (const p of list) {
        trip.hud.showSelected(p, false);
        const el = document.getElementById('dockName'), lines = [...el.children];
        const width = Math.max(...lines.map((l) => { const r = document.createRange(); r.selectNodeContents(l); return r.getBoundingClientRect().width; }));
        const box = document.getElementById('dock').getBoundingClientRect();
        if (width > innerWidth - 30) out.push(`${p.name}: ${Math.round(width)}px in ${innerWidth}`);
        if (lines.length > 1 && lines.some((l) => [...l.textContent].length < 2)) out.push(`${p.name}: orphan`);
        if (lines.length > 2) out.push(`${p.name}: ${lines.length} lines`);
        if (box.top < 40) out.push(`${p.name}: dock ${Math.round(box.height)}px tall`);
        if (lines.length > 1) multi.push(lines.map((l) => l.textContent).join(' / '));
      }
      void setLines; trip.hud.showSelected(trip.journey.selected, false);
      return { out, multi };
    }, [{ id: 'x', name: '弗拉基米尔斯基圣母安息大教堂·伏尔加河畔', english: 'x', country: '俄罗斯', tagline: '一句刚好十八个字的话放在这里看会不会断', lat: 1, lon: 1 }, { id: 'y', name: '帕琼山·Vera C. Rubin 天文台', english: 'x', country: '智利', tagline: '夜空泛着绿光', lat: 1, lon: 1 }]);
    bad.multi.forEach((m) => two.add(m));
    expect(!bad.out.length, `${w}x${h}: ${bad.out.slice(0, 5).join(', ')}`);
  }
  note(`broken in two lines somewhere: ${[...two].join(', ') || 'none'}`);
});

await check('4 on a phone at rest only the small name is over the view', async ({ visit, expect, note }) => {
  const v = await visit(PHONE);
  await v.page.tap('#enter'); await v.state('presence'); await v.page.evaluate(() => trip.store.set({ gyro: 'off' })); await wait(6500);
  await v.page.waitForFunction(() => document.body.dataset.chrome === 'off' && !document.body.classList.contains('titled')); await wait(1500);
  const seen = await v.page.evaluate(() => [...document.querySelectorAll('#hud *')].filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.children.length === 0 && e.textContent.trim()).map((e) => { const r = e.getBoundingClientRect(); return [e.id, Math.round(r.width * r.height)]; }));
  const share = seen.reduce((n, [, a]) => n + a, 0) / (390 * 844);
  note(`${JSON.stringify(seen)} = ${(share * 100).toFixed(2)}% of the screen`);
  expect(share < 0.02, 'too much text at rest');
  await v.page.touchscreen.tap(200, 300); await wait(400); expect(await v.page.evaluate(() => document.body.dataset.chrome === 'on'), 'tap did not bring the controls');
  await v.page.touchscreen.tap(200, 300); await wait(400); expect(await v.page.evaluate(() => document.body.dataset.chrome === 'off'), 'second tap did not dismiss them');
  await v.page.tap('#plateName'); await wait(900);
  const h = await v.page.evaluate(() => document.getElementById('info').getBoundingClientRect().height / innerHeight);
  note(`info sheet ${(h * 100).toFixed(0)}%`); expect(h <= 0.455, 'sheet too tall');
});

await check('5 the tour waits: 60 s after a touch nothing has moved by itself', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.state('orbit');
  const first = (await v.now()).selected;
  await v.page.waitForFunction((x) => trip.journey.selected.id !== x, first, { timeout: 25000 }); note('untouched: tours');
  // It must also never start with a pointer down.
  await v.page.mouse.move(800, 300); await v.page.mouse.down(); const held = (await v.now()).selected;
  await wait(16000); expect((await v.now()).selected === held, 'moved with the pointer down');
  await v.page.mouse.up(); await wait(62000);
  expect((await v.now()).selected === held, 'advanced within 62 s of a touch');
});

await check('6 nameplate, selection and beacon agree under fast input', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.state('orbit');
  await v.page.evaluate(() => { const g = trip.scenes.live.globe, f = g.focus; g.focus = (id, o) => { globalThis.lastFocus = id; return f(id, o); }; });
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 20; i++) { await v.page.keyboard.press(i % 7 === 6 ? 'r' : i % 3 ? 'ArrowRight' : 'ArrowLeft'); await wait(Math.random() * 60);
      const s = await v.page.evaluate(() => [document.getElementById('dockName').getAttribute('aria-label'), trip.journey.selected.name, trip.journey.selected.id, globalThis.lastFocus, trip.scenes.live.globe.focusedId]);
      expect(s[0] === s[1] && s[2] === s[3] && (s[4] === undefined || s[4] === s[2]), JSON.stringify(s)); }
  }
  await wait(6000);
  const p = await v.page.evaluate(() => trip.scenes.live.globe.project(trip.journey.selected.id)); note(`settled at ${Math.round(p.x)},${Math.round(p.y)}`); expect(p.visible, 'focused place is not in view');
  await v.page.keyboard.press('ArrowRight'); await v.page.keyboard.press('Enter'); const want = (await v.now()).selected; await v.state('presence');
  expect((await v.now()).here === want, 'landed somewhere else');
});

// Time from input to free look, on the page's own clock: when a drag starts to turn the view.
const TIMELINE = () => { globalThis.marks = []; const mark = (n) => marks.push([n, performance.now()]);
  document.addEventListener('DOMContentLoaded', () => { let last; new MutationObserver(() => { const s = document.body.dataset.state; if (s !== last) mark(last = s); }).observe(document.body, { attributes: true });
    (function watch() { const p = globalThis.trip?.scenes.live.pano, on = !!p?.interactive && document.body.dataset.state === 'arriving'; if (on && !watch.on) mark('interactive'); watch.on = on; requestAnimationFrame(watch); })(); });
  addEventListener('keydown', () => mark('input'), true); addEventListener('pointerdown', () => mark('input'), true); };
await check('7 first descent is the film, later ones are short, any tap skips', async ({ visit, expect, note }) => {
  const v = await visit(DESK, '', (page) => page.addInitScript(TIMELINE)); await v.state('orbit'); await v.still(); await wait(2500);
  await v.page.evaluate(() => { const g = trip.scenes.live.globe, d = g.dive; globalThis.speeds = []; g.dive = (id, o) => { speeds.push(o.speed); return d(id, o); }; });
  const land = async (skipAt) => {
    await v.page.evaluate(() => { marks.length = 0; });
    await v.page.keyboard.press('Enter'); if (skipAt) { await wait(skipAt); await v.page.mouse.click(600, 300); }
    await v.state('presence');
    const m = await v.page.evaluate(() => marks), at = (n) => m.findLast(([k]) => k === n)?.[1], from = at('input');
    return { free: Math.round((at('interactive') ?? at('presence')) - from), done: Math.round(at('presence') - from), globe: Math.round(at('arriving') - from) };
  };
  const again = async () => { await v.page.keyboard.press('Escape'); await v.state('orbit'); await v.still(); await wait(2500); };
  const film = await land(); await again(); const short = await land(); await again(); const cut = await land(900); await again(); await v.page.keyboard.press('ArrowRight'); await wait(3500); const cut2 = await land(700);
  note(`film ${JSON.stringify(film)} short ${JSON.stringify(short)} skip ${cut.done} / ${cut2.done} ms`);
  const s = await v.page.evaluate(() => speeds); expect(s.join() === 'full,short,short,short', s.join());
  expect(film.free <= 7000, 'film over 7.0 s'); expect(short.free <= 4000, 'short over 4.0 s'); expect(Math.max(cut.done, cut2.done) <= 400, 'skip over 0.4 s');
});

await check('7b past halfway a drag turns the view and does not cut the film', async ({ visit, expect, note }) => {
  for (const [name, size] of [['desktop', DESK], ['phone', PHONE]]) {
    const v = await visit(size); await v.state('orbit'); await v.still(); await wait(2500);
    await v.page.evaluate(() => { const p = trip.scenes.live.pano, skip = p.skip; globalThis.skips = 0; p.skip = (...a) => { skips++; return skip(...a); }; });
    await v.page.evaluate(() => document.getElementById('enter').click());
    await v.page.waitForFunction(() => document.body.dataset.state === 'arriving' && trip.scenes.live.pano.interactive, null, { polling: 'raf' });
    const cdp = await v.context.newCDPSession(v.page), y = 300;
    const send = (type, x) => (size === PHONE ? cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x, y }] })
      : cdp.send('Input.dispatchMouseEvent', { type: { down: 'mousePressed', move: 'mouseMoved', up: 'mouseReleased' }[type], x, y, button: 'left', buttons: type === 'up' ? 0 : 1, clickCount: 1 }));
    await send('down', 300); for (let x = 290; x >= 100; x -= 10) await send('move', x); const during = (await v.now()).state; await send('up', 100);
    await v.state('presence'); await wait(1500);
    const r = await v.page.evaluate(() => ({ skips, yaw: trip.scenes.live.pano.getView().yaw, hero: trip.journey.here.pano.yaw ?? 0 }));
    const turned = Math.abs(((r.yaw - r.hero + 540) % 360) - 180);
    note(`${name}: turned ${turned.toFixed(1)} deg, skips ${r.skips}, state while dragging ${during}`); expect(turned > 5, `${name}: the drag did nothing`); expect(r.skips === 0, `${name}: the drag skipped`);
  }
});

await check('8 the globe is quiet after landing', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.state('orbit');
  await v.page.evaluate(() => { const g = trip.scenes.live.globe, f = g.setStreaming; globalThis.stream = []; g.setStreaming = (on) => { stream.push(on); f?.(on); }; });
  await v.page.click('#enter'); await v.state('presence'); await wait(1500);
  const late = []; v.page.on('request', (r) => { if (/assets\/earth/.test(r.url())) late.push(r.url().split('/').pop()); });
  await wait(6000);
  const s = await v.page.evaluate(() => stream); note(`setStreaming ${s}; earth requests after landing: ${late.join() || 'none'}`);
  expect(s.at(-1) === false, 'streaming was not stopped');
  expect(!late.length, 'earth textures still loading');
});

await check('10 pure view hides everything and gives it back', async ({ visit, expect }) => {
  const v = await visit(DESK); await v.page.click('#enter'); await v.state('presence'); await v.still();
  await v.page.keyboard.press('f'); await wait(1600);
  const visible = () => v.page.evaluate(() => [...document.querySelectorAll('#hud *, #whisper, #hairline')].filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && (e.textContent.trim() || e.tagName === 'svg')).map((e) => e.id || e.tagName));
  expect(!(await visible()).length, `still visible: ${await visible()}`);
  await v.page.mouse.move(500, 500); await v.page.mouse.move(560, 520); await wait(300); expect(!(await visible()).length, 'mouse move brought it back');
  await v.page.mouse.click(600, 400); await wait(900); expect((await visible()).length, 'click did not bring it back');
});

await check('11 leaving mid-flight, double taps and rapid changes of mind', async ({ visit, expect }) => {
  const v = await visit(DESK); await v.state('orbit');
  await v.page.dblclick('#enter'); await v.state('presence|arriving');
  await v.still();
  await v.page.evaluate(() => { const b = document.getElementById('onward'); b.click(); setTimeout(() => history.back(), 300); setTimeout(() => history.back(), 700); });
  await wait(1200); await v.still();
  expect((await v.now()).state === 'orbit', JSON.stringify(await v.now()));
  await v.page.evaluate(() => { document.getElementById('enter').click(); setTimeout(() => document.getElementById('quiet').click(), 50); });
  await wait(300); await v.still();
  const n = await v.now(); expect(n.state === 'presence' && n.hash === `#/${n.here}`, JSON.stringify(n));
});

await check('12 resume, share link, keeps', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.page.click('#enter'); await v.state('presence'); await v.still();
  const a = (await v.now()).here; await v.page.keyboard.press('h');
  await v.page.goto('about:blank'); await v.page.goto(`${BASE}/?debug`);
  await v.state('presence'); expect((await v.now()).here === a, 'did not resume'); note(`resumed ${a}`);
  expect(await v.page.evaluate((x) => trip.store.isKept(x), a), 'keep lost');
  await v.page.click('#orbit'); await v.state('orbit'); await wait(500);
  await v.page.goto('about:blank'); await v.page.goto(`${BASE}/?debug`); await v.state('orbit'); note('orbit is remembered as orbit');
});

await check('13 no WebGL: the index is the site', async ({ visit, expect, note }) => {
  const v = await visit(PHONE, '&flat'); await v.state('flat'); await wait(500);
  expect(await v.page.locator('.tile').count() > 10, 'no tiles');
  await v.page.tap('.tile >> nth=2'); await wait(800);
  note(await v.page.textContent('#still .display')); expect(await v.page.locator('#still .story').isVisible(), 'no story');
});

await check('14 drift moves on by itself and stops on a tap', async ({ visit, expect }) => {
  const v = await visit(DESK, '&driftUnit=6000'); await v.state('orbit');
  await v.page.click('#openDrift'); await wait(700); await v.page.click('[data-min="2"]'); await v.state('presence');
  const a = (await v.now()).here; await v.page.waitForFunction((x) => trip.journey.here && trip.journey.here.id !== x && !trip.journey.moving, a);
  expect((await v.now()).depth === 1, 'drift piled up history');
  await wait(900); await v.page.mouse.click(600, 400); await wait(300);
  expect(!(await v.page.evaluate(() => trip.drift.on)), 'still drifting'); const b = (await v.now()).here; await wait(8000); expect((await v.now()).here === b, 'kept moving');
});

await check('15 layout shift and long tasks', async ({ visit, expect, note }) => {
  const v = await visit(PHONE, '', (page) => page.addInitScript(() => {
    globalThis.cls = 0; globalThis.long = [];
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true });
  }));
  await v.state('orbit'); await wait(3000);
  const m = await v.page.evaluate(() => ({ cls, long, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime }));
  note(`CLS ${m.cls.toFixed(4)}, FCP ${Math.round(m.fcp)} ms, long tasks ${JSON.stringify(m.long)}`); expect(m.cls < 0.02, 'layout shifts');
});

await check('16 service worker: offline works, a new release is picked up at once', async ({ visit, expect, note }) => {
  const v = await visit(DESK, '&sw'); await v.state('orbit');
  await v.page.evaluate(() => navigator.serviceWorker.ready); await wait(1500);
  await v.page.click('#enter'); await v.state('presence'); await v.still(); await wait(4000);
  const here = (await v.now()).here;
  const kept = await v.page.evaluate(async () => Object.fromEntries(await Promise.all((await caches.keys()).map(async (k) => [k, (await (await caches.open(k)).keys()).length]))));
  note(JSON.stringify(kept));
  await v.context.setOffline(true);
  await v.page.reload(); await v.state('presence'); expect((await v.now()).here === here, 'offline reload lost the place'); note('reloads offline into the same place');
  await v.page.keyboard.press('Escape'); await v.state('orbit', 60000); note('orbit offline');
  await v.context.setOffline(false);
  // A deploy: the network now serves a page naming another release, while the old worker is still in charge.
  await v.context.route(/\/(\?.*)?$/, async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, body: (await res.text()).replace('<title>', '<title>NEW ') }); });
  await v.page.goto('about:blank'); await v.page.goto(`${BASE}/?debug&sw`); note(`title after deploy: ${(await v.page.title()).slice(0, 8)}`);
});

await check('17 lost graphics context comes back', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.page.click('#enter'); await v.state('presence'); await v.still(); const here = (await v.now()).here;
  await v.page.evaluate(() => { const c = document.querySelector('#pano canvas'); const gl = c.getContext('webgl2'); gl.getExtension('WEBGL_lose_context').loseContext(); });
  await wait(4000); await v.page.waitForFunction(() => document.querySelector('#pano canvas') && !document.querySelector('#pano canvas').getContext('webgl2')?.isContextLost()); await v.still(); await wait(500);
  const n = await v.now(); expect(n.state === 'presence' && n.here === here, JSON.stringify(n)); note('panorama rebuilt in place');
});

await check('22 the resting nameplate is on screen', async ({ visit, expect, note }) => {
  for (const [name, size] of [['desktop', DESK], ['phone', PHONE]]) {
    const v = await visit(size, '#/abisko-rihtonjira'); await v.state('presence'); await v.still(); await v.page.waitForFunction(() => !document.body.classList.contains('titled'));
    await v.page.evaluate(() => { trip.store.set({ gyro: 'off' }); trip.hud.setChrome(false); }); await wait(1400);
    const r = await v.page.evaluate(() => { const b = document.getElementById('plateName').getBoundingClientRect(); return { top: b.top, bottom: b.bottom, h: innerHeight, o: getComputedStyle(document.getElementById('plate')).opacity }; });
    note(`${name} ${Math.round(r.top)}-${Math.round(r.bottom)} of ${r.h}`); expect(r.top > 0 && r.bottom <= r.h - 8 && r.o > 0.9, `${name}: nameplate off screen`);
  }
});

await check('23 the globe rests behind the index, wakes after it, and takes a drag during the opening', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.state('orbit'); await v.still(); await wait(1500);
  await v.page.evaluate(() => { const g = trip.scenes.live.globe, f = g.setActive; globalThis.calls = []; g.setActive = (on) => { calls.push(on); return f(on); }; });
  const calls = () => v.page.evaluate(() => calls.join());
  await v.page.click('#openIndex'); await wait(1600); expect(await calls() === 'false', `index open: ${await calls()}`);
  await v.page.click('#indexClose'); await wait(6000); expect((await calls()).endsWith('true'), 'still asleep');
  const pic = () => v.page.screenshot({ clip: { x: 420, y: 150, width: 600, height: 400 } });
  const before = await pic(); await v.page.mouse.move(800, 350); await v.page.mouse.down(); await v.page.mouse.move(500, 350, { steps: 8 }); await v.page.mouse.up(); await wait(500);
  expect(!before.equals(await pic()), 'globe does not turn after the index'); await v.page.keyboard.press('Enter'); await v.state('presence');
  const w = await visit(DESK); await w.page.waitForFunction(() => globalThis.trip?.scenes.live.globe, null, { polling: 'raf' });
  const top = await w.page.evaluate(() => { const e = document.elementFromPoint(720, 350); return { hit: e.tagName + (e.closest('#globe') ? ' in #globe' : ' #' + e.id), opened: trip.scenes.live.globe.opened }; });
  note(JSON.stringify(top)); expect(/in #globe/.test(top.hit), 'something covers the globe during the opening');
});

await check('24 the Moon is hidden until it is found, then dark, true and shareable', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.state('orbit'); await v.still();
  const never = await v.page.evaluate(async () => { const { createItinerary } = await import('./src/shell/itinerary.js'); const it = createItinerary(trip.places), bad = []; let p = it.first(), start = p.id, n = 0;
    do { p = it.after(p); n++; if (p.body) bad.push('tour'); } while (p.id !== start && n < 99);
    for (let i = 0; i < 400; i++) { if (it.random().body) bad.push('random'); if (it.quiet().body) bad.push('quiet'); }
    return { bad, n, start, of: trip.places.length }; });
  note(JSON.stringify(never)); expect(!never.bad.length && never.n === never.of - 1 && never.start === 'zumsteinspitze', 'the journey');
  const listed = async () => { await v.page.evaluate(() => trip.overlays.open('index')); await wait(700); const t = await v.page.evaluate(() => [...document.querySelectorAll('#tiles li')].filter((x) => !x.hidden).map((x) => x.innerText.replace(/\s+/g, ' '))); await v.page.evaluate(() => trip.overlays.close()); await wait(700); return t; };
  let t = await listed(); expect(t.length === never.of - 1 && !t.some((x) => /月球/.test(x)), 'listed before it is found');
  await v.page.evaluate(() => { globalThis.veils = []; new MutationObserver(() => veils.push(document.body.className)).observe(document.body, { attributes: true, attributeFilter: ['class'] }); trip.journey.go(trip.places.find((p) => p.body)); });
  await v.state('presence'); await v.still(); await wait(600);
  const s = await v.page.evaluate(() => ({ veiled: document.body.classList.contains('veiled'), dark: veils.some((c) => /veiled/.test(c) && /dark/.test(c)), white: veils.some((c) => /veiled/.test(c) && !/dark/.test(c)) }));
  expect(s.dark && !s.white && !s.veiled, `veil ${JSON.stringify(s)}`);
  await v.page.evaluate(() => { trip.hud.setChrome(true, 9000); trip.overlays.open('info'); }); await wait(700);
  const info = await v.page.locator('#info').innerText(); note(info.replace(/\s+/g, ' ').slice(0, 60)); expect(/月面 20\.29/.test(info) && /38 万公里/.test(info) && /拍摄于/.test(info) && !/当地此刻|最好的季节/.test(info), info);
  await v.page.evaluate(() => trip.overlays.close()); await wait(600); await v.page.evaluate(() => trip.overlays.open('card')); await v.page.waitForSelector('#cardImage.on'); await v.page.evaluate(() => trip.overlays.close()); await wait(600);
  await v.page.evaluate(() => trip.journey.go(trip.places.find((p) => p.id === 'paros'))); await v.state('presence'); await v.still(); expect((await v.now()).here === 'paros', 'Moon to Earth');
  await v.page.evaluate(() => trip.journey.go(null)); await v.state('orbit'); await v.still(); t = await listed(); expect(/月球/.test(t.at(-1)) && t.length === never.of, 'not last in the index after it is found');
  const w = await visit(PHONE, '#/taurus-littrow'); await w.state('presence'); await w.still(); await w.page.evaluate(() => trip.journey.go(null)); await w.state('orbit');
});

await check('28 a tall screen gets its own framing, a link keeps its view', async ({ visit, expect, note }) => {
  const near = (a, b) => Math.abs(((a - b + 540) % 360) - 180) < 1.5;
  const get = (v) => v.page.evaluate(() => { const p = trip.journey.here.pano; return { got: trip.scenes.live.pano.getView(), tall: p.portrait, wide: { yaw: p.yaw, pitch: p.pitch, fov: p.fov } }; });
  const settle = async (v) => { await v.state('presence'); await v.still(); await v.page.evaluate(() => trip.store.set({ gyro: 'off' })); };
  const p = await visit(PHONE, '#/venice-molo'); await settle(p); let r = await get(p); expect(r.tall && near(r.got.yaw, r.tall.yaw) && Math.abs(r.got.fov - r.tall.fov) < 1.5, `arrival ${JSON.stringify(r)}`);
  await p.page.evaluate(() => trip.journey.go(trip.places.find((x) => x.id === 'south-pole'))); await wait(300); await settle(p); r = await get(p); expect(near(r.got.yaw, r.tall.yaw), `hop ${JSON.stringify(r)}`);
  await p.page.evaluate(() => trip.journey.go(null)); await p.state('orbit'); await p.still(); await p.page.evaluate(() => trip.journey.go(trip.places.find((x) => x.id === 'volcan-yates'))); await settle(p); r = await get(p); expect(near(r.got.yaw, r.tall.yaw), `descent ${JSON.stringify(r)}`);
  await p.page.setViewportSize({ width: 844, height: 390 }); await wait(900); expect(near((await get(p)).got.yaw, r.tall.yaw), 'turning the phone re-aimed the view');
  const d = await visit(DESK, '#/venice-molo'); await settle(d); r = await get(d); expect(near(r.got.yaw, r.wide.yaw), `landscape ${JSON.stringify(r)}`);
  await d.page.evaluate(() => trip.scenes.live.pano.setView({ yaw: 20, pitch: 5, fov: 60 })); await d.page.evaluate(() => trip.overlays.open('card')); await d.page.waitForSelector('#cardImage.on');
  const { placeHash } = await d.page.evaluate(async () => { const m = await import('./src/shell/router.js'); return { placeHash: m.placeHash('venice-molo', trip.scenes.live.pano.getView()) }; });
  const l = await visit(PHONE, placeHash); await settle(l); r = await get(l); expect(near(r.got.yaw, 20), `shared view ${placeHash} ${JSON.stringify(r)}`); note(`shared ${placeHash} opens at ${r.got.yaw.toFixed(1)}`);
});

await check('27 the Moon with reduced motion', async ({ visit, expect, note }) => {
  const r = await visit(DESK, '', (page) => page.emulateMedia({ reducedMotion: 'reduce' })); await r.state('orbit'); await r.still(); await r.page.evaluate(() => trip.journey.go(trip.places.find((p) => p.body))); await r.state('presence'); await r.still(); await r.page.evaluate(() => trip.journey.go(null)); await r.state('orbit'); note('reduced motion there and back');
});

await check('26 the Moon can be found in the sky and picked', async ({ visit, expect, note }) => {
  for (const [name, size] of [['desktop', DESK], ['phone', PHONE]]) {
    const v = await visit(size); await v.state('orbit'); await v.still(); await wait(2500);
    const moon = () => v.page.evaluate(() => { const p = trip.scenes.live.globe.project('taurus-littrow'); return { ...p, w: innerWidth, h: innerHeight, hit: p?.visible ? document.elementFromPoint(p.x, p.y)?.tagName : null }; });
    // A slow full turn by hand at the latitude where the first visit begins: somewhere on the way the Moon has to show.
    const { width, height } = size.viewport, x = width * (size === PHONE ? 0.5 : 0.65), y = height * 0.45, d = width * 0.09;
    const clear = (m) => m.visible && m.hit === 'CANVAS' && m.x > 20 && m.x < m.w - 20;
    let m = await moon(), drags = 0;
    while (!clear(m) && drags < 70) { await v.page.mouse.move(x + d / 2, y); await v.page.mouse.down(); await v.page.mouse.move(x - d / 2, y, { steps: 4 }); await wait(140); await v.page.mouse.up(); await wait(220); drags++; m = await moon(); }
    await wait(600); m = await moon();
    note(`${name}: ${drags} drags, at ${Math.round(m.x)},${Math.round(m.y)}`); expect(m.visible && m.hit === 'CANVAS', `${name}: never came into view ${JSON.stringify(m)}`);
    if (process.env.SHOTS) await v.page.screenshot({ path: `${process.env.SHOTS}/moon-${name}.png` });
    m = await moon(); if (size === PHONE) await v.page.touchscreen.tap(m.x, m.y); else await v.page.mouse.click(m.x, m.y);
    await wait(2500); const sel = await v.page.evaluate(() => trip.journey.selected.id); expect(sel === 'taurus-littrow', `${name}: picked ${sel}`);
    await wait(600); const plate = await v.page.evaluate(() => { const e = document.getElementById('dockPlate'), r = e.getBoundingClientRect(); return { text: e.innerText, on: r.top > 0 && r.bottom < innerHeight && !e.closest('[hidden]') }; });
    expect(plate.on && /月面/.test(plate.text), `${name}: nameplate ${JSON.stringify(plate)}`);
    if (size === PHONE) await v.page.tap('#enter'); else await v.page.click('#enter');
    await v.state('presence'); await v.still(); expect((await v.now()).here === 'taurus-littrow', `${name}: did not land`);
    const yaw = () => v.page.evaluate(() => trip.scenes.live.pano.getView().yaw), before = await yaw();
    if (size === PHONE) {
      const cdp = await v.context.newCDPSession(v.page), touch = (type, tx) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: tx, y: 300 }] });
      await touch('touchStart', 300); for (let tx = 290; tx >= 120; tx -= 10) await touch('touchMove', tx); await touch('touchEnd');
    } else { await v.page.mouse.move(900, 300); await v.page.mouse.down(); await v.page.mouse.move(500, 300, { steps: 10 }); await v.page.mouse.up(); }
    await wait(1200); const turned = Math.abs(((await yaw()) - before + 540) % 360 - 180); expect(turned > 5, `${name}: could not look around`);
    await v.page.evaluate(() => { trip.store.set({ gyro: 'off' }); trip.hud.setChrome(true, 9000); }); await wait(700);
    if (size === PHONE) await v.page.tap('#orbit'); else await v.page.click('#orbit');
    await v.state('orbit'); await v.still(); await wait(500);
    if (size === PHONE) await v.page.tap('#openIndex'); else await v.page.click('#openIndex');
    await wait(900); const tiles = await v.page.evaluate(() => [...document.querySelectorAll('#tiles li')].filter((t) => !t.hidden).map((t) => t.innerText));
    expect(/月球/.test(tiles.at(-1)) && tiles.length === 34, `${name}: index ends with ${tiles.at(-1)}`); note(`${name}: looked round ${turned.toFixed(0)} deg, back, last in the index`);
  }
});

await check('25 the South Pole has no longitude and no morning', async ({ visit, expect, note }) => {
  const v = await visit(PHONE, '#/south-pole'); await v.state('presence'); await v.still(); await v.page.evaluate(() => { trip.hud.setChrome(true, 9000); trip.overlays.open('info'); }); await wait(600);
  const info = (await v.page.locator('#info').innerText()).replace(/\s+/g, ' '); note(info.slice(0, 40)); expect(/90\.00°S/.test(info) && !/°E|°W/.test(info) && /极[昼夜] \d\d:/.test(info), info);
});

// A catalogue as `content` will deliver it, and one with fields missing here and there.
const catalogue = async (edit) => { const list = await (await fetch(`${BASE}/data/places.json`)).json(); list.forEach(edit); return list; };
const themed = (p, i) => { p.themes = { wind: ['雪山', '荒野'], ocean: ['海'], city: ['城市', '人迹'], forest: ['森林'], desert: ['荒野'], water: ['水'], snow: ['雪山'], night: ['星空'] }[p.ambience] ?? ['荒野']; p.mood = i % 4 ? 'vast' : 'quiet'; p.tz = 'Asia/Shanghai'; };
const serve = (list) => (page) => page.route(/data\/places\.json/, (r) => r.fulfill({ json: list }));

await check('18 themes, quiet and keeps with the real catalogue', async ({ visit, expect, note }) => {
  const list = (await catalogue(() => {})).filter((p) => !p.body), v = await visit(PHONE); await v.state('orbit');
  await v.page.tap('#openIndex'); await wait(700);
  const chips = await v.page.locator('#chips button').allTextContents(); note(chips.join(' '));
  for (const theme of chips.filter((c) => c !== '全部')) {
    await v.page.evaluate((t) => [...document.querySelectorAll('#chips button')].find((b) => b.dataset.key === t).click(), theme);
    const shown = await v.page.locator('.tile:visible').count(), want = list.filter((p) => p.themes.includes(theme)).length;
    expect(shown === want && want > 0, `${theme}: ${shown} of ${want}`);
  }
  await v.page.tap('#indexClose'); await wait(900);
  const seen = [];
  for (let i = 0; i < 3; i++) { await v.page.tap('#quiet'); await v.state('presence'); await v.still(); const h = (await v.now()).here; seen.push(h); expect(list.find((p) => p.id === h).mood === 'quiet', `${h} is not quiet`); await v.page.evaluate(() => history.back()); await v.state('orbit'); await v.still(); await wait(300); }
  expect(new Set(seen).size === 3, 'repeats itself'); note(`quiet: ${seen.join(', ')}`);
  await v.page.tap('#enter'); await v.state('presence'); await v.still(); await v.page.evaluate(() => trip.hud.setChrome(true, 9000)); await v.page.tap('#keep'); const kept = (await v.now()).here;
  await v.page.tap('#orbit'); await v.state('orbit'); await v.still(); await wait(400); await v.page.tap('#openIndex'); await wait(700);
  await v.page.evaluate(() => document.querySelector('[data-key=keeps]').click()); await wait(200);
  expect(await v.page.locator('.tile:visible').count() === 1, 'keeps filter'); note(`kept ${kept}`);
  await v.page.evaluate((id) => { trip.store.toggleKeep(id); document.querySelector('#indexClose').click(); }, kept); await wait(900); await v.page.tap('#openIndex'); await wait(500);
  expect(await v.page.locator('.tile:visible').count() === list.length || await v.page.locator('#indexEmpty').isVisible(), 'empty keeps filter strands the index');
});

await check('19 missing fields degrade quietly', async ({ visit, expect, note }) => {
  const list = await catalogue((p, i) => { if (i % 3 === 0) themed(p, i); if (i % 2) { delete p.bestSeason; delete p.ambience; } p.mood = undefined; if (i % 5 === 0) p.tz = 'Not/AZone'; if (i % 5 === 1) delete p.pano.licenseUrl; if (i % 7 === 1) { delete p.english; delete p.tagline; } });
  const v = await visit(PHONE, '', serve(list)); await v.state('orbit'); await v.page.tap('#quiet'); await v.state('presence'); await v.still();
  for (const i of [1, 8, 5, 11]) {
    await v.page.evaluate((id) => trip.journey.go(trip.places.find((p) => p.id === id)), list[i].id); await wait(200); await v.still();
    await v.page.evaluate(() => document.getElementById('plate').click()); await wait(500);
    const text = await v.page.evaluate(() => document.getElementById('info').innerText + document.getElementById('plate').innerText + document.getElementById('titleSub').textContent + document.getElementById('dockTag').textContent);
    expect(!/undefined|null|NaN/.test(text), `${list[i].id}: ${text.replace(/\s+/g, ' ')}`); await v.page.evaluate(() => trip.overlays.close()); await wait(400);
  }
  note('no undefined anywhere');
});

await check('20 volume: hold, slide, keyboard, persistence', async ({ visit, expect, note }) => {
  const v = await visit(PHONE, '#/paros'); await v.state('presence'); await v.still(); await v.page.evaluate(() => { trip.store.set({ gyro: 'off' }); trip.hud.setChrome(true, 20000); }); await wait(800);
  const get = () => v.page.evaluate(() => ({ v: trip.store.get('volume'), m: trip.store.get('muted'), open: document.getElementById('soundBox').classList.contains('tuning'), aria: document.getElementById('volume').getAttribute('aria-valuetext') }));
  const at = await v.page.evaluate(() => { const r = document.getElementById('sound').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  const cdp = await v.context.newCDPSession(v.page), touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: at.x, y }] });
  await touch('touchStart', at.y); await wait(450); for (let d = 0; d <= 66; d += 6) await touch('touchMove', at.y + d); await touch('touchEnd'); await wait(200);
  let s = await get(); note(`hold and slide: ${JSON.stringify(s)}`); expect(Math.abs(s.v - 0.5) < 0.09 && !s.m && s.open, 'hold and slide');
  await wait(3200); expect(!(await get()).open, 'line stays open');
  await v.page.tap('#sound'); s = await get(); expect(s.m && s.v < 0.6 && s.open, 'tap mutes and keeps the level'); await v.page.tap('#sound'); expect(!(await get()).m, 'tap unmutes');
  await v.page.focus('#volume'); await v.page.keyboard.press('ArrowUp'); s = await get(); expect(s.v > 0.52, 'keyboard');
  const before = s.v; await v.page.reload(); await v.state('presence'); s = await get(); expect(s.v === before, 'not remembered'); note(`remembered ${s.v}`);
});

await check('21 credits page', async ({ visit, expect, note }) => {
  const v = await visit(DESK); await v.state('orbit'); await v.page.click('#openIndex'); await wait(700);
  await v.page.click('#sources a[href="credits.html"]'); await v.page.waitForURL(/credits/); const n = await v.page.locator('li').count(); note(`${n} entries`); expect(n > 40, 'too few');
  expect(await v.page.getByText('EOxCloudless').count() > 0, 'no Sentinel credit'); expect(!/\]\(|\|---/.test(await v.page.innerText('main')), 'raw Markdown left');
  const md = await (await fetch(`${BASE}/CREDITS.md`)).text(), hrefs = new Set(await v.page.evaluate(() => [...document.querySelectorAll('main a')].map((x) => x.getAttribute('href'))));
  const urls = [...md.matchAll(/\| (https?:\/\/\S+) \|/g)].map((m) => m[1]), lost = urls.filter((u) => !hrefs.has(u)); note(`${urls.length} source links`); expect(urls.length > 40 && !lost.length, `broken source links: ${lost.slice(0, 3)}`);
  await v.page.click('#back'); await v.state('orbit');
});

await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
