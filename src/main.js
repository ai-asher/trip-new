// Wiring. State lives in shell/journey.js, addresses in shell/router.js, what is on screen in shell/hud.js.
import { $, fileUrl, isTouch, reducedMotion, reveal, coords, localTime, isMoon, phrases, wait, within } from './shell/util.js';
import { store } from './shell/store.js';
import { fontsReady, resetNames, setName } from './shell/type.js';
import { createRouter, placeHash } from './shell/router.js';
import { createScenes, hasWebGL } from './shell/scenes.js';
import { createSound } from './shell/sound.js';
import { createJourney } from './shell/journey.js';
import { createItinerary } from './shell/itinerary.js';
import { createHud } from './shell/hud.js';
import { createOverlays } from './shell/overlay.js';
import { createIndex } from './shell/destinations.js';
import { createCard } from './shell/postcard.js';
import { createDrift } from './shell/drift.js';
import { openStill } from './shell/flat.js';
import { startPwa } from './shell/pwa.js';

const HOUR = 3600e3;
const TOUR = { first: 16e3, quiet: 90e3, every: 14e3 };
const params = new URLSearchParams(location.search);
const body = document.body;

// ── Cold open, before anything has loaded ─────────────
const started = performance.now();
const returning = Date.now() - store.get('seenAt') < 24 * HOUR || reducedMotion.matches;
store.set({ seenAt: Date.now() });
(function placeWordmark() {
  // Portrait: above the rising limb. Wide: in the dark to the left of it. It then travels home to the corner.
  const home = getComputedStyle($('mast')), wide = innerWidth > innerHeight;
  const w = document.querySelector('.wordmark').clientWidth || 84, h = (w * 990) / 1880;
  const scale = (wide ? Math.min(innerWidth * 0.19, 380) : Math.min(innerWidth * 0.5, 300)) / w;
  body.style.setProperty('--bs', scale.toFixed(3));
  body.style.setProperty('--bx', `${wide ? innerWidth * 0.018 : (innerWidth - w * scale) / 2 - parseFloat(home.left)}px`);
  body.style.setProperty('--by', `${innerHeight * (wide ? 0.44 : 0.24) - (h * scale) / 2 - parseFloat(home.top)}px`);
})();
requestAnimationFrame(() => requestAnimationFrame(() => body.classList.add('lit')));

main().catch((err) => {
  console.error(err);
  const w = $('whisper');
  w.replaceChildren('没有连上。', Object.assign(document.createElement('button'), { className: 'word strong', textContent: '再试一次', onclick: () => location.reload() }));
  w.style.pointerEvents = 'auto';
  w.classList.add('on');
});

async function getPlaces() {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(fileUrl('data/places.json'));
      if (!r.ok) throw new Error(`places.json ${r.status}`);
      const data = await r.json();
      return Array.isArray(data) ? data : data.places;
    } catch (e) { if (attempt === 2) throw e; await wait(800 * (attempt + 1)); }
  }
}

async function main() {
  const places = await getPlaces();
  const byId = new Map(places.map((p) => [p.id, p]));
  const itinerary = createItinerary(places);

  const cues = {}, cue = (name) => new Promise((r) => { cues[name] = r; });   // beats of the globe's opening shot

  // ── Assembly ────────────────────────────────────────
  let touchedAt = 0, pointers = 0, tourAt = performance.now();
  const touched = () => { touchedAt = performance.now(); };

  const scenes = createScenes(places, {
    onSelect: (p) => { touched(); if (journey.state !== 'orbit') return; if (p.id === journey.selected.id) travel(p); else choose(p); },
    onHover: (p, xy) => { hud.hover(p, xy); if (p && journey.state === 'orbit') scenes.glance(p); },
    onInteract: touched,
    onProgress: (v) => hud.setProgress(v),
    onView: (v) => sound.listener(v),
    onLost: rebuild,
    onCue: (name) => cues[name]?.(),
    sound: { volume: () => sound.volume(), muted: () => sound.muted() },
  });
  const sound = createSound(scenes.audio, scenes.live);
  const journey = createJourney({ places, scenes, sound });
  journey.gyro = { available: () => typeof scenes.live.pano?.enableGyro === 'function' };
  const hud = createHud({ journey, sound, nextOf: itinerary.after });
  const router = createRouter({
    has: (id) => byId.has(id),
    onRoute: (route) => { overlays.release(); drift.stop(); journey.go(route ? byId.get(route.id) : null, { view: route?.view }); },
    onOverlayGone: () => overlays.release(),
  });
  // The index covers the globe completely: once it is up there is nothing to draw underneath.
  let resting = 0;
  const restBehind = (name) => {
    clearTimeout(resting);
    if (journey.state !== 'orbit') return;
    if (name === 'index') resting = setTimeout(() => { if (journey.state === 'orbit') scenes.live.globe?.setActive(false); }, 900);
    else scenes.live.globe?.setActive(true);
  };
  const overlays = createOverlays({ router, onChange: (name) => { touched(); restBehind(name); hud.paint(); if (!name && journey.state === 'presence') hud.setChrome(true); } });
  const index = createIndex({ places: itinerary.listed, onPick: (p) => (journey.state === 'flat' ? still(p) : travel(p)) });
  const card = createCard({ getPano: () => scenes.live.pano, whisper: hud.whisper, linkFor: () => location.origin + location.pathname + placeHash(journey.here.id, scenes.live.pano?.getView?.()) });
  const drift = createDrift({ journey, scenes, hud, nextOf: itinerary.after, ...(params.has('driftUnit') && { unit: Number(params.get('driftUnit')) }) });

  overlays.define('info', { onOpen: fillInfo, onClose: () => clearInterval(infoClock) });
  overlays.define('card', { onOpen: () => card.open(journey.here) });
  overlays.define('drift', { onOpen: () => { for (const b of $('drift').querySelectorAll('[data-min]')) b.toggleAttribute('aria-current', Number(b.dataset.min) === store.get('driftMinutes')); } });
  overlays.define('index', { sheet: false, onOpen: index.open });

  // ── Where to? ───────────────────────────────────────
  /** Every deliberate departure goes through here: one place where scene, address and overlays move together. */
  function travel(place, options = {}) {
    overlays.release();
    if (!options.quiet) sound.setGentle(false);
    if (store.get('gyro') === 'on' && isTouch) scenes.live.pano?.enableGyro?.().then?.((ok) => hud.paintGyro(!!ok), () => {});
    journey.go(place, options);
    if (journey.goal === place) router.place(place.id, { replace: options.drift });
  }
  function home() { overlays.release(); drift.stop(); sound.setGentle(false); journey.go(null); router.orbit(); }
  function choose(place) {
    if (journey.state !== 'orbit') return;
    touched();
    journey.select(place, { user: true });
    clearTimeout(choose.timer);                 // warm only where the visitor settles, not every stop of a fast flick
    choose.timer = setTimeout(() => { if (journey.selected === place && journey.state === 'orbit') { scenes.glance(place); sound.preload(place); } }, 160);
  }
  const step = (d) => choose(itinerary.beside(journey.selected, d));
  function quiet() {
    touched();
    sound.setGentle(true);
    travel(itinerary.quiet(journey.here ?? journey.selected), { quiet: true, fast: true });
  }

  journey.on('failed', ({ offline }) => { router.orbit(); hud.whisper(offline ? '现在没有网络，先回到轨道' : '这次没能落下去，稍后再试试', 4800); });
  journey.on('state', ({ state, place, from }) => {
    if (state === 'presence') {
      hud.paintGyro($('gyro').getAttribute('aria-pressed') === 'true');
      remember();
      setTimeout(() => { if (journey.here === place && !drift.on && !navigator.connection?.saveData) { scenes.preload(itinerary.after(place)); sound.preload(itinerary.after(place)); } }, 5000);
    }
    if (state === 'ascending') frame();
    if (state === 'orbit') { tourAt = performance.now(); if (from !== 'boot') touched(); scenes.live.globe?.setVisited?.(Object.keys(store.get('visited')).filter((id) => byId.has(id))); }
  });
  journey.on('flat', () => flat());

  // ── Remembering where we were ───────────────────────
  function remember() { if (journey.state === 'presence') store.set({ last: { id: journey.here.id, view: scenes.live.pano?.getView?.() ?? null, at: Date.now() } }); }
  setInterval(() => { if (!document.hidden) remember(); }, 4000);
  addEventListener('pagehide', remember);
  document.addEventListener('visibilitychange', () => { remember(); sound.active(!document.hidden); });

  // ── Frame ───────────────────────────────────────────
  function frame() {
    const offset = !hud.wide() ? { x: 0, y: -0.3 } : hud.short() ? { x: 0.32, y: 0 } : { x: 0.28, y: -0.03 };
    scenes.live.globe?.setFocusOffset?.(offset);
  }
  let settle = 0;
  addEventListener('resize', () => {
    resetNames(); frame();
    // iOS reports the old size during rotation; ask again once it has turned.
    clearTimeout(settle);
    settle = setTimeout(() => { scenes.live.globe?.resize?.(); scenes.live.pano?.resize?.(); resetNames(); frame(); }, 260);
  }, { passive: true });
  addEventListener('pageshow', (e) => { if (e.persisted) dispatchEvent(new Event('resize')); });
  reducedMotion.addEventListener('change', () => scenes.live.pano?.setLife?.(reducedMotion.matches ? 0 : 1));
  const readyPano = () => scenes.pano().then((p) => { if (reducedMotion.matches) p.setLife?.(0); return p; });
  const readyGlobe = () => scenes.globe().then((g) => { frame(); g.setVisited?.(Object.keys(store.get('visited')).filter((id) => byId.has(id))); return g; });

  let rebuilt = 0;
  function rebuild(name) {
    if (++rebuilt > 3) return flat();
    if (name === 'pano') { readyPano().then(() => journey.here && journey.reopen(), flat); return; }
    if (journey.state === 'orbit') { scenes.setIntro('none'); readyGlobe().then((g) => { g.setActive(true); journey.select(journey.selected); }, flat); }
  }

  bind();
  startPwa(hud);

  // ── The idle tour: only for someone who is just watching ──
  setInterval(() => {
    const now = performance.now();
    const idle = touchedAt ? now - touchedAt > TOUR.quiet : now - tourAt > TOUR.first;
    if (journey.state !== 'orbit' || journey.moving || overlays.current || document.hidden || pointers || !idle || now - tourAt < TOUR.every) return;
    tourAt = now;
    journey.select(itinerary.beside(journey.selected, 1));
    scenes.glance(journey.selected);
  }, 1000);

  if (params.has('debug')) Object.assign(globalThis, { trip: { places, journey, scenes, store, drift, overlays, hud, router, tour: () => ({ touchedAt, tourAt, pointers }) } });

  // ── Start ───────────────────────────────────────────
  const route = router.start();
  const last = store.get('last');
  const resume = !route && last && byId.has(last.id) && Date.now() - last.at < 12 * HOUR ? last : null;
  journey.select(route ? byId.get(route.id) : itinerary.first(), { quiet: true });
  if (!hasWebGL()) return flat();

  if (route || resume) {
    // Someone sent this view, or left it open last night: go straight there. The globe is not needed yet.
    const at = route ?? resume;
    scenes.setIntro('none');
    readyPano();
    if (resume) router.place(at.id);
    journey.go(byId.get(at.id), { view: at.view, quick: !!resume, intro: resume ? 'fade' : undefined });
    sound.load();
    fontsReady(byId.get(at.id).name);
    return;
  }

  const film = returning ? 1100 : 3300;
  let skipFilm;
  const skipped = new Promise((r) => { skipFilm = r; });
  const skip = () => { scenes.live.globe?.skip?.(); skipFilm(); };
  addEventListener('pointerdown', skip, { once: true }); addEventListener('keydown', skip, { once: true });
  scenes.setIntro(returning ? 'short' : 'full');
  const slow = setTimeout(() => hud.whisper('信号有些远，正在靠近', 8000), 9000);
  // The dot of the i is a place seen from orbit: it falls into the word as the sun clears the limb.
  const sunrise = cue('sunrise'), settled = cue('settled');
  const after = (ms) => wait(Math.max(200, ms - (performance.now() - started)));
  sunrise.then(() => body.classList.add('landed'));
  let globe;
  try { globe = await scenes.globeReady().then(readyGlobe); } catch (e) { console.error(e); clearTimeout(slow); return flat(); }
  clearTimeout(slow);
  if (globe.setFocusOffset) within(globe.focus(journey.selected.id), 9000, 'focus').catch(() => {});   // the shot ends on this place
  const cued = !!globe.skip;                      // a globe without cues gets the same rhythm from the clock
  await Promise.race([skipped, cued ? Promise.race([sunrise, wait(3000)]) : after(film - 1000)]);
  body.classList.add('landed');
  await Promise.race([skipped, cued ? Promise.race([settled, wait(4000)]) : wait(returning ? 300 : 1000)]);
  await fontsReady(journey.selected.name + journey.selected.tagline, 1200);
  removeEventListener('pointerdown', skip); removeEventListener('keydown', skip);
  journey.begin();
  readyPano().then(() => scenes.glance(journey.selected), () => {});
  sound.load();

  // ── Functions that need everything above ────────────
  function flat() {
    if (journey.state !== 'flat') { if (journey.state !== 'boot') console.warn('[shell] falling back to the plain index'); journey.fail(); return; }
    if (flat.done) return;
    flat.done = true;
    $('index').hidden = false;
    index.open();
    const note = Object.assign(document.createElement('p'), { className: 'hush flat-note', textContent: '这台设备打不开三维画面，照片和故事都在这里。' });
    $('index').querySelector('header').append(note);
    $('index').inert = false;
    $('index').classList.add('open');
    $('hud').inert = true;
    const r = parseRoute(); if (r) still(r);
  }
  function parseRoute() { const m = /^#\/([a-z0-9-]+)/.exec(location.hash); return m && byId.get(m[1]); }
  function still(p) {
    store.markVisited(p.id);
    history.replaceState(history.state, '', placeHash(p.id));
    openStill(p, creditNodes, () => { history.replaceState(history.state, '', location.pathname + location.search); index.open(); });
  }

  // ── Info sheet ──────────────────────────────────────
  function creditNodes(p) {
    const a = (href, textContent) => (href ? Object.assign(document.createElement('a'), { href, textContent, target: '_blank', rel: 'noopener' }) : textContent);
    return ['摄影　', a(p.pano.source, p.pano.credit), '，', a(p.pano.licenseUrl, p.pano.license)];
  }
  function fillInfo() {
    const p = journey.here;
    setName($('infoName'), p.name, () => ({ max: hud.wide() ? (hud.short() ? 28 : 42) : 30, min: 22, width: Math.min(innerWidth - 48, 540) }));
    $('infoEn').replaceChildren(...phrases(p.english, coords(p)));
    $('infoStory').textContent = p.story ?? '';
    const moon = isMoon(p);
    $('infoSeason').textContent = p.bestSeason ?? '';
    $('infoNote').hidden = moon;               // nothing moves there
    $('infoSeasonLabel').textContent = moon ? '拍摄于' : '最好的季节';
    $('infoSeason').parentElement.hidden = !p.bestSeason;
    $('infoCredit').replaceChildren(...creditNodes(p));
    const tick = () => { const t = localTime(p); $('infoClock').hidden = !t && !moon; $('infoClockLabel').textContent = moon ? '离地球' : t?.label ?? '当地此刻'; $('infoTime').textContent = moon ? '约 38 万公里' : t ? `${t.part} ${t.time}` : ''; };
    tick();
    infoClock = setInterval(tick, 5000);
    reveal([...$('info').querySelector('.sheet-body').children], { y: 14, step: 45, duration: 600, delay: 60 });
  }

  // ── Input ───────────────────────────────────────────
  function bind() {
    $('prev').onclick = () => step(-1);
    $('next').onclick = () => step(1);
    $('enter').onclick = () => travel(journey.selected);
    $('random').onclick = () => choose(itinerary.random(journey.selected));
    $('quiet').onclick = quiet;
    $('openIndex').onclick = () => overlays.open('index');
    $('openDrift').onclick = () => overlays.open('drift');
    $('indexClose').onclick = () => overlays.close();
    $('orbit').onclick = home;
    $('onward').onclick = () => travel(itinerary.after(journey.here));
    $('plate').onclick = () => { hud.setChrome(true); overlays.open('info'); };
    $('share').onclick = () => overlays.open('card');
    $('pure').onclick = () => hud.setPure(true);
    $('keep').onclick = keep;
    $('gyro').onclick = () => gyro($('gyro').getAttribute('aria-pressed') !== 'true');
    $('askYes').onclick = () => { $('ask').hidden = true; gyro(true); };
    $('askNo').onclick = () => { $('ask').hidden = true; store.set({ gyro: 'off' }); };
    $('driftHere').onclick = () => { overlays.close(); drift.start(store.get('driftMinutes')); };
    for (const b of $('drift').querySelectorAll('[data-min]')) b.onclick = () => { const first = itinerary.random(journey.selected); if (journey.state === 'orbit') { overlays.release(); drift.start(Number(b.dataset.min), first); router.place(first.id); } };

    // The nameplate is the handle of the choice: flick it to change place, tap it to go there.
    const plate = $('dockPlate');
    let grab = null;
    plate.addEventListener('pointerdown', (e) => { grab = { x: e.clientX, y: e.clientY, id: e.pointerId }; plate.setPointerCapture?.(e.pointerId); });
    plate.addEventListener('pointerup', (e) => {
      if (!grab || grab.id !== e.pointerId) return;
      const dx = e.clientX - grab.x, dy = e.clientY - grab.y;
      grab = null;
      if (Math.abs(dx) > 34 && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
      else if (Math.hypot(dx, dy) < 8) travel(journey.selected);
    });
    plate.addEventListener('pointercancel', () => { grab = null; });

    // Any touch during a flight finishes it. The tap that began it does not count, nor its double-click echo.
    let flyingSince = 0;
    journey.on('state', ({ from }) => { if (['orbit', 'presence', 'boot'].includes(from)) flyingSince = performance.now(); });
    const hurry = () => { if (journey.moving && performance.now() - flyingSince > 450) journey.skip(); };

    addEventListener('pointerdown', () => { pointers++; touched(); sound.unlock(); hurry(); }, { capture: true, passive: true });
    for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => { pointers = Math.max(0, pointers - 1); touched(); sound.unlock(); }, { capture: true, passive: true });
    addEventListener('touchend', sound.unlock, { capture: true, passive: true });
    addEventListener('pointermove', touched, { passive: true });
    addEventListener('wheel', touched, { passive: true });
    addEventListener('contextmenu', (e) => { if (e.target.id !== 'cardImage' && isTouch) e.preventDefault(); });
    // Pinch belongs to the view, not to the page.
    addEventListener('gesturestart', (e) => e.preventDefault());

    addEventListener('keydown', (e) => {
      touched(); sound.unlock();
      if (e.metaKey || e.ctrlKey || e.altKey || overlays.current || e.repeat && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (journey.moving) return hurry();
      const onButton = e.target.closest?.('button, a') && (e.key === 'Enter' || e.key === ' ');
      if (onButton) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (journey.state === 'orbit') {
        const act = { ArrowRight: () => step(1), ArrowLeft: () => step(-1), Enter: () => travel(journey.selected), ' ': () => travel(journey.selected), r: () => $('random').click(), i: () => overlays.open('index'), m: () => $('sound').click() }[key];
        if (act) { e.preventDefault(); act(); }
      } else if (journey.state === 'presence') {
        if (key === 'Tab') return hud.setPure(false), hud.setChrome(true, 8000);
        if (key === 'Escape') return hud.pure ? (hud.setPure(false), hud.setChrome(true)) : home();
        const act = { n: () => $('onward').click(), i: () => $('plate').click(), h: keep, s: () => $('share').click(), m: () => $('sound').click(), f: () => hud.setPure(!hud.pure) }[key];
        if (act) { e.preventDefault(); act(); }
      }
    });
    addEventListener('focusin', () => { if (journey.state === 'presence' && document.querySelector('#hud :focus-visible')) hud.setChrome(true, 8000); });
  }

  function keep() {
    const on = store.toggleKeep(journey.here.id);
    hud.paintKeep(journey.here);
    if (on) { navigator.vibrate?.(8); $('keep').querySelector('svg').animate([{ transform: 'scale(.8)' }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.22,.7,.2,1)' }); }
  }
  async function gyro(on) {
    const pano = scenes.live.pano;
    let ok = false;
    if (on) ok = await Promise.resolve(pano?.enableGyro?.()).catch(() => false); else pano?.disableGyro?.();
    hud.paintGyro(!!ok);
    store.set({ gyro: on && ok ? 'on' : 'off' });
    if (on && !ok) hud.whisper('没有拿到转动权限，用手指拖动也一样');
  }
}
let infoClock = 0;
