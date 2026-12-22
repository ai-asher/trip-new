// Network cache (compressed blobs only, small LRU) and off-thread decoding.

const STRIP_BYTES = 4 << 20;
const MAX_FULL = 3;       // places whose 4096 px blob is kept
const MAX_PREVIEW = 16;
const MAX_READY = 3;      // previews kept decoded, about 8 MB each

export function createLoader() {
  const cache = new Map(); // url -> { promise, blob, ctrl, kind, progress, listeners }
  let worker = null, workerDead = false, seq = 0;
  const pending = new Map();

  async function download(entry, url, priority) {
    const run = async () => {
      const res = await fetch(url, { signal: entry.ctrl.signal, priority });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      const total = Number(res.headers.get('content-length')) || 0;
      if (!res.body || !total) return res.blob();
      const reader = res.body.getReader();
      const parts = [];
      let got = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        got += value.length;
        entry.progress = Math.min(got / total, 1);
        entry.listeners.forEach((fn) => fn(entry.progress));
      }
      return new Blob(parts, { type: res.headers.get('content-type') || 'image/webp' });
    };
    try {
      return await run();
    } catch (err) {
      if (err.name === 'AbortError') throw err;
      await new Promise((r) => setTimeout(r, 600)); // one retry: mobile networks drop requests
      return run();
    }
  }

  /** kind: 'preview' | 'src' | 'hi' */
  function get(url, kind, { priority = 'auto', onProgress } = {}) {
    let e = cache.get(url);
    if (!e) {
      e = { ctrl: new AbortController(), kind, progress: 0, blob: null, listeners: new Set() };
      e.promise = download(e, url, priority).then(
        (blob) => { e.blob = blob; e.progress = 1; e.listeners.clear(); return blob; },
        (err) => { if (cache.get(url) === e) cache.delete(url); throw err; },
      );
      e.promise.catch(() => {});
    } else {
      cache.delete(url); // refresh LRU position
    }
    cache.set(url, e);
    if (onProgress) { onProgress(e.progress); if (!e.blob) e.listeners.add(onProgress); }
    trim();
    return e.promise;
  }

  function trim() {
    for (const [kind, max] of [['src', MAX_FULL], ['preview', MAX_PREVIEW], ['hi', 1], ['mask', 8]]) {
      const urls = [...cache].filter(([, e]) => e.kind === kind && e.blob).map(([u]) => u);
      while (urls.length > max) cache.delete(urls.shift());
    }
  }

  /** Abort these downloads if they are still running; finished ones stay cached. */
  function cancel(urls) {
    for (const url of urls) {
      const e = cache.get(url);
      if (e && !e.blob) { cache.delete(url); e.ctrl.abort(); }
    }
  }

  /** Abort unfinished heavy downloads except the given urls. */
  function cancelExcept(keep) {
    for (const [url, e] of cache) {
      if (e.kind !== 'preview' && !e.blob && !keep.includes(url)) { cache.delete(url); e.ctrl.abort(); }
    }
  }

  function getWorker() {
    if (worker || workerDead) return worker;
    try {
      worker = new Worker(new URL('./decode-worker.js', import.meta.url));
      worker.onmessage = ({ data }) => {
        const p = pending.get(data.id);
        pending.delete(data.id);
        if (!p) data.strips?.forEach((s) => s.close());
        else if (data.error) p.reject(new Error(data.error));
        else p.resolve(data);
      };
      worker.onerror = () => {
        workerDead = true; worker?.terminate(); worker = null;
        pending.forEach((p) => p.reject(new Error('decode worker failed')));
        pending.clear();
      };
    } catch { workerDead = true; }
    return worker;
  }

  /** -> { width, height, rows, strips: ImageBitmap[] | [HTMLImageElement] } */
  async function decode(blob, { thumb } = {}) {
    const w = getWorker();
    if (w) {
      try {
        return await new Promise((resolve, reject) => {
          const id = ++seq;
          pending.set(id, { resolve, reject });
          w.postMessage({ id, blob, stripBytes: STRIP_BYTES, thumb });
        });
      } catch { /* fall through to the main thread */ }
    }
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      let red = null;
      if (thumb) {
        const cv = Object.assign(document.createElement('canvas'), { width: thumb[0], height: thumb[1] }), c = cv.getContext('2d');
        c.drawImage(img, 0, 0, ...thumb);
        red = Uint8Array.from({ length: thumb[0] * thumb[1] }, ((d) => (_, i) => d[i * 4])(c.getImageData(0, 0, ...thumb).data));
      }
      return { width: img.naturalWidth, height: img.naturalHeight, rows: img.naturalHeight, strips: [img], red };
    } finally { URL.revokeObjectURL(url); }
  }

  // Pictures decoded ahead of time (previews of places being considered), waiting to be taken once.
  const ready = new Map(); // url -> Promise<decoded>
  const drop = (url) => { ready.get(url)?.then((d) => d.strips.forEach((b) => b.close?.()), () => {}); ready.delete(url); };
  /** Fetch and decode ahead. Resolves when decoded; the pixels wait for `takeDecoded`. */
  function decodeAhead(url, kind) {
    let p = ready.get(url);
    if (!p) {
      p = get(url, kind).then((blob) => decode(blob));
      p.catch(() => { if (ready.get(url) === p) ready.delete(url); });
    }
    ready.delete(url); ready.set(url, p);
    while (ready.size > MAX_READY) drop(ready.keys().next().value);
    return p;
  }
  /** Hand over a picture decoded ahead, or null. The caller owns its strips. */
  function takeDecoded(url) {
    const p = ready.get(url) ?? null;
    ready.delete(url);
    return p;
  }

  function dispose() {
    [...ready.keys()].forEach(drop);
    cancelExcept([]);
    cache.clear();
    worker?.terminate();
    worker = null;
    pending.forEach((p) => p.reject(new Error('disposed')));
    pending.clear();
  }

  return { get, cancel, cancelExcept, decode, decodeAhead, takeDecoded, dispose };
}
