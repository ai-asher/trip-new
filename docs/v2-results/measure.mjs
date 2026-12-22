import { chromium } from 'playwright';
const out = process.argv[2];
const browser = await chromium.launch({ executablePath: process.env.EXE, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const res = {};
const fpsProbe = () => new Promise((res) => { let n = 0, t = performance.now(), worst = 0, last = t; const f = (now) => { n++; worst = Math.max(worst, now - last); last = now; if (now - t > 3000) res({ fps: Math.round(n / 3), worst: Math.round(worst) }); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
for (const [name, opts] of [['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }], ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }]]) {
  const ctx = await browser.newContext({ ...opts, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  let bytes = 0, reqs = 0; cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; reqs++; });
  const state = (s) => page.waitForFunction((x) => x.split('|').includes(document.body.dataset.state), s, { timeout: 60000 });
  const r = res[name] = {};
  const t0 = Date.now();
  await page.goto('http://localhost:8810/');
  await state('orbit'); r.orbitMs = Date.now() - t0; r.orbitBytes = bytes; r.orbitReqs = reqs;
  await page.waitForTimeout(6000); r.idle6sBytes = bytes;
  r.orbitFps = await page.evaluate(fpsProbe);
  const t1 = Date.now(); await page.locator('#enter').click();
  await state('presence'); r.firstClickToGroundMs = Date.now() - t1; r.groundBytes = bytes;
  r.groundFps = await page.evaluate(fpsProbe);
  await page.waitForTimeout(8000); r.ground8sBytes = bytes;
  // repeat visit: back to orbit, land again
  await page.goBack(); await state('orbit'); await page.waitForTimeout(1500);
  await page.locator('#next').click(); await page.waitForTimeout(1500);
  const t3 = Date.now(); await page.locator('#enter').click(); await state('presence'); r.repeatClickToGroundMs = Date.now() - t3;
  r.heapMB = Math.round((await page.evaluate(() => performance.memory?.usedJSHeapSize || 0)) / 1e6);
  r.totalBytes = bytes; r.errors = errors;
  await ctx.close();
}
console.log(JSON.stringify(res, null, 1));
await browser.close();
