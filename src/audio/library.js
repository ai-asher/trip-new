// Recordings: what exists, fetching, decoding, and a bounded store of decoded audio.

const ROOT = new URL('../../', import.meta.url);
/** Data files carry a content hash in the import map; without a map the plain URL works. */
function dataUrl(path) {
  try { return import.meta.resolve(new URL(path, ROOT).href); } catch { return new URL(path, ROOT).href; }
}

export function createLibrary({ budget }) {
  let book = null, bookReady = null;
  const decoded = new Map();                 // url -> AudioBuffer, least recently used first
  const pending = new Map();                 // url -> { promise, abort, keep }
  let used = 0;
  const size = (b) => b.length * b.numberOfChannels * 4;

  function open() {
    return (bookReady ??= fetch(dataUrl('data/sound.json')).then((r) => {
      if (!r.ok) throw new Error(`sound.json ${r.status}`);
      return r.json();
    }).then((j) => (book = j), (err) => { bookReady = null; throw err; }));
  }

  const url = (item) => new URL(`${item.src}?v=${item.v}`, ROOT).href;

  function trim(pinned) {
    for (const [key, buffer] of decoded) {
      if (used <= budget) return;
      if (pinned?.has(key)) continue;
      decoded.delete(key);
      used -= size(buffer);
    }
  }

  /** Decoded audio for a library item (or its short `head`). Decoding happens on the browser's own thread. */
  function get(ctx, item, { priority = 'auto' } = {}) {
    const key = url(item), hit = decoded.get(key);
    if (hit) { decoded.delete(key); decoded.set(key, hit); return Promise.resolve(hit); }
    const running = pending.get(key);
    if (running) return running.promise;
    const abort = new AbortController();
    const promise = (async () => {
      const r = await fetch(key, { signal: abort.signal, priority });
      if (!r.ok) throw new Error(`${item.src} ${r.status}`);
      const buffer = await ctx.decodeAudioData(await r.arrayBuffer());
      decoded.set(key, buffer);
      used += size(buffer);
      trim(library.pinned);
      return buffer;
    })().finally(() => pending.delete(key));
    promise.catch(() => {});
    pending.set(key, { promise, abort });
    return promise;
  }

  const library = {
    open, get, url,
    pinned: new Set(),
    get book() { return book; },
    item: (name) => book?.library[name],
    /** Everything a design needs, most important first. */
    files(design) {
      const names = [design.bed?.file, ...(design.sources ?? []).map((s) => s.file)].filter(Boolean);
      return [...new Set(names)].map((n) => book.library[n]).filter(Boolean);
    },
    /** Stop downloads nobody needs any more. */
    abandon(keepUrls) { for (const [key, p] of pending) if (!keepUrls.has(key)) p.abort.abort(); },
    stats: () => ({ files: decoded.size, bytes: used, pending: pending.size }),
    clear() { library.abandon(new Set()); decoded.clear(); used = 0; },
  };
  return library;
}
