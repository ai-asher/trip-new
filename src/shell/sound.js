// Sound follows the journey. Whatever was asked for last is what plays, even if the module arrives late.
import { store } from './store.js';

const QUIET_VOLUME = 0.6;

export function createSound(getAudio, live) {
  let wanted = null;                // the last scene request, replayed when the module lands
  let gentle = false;
  const legacy = (a) => !a.arrive;

  const volume = () => store.get('volume') * (gentle ? QUIET_VOLUME : 1);
  function request(fn) {
    wanted = fn;
    const a = live.audio;
    if (a) try { fn(a); } catch (e) { console.warn('[sound]', e); }
  }

  return {
    volume, muted: () => store.get('muted'),
    load: () => getAudio().then((a) => { try { wanted?.(a); } catch (e) { console.warn('[sound]', e); } }, (e) => console.warn('[sound] unavailable', e)),
    unlock() { try { live.audio?.unlock?.(); } catch (e) { console.warn('[sound]', e); } },
    orbit: () => request((a) => (legacy(a) ? a.stop() : a.enterOrbit?.())),
    descend: (ms, place) => request((a) => a.descend?.(ms, place)),
    arrive: (p) => request((a) => (legacy(a) ? a.start(p.ambience) : a.arrive(p))),
    hop: (p) => request((a) => (legacy(a) ? a.start(p.ambience) : (a.hop ?? a.arrive)(p))),
    leave: () => request((a) => (legacy(a) ? a.stop() : a.leave?.())),
    listener: (v) => live.audio?.setListener?.(v),
    preload: (p) => live.audio?.preload?.(p),
    active: (on) => live.audio?.setActive?.(on),
    setGentle(on) { if (on !== gentle) { gentle = on; live.audio?.setVolume?.(volume()); } },
    /** What the visitor sets is what plays: touching the slider ends the softer level of 安静一会儿. */
    setVolume(v, commit) {
      gentle = false;
      if (commit) store.set({ volume: v });
      live.audio?.setVolume?.(v);
    },
    level: () => volume(),
    setMuted(on) {
      store.set({ muted: on });
      const a = live.audio;
      if (!a) return;
      a.setMuted?.(on);
      if (!on) { a.unlock?.(); wanted?.(a); }
    },
  };
}
