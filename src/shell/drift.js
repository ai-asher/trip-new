// Drift: leave it running. Slow pan, a new place every few minutes, the screen kept awake, nothing on top of the view.
import { $ } from './util.js';
import { store } from './store.js';

export function createDrift({ journey, scenes, hud, nextOf, unit = 60000 }) {
  let on = false, timer = 0, lock = null, startedAt = 0;

  async function wake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } }
  document.addEventListener('visibilitychange', () => { if (on && !document.hidden) wake(); });

  function pan(active) { scenes.live.pano?.setAutoPan?.(active); }
  function schedule() {
    clearTimeout(timer);
    const next = nextOf(journey.here);
    // Warm the next place late: minutes ahead of need would be wasted if they stop, seconds would show.
    timer = setTimeout(async function hopWhenSeen() {
      if (document.hidden) { timer = setTimeout(hopWhenSeen, 2000); return; }
      await scenes.preload(next);
      if (on && journey.state === 'presence') journey.go(next, { drift: true });
    }, Math.max(200, store.get('driftMinutes') * unit - 8000));
  }

  journey.on('state', ({ state }) => {
    if (!on) return;
    if (state === 'presence') { pan(true); schedule(); } else clearTimeout(timer);
    if (state === 'orbit' || state === 'flat') stop();
  });

  function start(minutes, first) {
    store.set({ driftMinutes: minutes });
    on = true; startedAt = performance.now();
    document.body.classList.add('drifting');
    hud.setPure(true);
    wake();
    if (journey.state === 'presence') { hud.setPure(true); pan(true); schedule(); }
    else journey.go(first, { drift: true });
  }
  function stop() {
    if (!on) return;
    on = false;
    clearTimeout(timer);
    pan(false);
    lock?.release?.().catch(() => {}); lock = null;
    document.body.classList.remove('drifting');
    hud.setPure(false);
    hud.setChrome(true);
  }

  // Any deliberate touch or key ends it. A bumped mouse does not.
  const end = (e) => { if (on && performance.now() - startedAt > 800) { if (e.type === 'keydown' || journey.state === 'presence') stop(); } };
  $('pano').addEventListener('pointerup', end, true);
  addEventListener('keydown', end);
  document.body.addEventListener('leftfullscreen', () => { if (on && performance.now() - startedAt > 1500) stop(); });

  return { start, stop, get on() { return on; } };
}
