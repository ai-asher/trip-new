// Service worker registration and connectivity. On localhost it stays off (add ?sw to test it) so edits show at once.
export function startPwa({ whisper }) {
  addEventListener('offline', () => whisper('网络断开了，去过的地方还能再看'));
  addEventListener('online', () => whisper('网络回来了'));
  const local = /^(localhost|127\.|0\.0\.0\.0|192\.168\.|10\.)/.test(location.hostname);
  if (!('serviceWorker' in navigator) || (local && !new URLSearchParams(location.search).has('sw'))) return;
  const register = () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
    .then((reg) => document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); }))
    .catch((e) => console.warn('[pwa]', e));
  if (document.readyState === 'complete') register(); else addEventListener('load', register, { once: true });
}
