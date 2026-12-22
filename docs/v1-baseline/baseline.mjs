import { chromium } from 'playwright';
const out = process.argv[2];
const browser = await chromium.launch({ executablePath: process.env.EXE, args: ['--headless=new', '--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const res = {};
for (const [name, opts] of [['desktop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }], ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }]]) {
  const ctx = await browser.newContext({ ...opts, recordVideo: name === 'desktop' ? { dir: out, size: { width: 1440, height: 900 } } : undefined });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  let bytes = 0, reqs = 0; cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; reqs++; });
  const waitMode = (m) => page.waitForFunction((m) => document.body.dataset.mode === m, m, { timeout: 60000 });
  const r = res[name] = {};
  const t0 = Date.now();
  await page.goto('http://localhost:8810/');
  await waitMode('orbit'); r.orbitMs = Date.now() - t0; r.orbitBytes = bytes; r.orbitReqs = reqs;
  await page.waitForTimeout(6000); r.idle6sBytes = bytes;
  // wait until the enter button actually works
  const t1 = Date.now(); await page.locator('#enter').click();
  await waitMode('dive'); const t2 = Date.now();
  await waitMode('ground'); r.diveToGroundMs = Date.now() - t2; r.clickToDiveMs = t2 - t1; r.groundBytes = bytes;
  r.fps = await page.evaluate(() => new Promise(res => { let n = 0, t = performance.now(), worst = 0, last = t; const f = (now) => { n++; worst = Math.max(worst, now - last); last = now; if (now - t > 3000) res({ fps: Math.round(n / 3), worstMs: Math.round(worst) }); else requestAnimationFrame(f); }; requestAnimationFrame(f); }));
  await page.waitForTimeout(8000); r.ground8sBytes = bytes;
  r.heapMB = Math.round((await page.evaluate(() => performance.memory?.usedJSHeapSize || 0)) / 1e6);
  await ctx.close();
}
console.log(JSON.stringify(res, null, 1));
await browser.close();
