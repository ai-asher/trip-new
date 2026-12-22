// The postcard: the current view, 4:5, with name, coordinates and date set in the site's own type.
import { $, coords, isMoon } from './util.js';
import { setLines } from './type.js';

const W = 1200, H = 1500, M = 84;
const FAMILY = '"Trip Latin", "Trip Song", "Songti SC", serif';

const image = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

async function photograph(pano, place) {
  if (pano?.capture) {
    try { return await pano.capture({ width: W, height: H }); } catch (e) { console.warn('[postcard] capture failed, using the thumbnail', e); }
  }
  return image(place.thumb);
}

export async function makePostcard(pano, place) {
  const [shot] = await Promise.all([photograph(pano, place), document.fonts.load(`300 80px "Trip Song"`, place.name), document.fonts.load(`500 30px "Trip Song"`, place.country)]);
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = c.getContext('2d');
  const k = Math.max(W / shot.width, H / shot.height), w = shot.width * k, h = shot.height * k;
  g.drawImage(shot, (W - w) / 2, (H - h) / 2, w, h);
  shot.close?.();

  // Shade only under the type, eased so no band shows.
  const shade = g.createLinearGradient(0, H * 0.52, 0, H);
  for (let i = 0; i <= 10; i++) shade.addColorStop(i / 10, `rgba(4,7,13,${(0.8 * Math.pow(i / 10, 1.7)).toFixed(3)})`);
  g.fillStyle = shade;
  g.fillRect(0, H * 0.52, W, H * 0.48);

  const { lines, size } = setLines(place.name, { max: 112, min: 64, width: W - M * 2 });
  const spaced = (px) => { if ('letterSpacing' in g) g.letterSpacing = `${px}px`; };
  g.textBaseline = 'alphabetic';
  let y = H - M - 26;

  // The licence of the photograph asks for its author's name wherever it travels.
  g.fillStyle = 'rgba(244,241,234,.6)'; g.font = `400 21px ${FAMILY}`; spaced(0.4);
  const credit = `${place.pano.credit} / ${place.pano.license}`;
  let small = credit;
  while (g.measureText(small).width > W - M * 2 - 240) small = small.slice(0, -2);
  g.fillText(small === credit ? small : `${small.trimEnd()}…`, M, H - M + 26);

  const now = new Date();
  g.fillStyle = 'rgba(244,241,234,.86)'; g.font = `500 31px ${FAMILY}`; spaced(1.6);
  g.fillText(`${place.country}　${coords(place)}　${isMoon(place) ? '1972.12' : `${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}`}`, M, y - 14);
  y -= 74;
  g.fillStyle = '#f4f1ea'; g.font = `300 ${size}px ${FAMILY}`; spaced(size * 0.04);
  for (const line of [...lines].reverse()) { g.fillText(line, M, y); y -= size * 1.18; }
  spaced(0);

  // Wordmark, bottom right.
  const s = 0.058;
  g.save();
  g.translate(W - M - 1880 * s, H - M + 26);
  g.scale(s, s);
  for (const p of document.querySelectorAll('.wordmark path')) g.fill(new Path2D(p.getAttribute('d')));
  g.fillStyle = '#ffcf8a'; g.beginPath(); g.arc(1210, -598, 54, 0, 7); g.fill();
  g.restore();

  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('postcard encoding failed'))), 'image/jpeg', 0.92));
}

export function createCard({ getPano, linkFor, whisper }) {
  let place = null, blob = null, url = null, job = 0;
  const file = () => new File([blob], `trip-${place.id}.jpg`, { type: 'image/jpeg' });
  const inWeChat = /MicroMessenger/i.test(navigator.userAgent);

  $('cardSend').onclick = async () => {
    try { await navigator.share({ files: [file()], title: place.name, text: `${place.name} ${linkFor()}` }); }
    catch (e) { if (e.name !== 'AbortError') whisper('没能打开分享，可以先保存图片'); }
  };
  $('cardSave').onclick = () => {
    if (inWeChat) return whisper('长按图片，保存到相册');
    Object.assign(document.createElement('a'), { href: url, download: `trip-${place.id}.jpg` }).click();
    whisper('明信片已保存');
  };
  $('cardCopy').onclick = async () => {
    const link = linkFor();
    try { await navigator.clipboard.writeText(link); } catch {
      const t = Object.assign(document.createElement('textarea'), { value: link });
      t.style.cssText = 'position:fixed;opacity:0';
      $('card').append(t); t.select();
      const ok = document.execCommand('copy'); t.remove();
      if (!ok) return whisper('这个浏览器不让复制，请从地址栏分享');
    }
    whisper('链接已复制');
  };

  return {
    async open(p) {
      const mine = ++job;
      place = p; blob = null;
      const img = $('cardImage');
      img.classList.remove('on');
      $('cardSend').hidden = true;
      $('cardSave').disabled = true;
      $('cardHint').textContent = '链接会看向同一个方向。';
      try {
        const made = await makePostcard(getPano(), p);
        if (mine !== job) return;
        blob = made;
        if (url) URL.revokeObjectURL(url);
        img.src = url = URL.createObjectURL(blob);
        await img.decode().catch(() => {});
        img.classList.add('on');
        $('cardSave').disabled = false;
        $('cardSend').hidden = !navigator.canShare?.({ files: [file()] });
        if (inWeChat) $('cardHint').textContent = '长按图片可以保存或转发。';
      } catch (e) {
        console.warn('[postcard]', e);
        if (mine === job) $('cardHint').textContent = '这张没有拍成，链接还是可以分享的。';
      }
    },
  };
}
