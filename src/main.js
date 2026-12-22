// Orchestrator: owns mode transitions and the DOM HUD. The two scenes are black boxes (see CONTRACT.md).
import { createGlobe } from './globe.js';

const $ = (id) => document.getElementById(id);
const body = document.body;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const isTouch = matchMedia('(pointer: coarse)').matches;
const TOUR_INTERVAL = 9000;
const TOUR_PAUSE_AFTER_INPUT = 24000;

let places = [];
let globe, pano, ambience;
let index = 0;            // focused place
let mode = 'boot';        // boot | orbit | dive | arrive | ground | ascend
let busy = false;
let muted = false;
let tourTimer = 0;
let quietTimer = 0;

const setMode = (m) => { mode = m; body.dataset.mode = m; };
const veil = async (on, ms = 0) => { body.dataset.veil = on ? 'on' : 'off'; if (ms) await wait(ms); };
const place = () => places[index];
const indexOf = (id) => places.findIndex((p) => p.id === id);

// ── Boot ──────────────────────────────────────────────
init().catch((err) => {
  console.error(err);
  document.querySelector('.boot-line').textContent = '加载失败，请刷新重试';
});

async function init() {
  places = await fetch('data/places.json').then((r) => r.json());
  const fromHash = indexOf(location.hash.replace(/^#\/?/, ''));
  index = fromHash >= 0 ? fromHash : Math.floor(Math.random() * places.length);

  let ready;
  const painted = new Promise((r) => { ready = r; });
  globe = await createGlobe($('globe'), places, {
    onSelect: (p) => land(indexOf(p.id)),
    onHover: showHover,
    onReady: ready,
  });
  await Promise.race([painted, wait(4000)]);

  renderDock(false);
  setMode('orbit');
  globe.focus(place().id, { duration: 2600 });
  scheduleTour();
  bind();

  // The panorama scene is not needed for first paint: load it while the visitor takes in the globe.
  const [panoMod, audioMod] = await Promise.all([import('./pano.js'), import('./audio.js')]);
  pano = panoMod.createPano($('pano'));
  ambience = audioMod.createAmbience();
  pano.setActive?.(false);
  pano.onLoadProgress?.(showProgress);
  if (fromHash >= 0) land(fromHash);
}

// ── Orbit ─────────────────────────────────────────────
function renderDock(animate = true) {
  const p = place();
  const el = document.querySelector('.dock-body');
  const fill = () => {
    $('dockMeta').textContent = `${p.country} · ${p.region}`;
    $('dockName').textContent = p.name;
    $('dockTag').textContent = p.tagline;
    el.classList.remove('swap');
  };
  if (!animate) return fill();
  el.classList.add('swap');
  setTimeout(fill, 380);
}

function focusIndex(i, { user = false } = {}) {
  if (mode !== 'orbit' || busy) return;
  index = (i + places.length) % places.length;
  renderDock();
  globe.focus(place().id);
  // Only warm the panorama for a place the visitor chose: the idle tour must not burn mobile data.
  if (user) pano?.preload(place()).catch(() => {});
  scheduleTour(user ? TOUR_PAUSE_AFTER_INPUT : TOUR_INTERVAL);
}

function scheduleTour(delay = TOUR_INTERVAL) {
  clearTimeout(tourTimer);
  tourTimer = setTimeout(() => {
    if (mode === 'orbit' && !busy && !document.hidden) focusIndex(index + 1);
    else scheduleTour();
  }, delay);
}

function showHover(p, xy) {
  const el = $('hover');
  if (!p || mode !== 'orbit' || isTouch) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = '';
  el.append(p.name, Object.assign(document.createElement('small'), { textContent: p.country }));
  el.style.transform = `translate(${Math.round(xy.x)}px, ${Math.round(xy.y - 12)}px)`;
}

function randomIndex() {
  if (places.length < 2) return index;
  let i;
  do { i = Math.floor(Math.random() * places.length); } while (i === index);
  return i;
}

// ── Orbit → ground ────────────────────────────────────
async function land(i) {
  if (busy || mode !== 'orbit' || i < 0 || !pano) return;
  busy = true;
  clearTimeout(tourTimer);
  $('hover').hidden = true;
  if (i !== index) { index = i; renderDock(false); }
  const p = place();

  ambience.unlock?.();
  renderStory(p);
  const warmed = pano.preload(p).catch(() => {});
  setMode('dive');
  await globe.dive(p.id);
  await Promise.race([warmed, wait(2500)]);
  try {
    await arrive(p);
    globe.setActive(false);
    busy = false;
  } catch (err) {
    console.error(err);
    await recover(p);
  }
}

// A panorama that fails to load must never strand the visitor on a white screen.
async function recover(p) {
  ambience.stop();
  await veil(true, 300);
  await pano.close().catch(() => {});
  pano.setActive?.(false);
  globe.setActive(true);
  setMode('ascend');
  renderDock(false);
  veil(false);
  await globe.ascend(p.id);
  history.replaceState(null, '', location.pathname);
  setMode('orbit');
  busy = false;
  scheduleTour(TOUR_PAUSE_AFTER_INPUT);
}

async function arrive(p) {
  await veil(true, 60);
  pano.setActive?.(true);
  setMode('arrive');
  const opened = pano.open(p, { intro: p.pano.partial ? 'fade' : 'planet' });
  if (!muted) ambience.start(p.ambience);
  await wait(420);
  veil(false);
  await opened;
  history.replaceState(null, '', `#/${p.id}`);
  setMode('ground');
  body.classList.remove('quiet');
  // Warm the onward place while the visitor looks around.
  pano.preload(places[(index + 1) % places.length]).catch(() => {});
}

function renderStory(p) {
  $('stMeta').textContent = `${p.country} · ${p.region}`;
  $('stName').textContent = p.name;
  $('stEn').textContent = p.english;
  $('stText').textContent = p.story;
  $('stSeason').textContent = p.bestSeason;
  $('onwardName').textContent = places[(index + 1) % places.length].name;
  const c = $('credit');
  c.textContent = `© ${p.pano.credit} · ${p.pano.license}`;
  c.href = p.pano.source;
  $('hint').textContent = isTouch ? '拖动环视 · 双指缩放' : '拖动环视 · 滚轮缩放';
  $('hint').hidden = false;
}

// ── Ground → ground ───────────────────────────────────
async function onward() {
  if (busy || mode !== 'ground') return;
  busy = true;
  index = (index + 1) % places.length;
  const p = place();
  const warmed = pano.preload(p).catch(() => {});
  setMode('arrive');
  await veil(true, 720);
  await pano.close();
  renderStory(p);
  await Promise.race([warmed, wait(2500)]);
  try {
    await arrive(p);
    busy = false;
  } catch (err) {
    console.error(err);
    await recover(p);
  }
}

// ── Ground → orbit ────────────────────────────────────
async function leave() {
  if (busy || mode !== 'ground') return;
  busy = true;
  const p = place();
  ambience.stop();
  setMode('arrive');
  await veil(true, 720);
  await pano.close();
  pano.setActive?.(false);
  globe.setActive(true);
  setMode('ascend');
  renderDock(false);
  veil(false);
  await globe.ascend(p.id);
  history.replaceState(null, '', location.pathname);
  setMode('orbit');
  busy = false;
  scheduleTour(TOUR_PAUSE_AFTER_INPUT);
}

// ── Wiring ────────────────────────────────────────────
function bind() {
  $('prev').onclick = () => focusIndex(index - 1, { user: true });
  $('next').onclick = () => focusIndex(index + 1, { user: true });
  $('random').onclick = () => focusIndex(randomIndex(), { user: true });
  $('enter').onclick = () => land(index);
  $('back').onclick = leave;
  $('onward').onclick = onward;

  $('sound').onclick = () => {
    muted = !muted;
    $('sound').setAttribute('aria-pressed', String(!muted));
    ambience.setMuted(muted);
    if (!muted && mode === 'ground') ambience.start(place().ambience);
  };

  if (isTouch && 'DeviceOrientationEvent' in window) {
    $('gyro').hidden = false;
    $('gyro').onclick = async () => {
      const on = $('gyro').getAttribute('aria-pressed') !== 'true';
      const ok = on ? await pano.enableGyro() : (pano.disableGyro?.(), false);
      $('gyro').setAttribute('aria-pressed', String(Boolean(ok)));
    };
  }

  // Any touch on the globe pauses the auto tour.
  $('globe').addEventListener('pointerdown', () => scheduleTour(TOUR_PAUSE_AFTER_INPUT), { passive: true });

  // While the visitor is looking around, text gets out of the way of the view.
  $('pano').addEventListener('pointerdown', () => {
    clearTimeout(quietTimer);
    body.classList.add('quiet');
    $('hint').hidden = true;
  }, { passive: true });
  addEventListener('pointerup', () => {
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => body.classList.remove('quiet'), 3200);
  }, { passive: true });

  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (mode === 'orbit') {
      if (e.key === 'ArrowRight') focusIndex(index + 1, { user: true });
      else if (e.key === 'ArrowLeft') focusIndex(index - 1, { user: true });
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); land(index); }
      else if (e.key === 'r' || e.key === 'R') focusIndex(randomIndex(), { user: true });
    } else if (mode === 'ground') {
      if (e.key === 'Escape') leave();
      else if (e.key === 'n' || e.key === 'N') onward();
    }
  });

  addEventListener('resize', () => { globe.resize?.(); pano?.resize?.(); }, { passive: true });
}

function showProgress(v) {
  const bar = $('progress');
  const f = typeof v === 'number' ? v : v?.progress ?? v?.loaded / v?.total;
  if (!(f >= 0) || f >= 1) { bar.classList.remove('on'); return; }
  bar.classList.add('on');
  bar.firstElementChild.style.transform = `scaleX(${f.toFixed(3)})`;
}
