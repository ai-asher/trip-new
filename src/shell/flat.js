// Without WebGL the index is the site: each place opens as its photograph in a long strip you can push sideways.
import { $, coords, framing } from './util.js';
import { setName } from './type.js';

export function openStill(place, creditNode, onClose) {
  $('still')?.remove();
  const el = Object.assign(document.createElement('section'), { id: 'still', tabIndex: -1 });
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', place.name);
  el.innerHTML = `<div class="strip"><div><img alt=""></div></div><button class="icon" aria-label="回到目的地"><svg><use href="#i-close"/></svg></button>
    <div class="text"><h2 class="display"></h2><p class="where"></p><p class="story"></p><p class="fine"></p></div>`;
  const img = el.querySelector('img'), strip = el.querySelector('.strip');
  img.src = place.pano.preview;
  img.onload = () => {
    strip.scrollLeft = ((framing(place) ?? place.pano).yaw / 360) * img.clientWidth - strip.clientWidth / 2;
    if (img.src.endsWith(place.pano.preview)) { const full = new Image(); full.src = place.pano.src; full.decode().then(() => { const at = strip.scrollLeft; img.src = full.src; strip.scrollLeft = at; }).catch(() => {}); }
  };
  setName(el.querySelector('.display'), place.name, () => ({ max: 40, min: 26, width: Math.min(innerWidth - 48, 600) }));
  el.querySelector('.where').textContent = `${place.country}　${coords(place)}`;
  el.querySelector('.story').textContent = place.story;
  el.querySelector('.fine').append(...creditNode(place));
  const close = () => { el.remove(); removeEventListener('keydown', key, true); onClose(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
  addEventListener('keydown', key, true);
  el.querySelector('button').onclick = close;
  document.body.append(el);
  el.focus({ preventScroll: true });
  return close;
}
