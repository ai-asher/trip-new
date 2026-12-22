// Everything on screen that is not a scene: the orbit nameplate, the arrival title, the controls that come when
// the visitor reaches for them and leave when they look, pure view, and the small one-line messages.
import { $, isTouch, reveal, coords, localTime, clamp, phrases } from './util.js';
import { setName, resetNames } from './type.js';
import { store } from './store.js';
import { createVolume } from './volume.js';

const TITLE_MS = 4200;
const REST_MS = 4000;
const TAP = { px: 10, ms: 320 };

export function createHud({ journey, sound, nextOf }) {
  const body = document.body;
  const wide = () => innerWidth > 720 || (innerWidth > innerHeight && innerWidth >= 560);
  const short = () => innerHeight <= 500;

  // ── What is showing ─────────────────────────────────
  const has = (c) => body.classList.contains(c);
  const blocks = [
    [[$('dock'), $('ways')], () => journey.state === 'orbit'],
    [[$('plate')], () => journey.state === 'presence' && !has('titled') && !has('pure')],
    [[$('tools')], () => body.dataset.chrome === 'on'],
    [[$('soundBox')], () => journey.state === 'orbit' || body.dataset.chrome === 'on'],
    [[$('title')], () => has('titled')],
  ].flatMap(([els, when]) => els.map((el) => ({ el, when, on: false, timer: 0 })));
  function paint() {
    for (const b of blocks) {
      const want = !has('covered') && b.when();
      if (want === b.on) continue;
      b.on = want;
      clearTimeout(b.timer);
      if (want) { b.el.hidden = false; void b.el.offsetWidth; b.el.classList.add('on'); }
      else { b.el.classList.remove('on'); b.timer = setTimeout(() => { b.el.hidden = true; }, b.el.id === 'title' ? 1300 : 720); }
    }
  }
  for (const b of blocks) b.el.hidden = true;

  // ── Orbit nameplate ─────────────────────────────────
  const dockType = () => (wide()
    ? { max: short() ? 38 : clamp(innerWidth * 0.062, 52, 104), min: short() ? 26 : 40, width: innerWidth * (short() ? 0.5 : 0.46) }
    : { max: clamp(innerWidth * 0.128, 40, 54), min: 30, width: innerWidth - 44 });
  const titleType = () => (wide()
    ? { max: short() ? 38 : clamp(innerWidth * 0.058, 48, 96), min: short() ? 26 : 38, width: innerWidth * 0.52 }
    : { max: clamp(innerWidth * 0.12, 38, 50), min: 28, width: innerWidth - 44 });

  function showSelected(p, animate) {
    setName($('dockName'), p.name, dockType);
    $('dockWhere').textContent = `${p.country}　${coords(p)}`;
    $('dockTag').textContent = p.tagline ?? '';
    $('dockPlate').dataset.id = p.id;
    if (animate) reveal([$('dockName'), $('dockWhere'), $('dockTag')], { y: 8, step: 50, duration: 480 });
  }
  journey.on('select', ({ place, quiet }) => showSelected(place, !quiet && journey.state === 'orbit'));

  // ── Presence ────────────────────────────────────────
  let restTimer = 0, titleTimer = 0, clockTimer = 0, asked = false, holdMoves = 0;

  function setChrome(on, ms = REST_MS) {
    clearTimeout(restTimer);
    if (journey.state !== 'presence' || body.classList.contains('pure')) on = false;
    body.dataset.chrome = on ? 'on' : 'off';
    paint();
    if (on) restTimer = setTimeout(rest, ms);
  }
  function rest() {
    const busy = document.querySelector('#tools:hover, #plate:hover, #hud :focus-visible') && !isTouch || $('soundBox').classList.contains('tuning');
    if (busy || !$('ask').hidden) return void (restTimer = setTimeout(rest, 1200));
    setChrome(false);
    if (isTouch && !store.get('hinted') && (asked || !canGyro()) && !body.classList.contains('covered')) { store.set({ hinted: true }); whisper('轻点画面，按钮就回来'); }
  }
  function endTitle() { clearTimeout(titleTimer); body.classList.remove('titled'); paint(); }

  function tickClock() {
    const p = journey.here;
    if (!p) return;
    const t = localTime(p);
    $('plateSub').textContent = t ? `${p.country}　${t.part} ${t.time}` : p.country;
  }

  function dressPlace(p) {
    setName($('titleName'), p.name, titleType);
    $('titleSub').replaceChildren(...phrases(p.country, p.english));
    $('plateName').textContent = p.name;
    $('plate').setAttribute('aria-label', `${p.name}，关于这里`);
    paintKeep(p);
    const next = nextOf(p);
    $('onward').dataset.tip = `下一站　${next.name}`;
    $('onward').setAttribute('aria-label', `下一站，${next.name}`);
  }
  function paintKeep(p) { $('keep').setAttribute('aria-pressed', String(store.isKept(p.id))); $('keep').dataset.tip = store.isKept(p.id) ? '已收藏' : '收藏'; }

  journey.on('state', ({ state, place, quick, to }) => {
    clearTimeout(clockTimer);
    endTitle();
    if (to) dressPlace(to);
    $('hover').hidden = true;
    if (state !== 'presence') { setChrome(false); if (!body.classList.contains('drifting')) setPure(false); $('ask').hidden = true; }
    paint();
    if (state === 'orbit') {
      $('hud').append($('soundBox'));
      reveal([$('dockName'), $('dockWhere'), $('dockTag'), document.querySelector('.dive'), $('ways')], { y: 14, step: 90, duration: 900, delay: 80 });
    }
    if (state !== 'presence') return;
    $('soundSlot').append($('soundBox'));
    dressPlace(place);
    tickClock();
    clockTimer = setInterval(tickClock, 15000);
    if (body.classList.contains('drifting')) return title(place);
    if (quick) return setChrome(true, 6000);
    title(place);
    setChrome(true, TITLE_MS);
    if (canGyro() && store.get('gyro') === null && !asked) setTimeout(offerGyro, TITLE_MS + 500);
  });

  function title() {
    body.classList.add('titled');
    paint();
    resetNames();
    reveal([$('titleName'), $('titleSub')], { y: 18, step: 160, duration: 1300 });
    titleTimer = setTimeout(endTitle, TITLE_MS);
  }

  // Looking and reaching. A drag is looking: text leaves at once and stays away. A tap or a mouse move is reaching.
  const down = new Map();
  let dragging = false;
  const stage = $('pano');
  stage.addEventListener('pointerdown', (e) => { down.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp, chrome: body.dataset.chrome === 'on' }); dragging = down.size > 1; }, true);
  addEventListener('pointermove', (e) => {
    const from = down.get(e.pointerId);
    if (from) {
      if (!dragging && Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP.px) dragging = true;
      if (dragging) { endTitle(); setChrome(false); }
    } else if (e.pointerType === 'mouse' && e.timeStamp > holdMoves && journey.state === 'presence' && Math.abs(e.movementX) + Math.abs(e.movementY) > 1
      && !body.classList.contains('drifting')) setChrome(true);
  }, { passive: true });
  function up(e) {
    const from = down.get(e.pointerId);
    if (!from) return;
    down.delete(e.pointerId);
    const tap = !dragging && e.type === 'pointerup' && e.timeStamp - from.t < TAP.ms;
    if (dragging) holdMoves = e.timeStamp + 700;
    if (!down.size) dragging = false;
    if (!tap || journey.state !== 'presence') return;
    if (body.classList.contains('pure')) { setPure(false); return setChrome(true); }
    endTitle();
    setChrome(e.pointerType === 'mouse' ? true : !from.chrome);
  }
  addEventListener('pointerup', up, { passive: true });
  addEventListener('pointercancel', up, { passive: true });
  stage.addEventListener('wheel', () => { endTitle(); }, { passive: true, capture: true });

  // ── Pure view ───────────────────────────────────────
  function setPure(on) {
    if (on === body.classList.contains('pure')) return;
    body.classList.toggle('pure', on);
    paint();
    if (on) { endTitle(); setChrome(false); $('ask').hidden = true; document.activeElement?.blur?.(); }
    fullscreen(on);
  }
  function fullscreen(on) {
    const el = document.documentElement;
    try {
      if (on && !document.fullscreenElement) (el.requestFullscreen?.({ navigationUI: 'hide' }) ?? el.webkitRequestFullscreen?.())?.catch?.(() => {});
      else if (!on && (document.fullscreenElement || document.webkitFullscreenElement)) (document.exitFullscreen?.() ?? document.webkitExitFullscreen?.())?.catch?.(() => {});
    } catch { /* not allowed here: pure view works without it */ }
  }
  const leftFullscreen = () => { if (!document.fullscreenElement && !document.webkitFullscreenElement) { setPure(false); body.dispatchEvent(new Event('leftfullscreen')); } };
  document.addEventListener('fullscreenchange', leftFullscreen);
  document.addEventListener('webkitfullscreenchange', leftFullscreen);

  // ── Gyro ────────────────────────────────────────────
  const canGyro = () => isTouch && 'DeviceOrientationEvent' in window && !!journey.gyro?.available();
  function offerGyro() {
    if (journey.state !== 'presence' || body.classList.contains('drifting') || body.classList.contains('pure') || body.classList.contains('covered')) return;
    asked = true;
    $('ask').hidden = false;
    setChrome(true);
    reveal([...$('ask').children], { step: 80 });
    setTimeout(() => { $('ask').hidden = true; }, 14000);
  }
  function paintGyro(on) {
    $('gyro').hidden = !canGyro();
    $('gyro').setAttribute('aria-pressed', String(on));
  }

  const volume = createVolume({ sound });

  // ── Messages and waiting ────────────────────────────
  let whisperTimer = 0;
  function whisper(text, ms = 3200) {
    const el = $('whisper');
    clearTimeout(whisperTimer);
    el.textContent = text;
    el.classList.add('on');
    whisperTimer = setTimeout(() => el.classList.remove('on'), ms);
  }
  let waiting = false, progress = 0;
  function paintLine() {
    $('hairline').classList.toggle('on', waiting);
    $('hairline').firstElementChild.style.transform = `scaleX(${Math.max(0.04, progress).toFixed(3)})`;
  }
  journey.on('waiting', (on) => { waiting = on; if (!on) progress = 0; paintLine(); });
  journey.on('veil', (on) => { body.classList.toggle('veiled', !!on); if (on) body.classList.toggle('dark', on === 'dark'); });

  function hover(place, xy) {
    const el = $('hover');
    if (!place || !xy || isTouch || journey.state !== 'orbit' || place.id === journey.selected.id) { el.hidden = true; return; }
    el.hidden = false;
    el.replaceChildren(place.name, Object.assign(document.createElement('small'), { textContent: place.country }));
    const flip = xy.x > innerWidth - 220;
    el.style.transform = `translate(${Math.round(xy.x)}px, ${Math.round(xy.y - 12)}px)${flip ? ' translateX(calc(-100% - 18px))' : ''}`;
  }

  return {
    whisper, hover, paint, setChrome, setPure, paintKeep, paintGyro, showSelected, wide, short,
    refreshNames: resetNames,
    closeVolume: volume.close,
    setProgress(v) { const f = typeof v === 'number' ? v : v?.progress ?? v?.loaded / v?.total; if (f >= 0) { progress = f; if (waiting) paintLine(); } },
    get chrome() { return body.dataset.chrome === 'on'; },
    get pure() { return body.classList.contains('pure'); },
  };
}
