// 인터넷이 되면 항상 최신 파일을, 안 되면 저장해 둔 파일을 씁니다.
const CACHE = 'battle-reverse-v6';
const FILES = ['./', 'index.html', 'style.css', 'engine.js', 'net.js', 'stats.js', 'app.js', 'worker.js', 'jua.woff2', 'manifest.webmanifest', 'icons/180.png', 'icons/192.png', 'icons/512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('battle-reverse-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const net = fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) cache.put(e.request, r.clone()); return r; });
    net.catch(() => {});
    const saved = await cache.match(e.request, { ignoreSearch: true });
    if (!saved) return net;
    const slow = new Promise(r => setTimeout(r, 2500, saved));
    return Promise.race([net.catch(() => saved), slow]);
  })());
});
