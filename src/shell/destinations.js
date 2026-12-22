// The index: every place, by feeling. Also the whole site when there is no WebGL.
import { $, reveal, isMoon } from './util.js';
import { store } from './store.js';

const THEMES = ['雪山', '水', '海', '星空', '城市', '荒野', '森林', '水下', '人迹'];

export function createIndex({ places, onPick }) {
  let filter = 'all', built = false;
  const tiles = new Map();
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

  function build() {
    if (built) return;
    built = true;
    for (const p of places) {
      const img = el('img', { loading: 'lazy', decoding: 'async', alt: '', width: 640, height: 400 });
      img.onload = () => img.classList.add('on');
      img.src = p.thumb;
      const small = el('small');
      const button = el('button', { className: 'tile', onclick: () => onPick(p) }, el('figure', {}, img), el('b', { textContent: p.name }), small);
      const li = el('li', {}, button);
      tiles.set(p.id, { li, small, button, p });
      $('tiles').append(li);
    }
  }

  const known = (p) => !isMoon(p) || store.isVisited(p.id);      // the Moon is listed once it has been found
  const matches = (p) => known(p) && (filter === 'all' || (filter === 'keeps' ? store.isKept(p.id) : filter === 'visited' ? store.isVisited(p.id) : p.themes?.includes(filter)));

  function chips() {
    const present = THEMES.filter((t) => places.some((p) => p.themes?.includes(t)));
    const seen = places.filter((p) => store.isVisited(p.id)).length, kept = places.filter((p) => store.isKept(p.id)).length;
    const list = [['all', '全部'], ...present.map((t) => [t, t]), ...(kept || filter === 'keeps' ? [['keeps', '收藏', kept]] : []), ...(seen ? [['visited', '走过', seen]] : [])];
    $('chips').hidden = list.length < 2;       // a catalogue without themes, nothing kept or visited: no filter to offer
    if (!list.some(([key]) => key === filter)) filter = 'all';
    $('chips').replaceChildren(...list.map(([key, label, count]) => {
      const b = el('button', { className: 'word', textContent: label, onclick: () => { filter = key; paint(true); b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); } });
      b.dataset.key = key;
      if (count) b.append(el('sup', { textContent: count }));
      return b;
    }));
  }

  function paint(animate) {
    for (const b of $('chips').children) b.setAttribute('aria-pressed', String(b.dataset.key === filter));
    let shown = [];
    for (const { li, small, button, p } of tiles.values()) {
      const on = matches(p);
      li.hidden = !on;
      if (on) shown.push(li);
      const seen = store.isVisited(p.id), kept = store.isKept(p.id);
      small.replaceChildren(p.country);
      if (seen) small.append(el('i'));
      if (kept) small.insertAdjacentHTML('beforeend', '<svg aria-hidden="true"><use href="#i-keep"/></svg>');
      button.setAttribute('aria-label', `${p.name}，${p.country}${seen ? '，走过' : ''}${kept ? '，已收藏' : ''}`);
    }
    $('indexEmpty').hidden = shown.length > 0;
    $('indexEmpty').textContent = filter === 'keeps' ? '还没有收藏。在一个地方点一下心形，它就会留在这里。' : '这里还空着。';
    if (animate) { $('index').scrollTop = 0; reveal(shown.slice(0, 16), { y: 14, step: 28, duration: 560 }); }
  }

  return { open() { build(); chips(); paint(true); } };
}
