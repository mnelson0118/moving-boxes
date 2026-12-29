// Network first, so updates arrive; the saved copy is used when there's no signal.
const C = 'boxes-v1';
const FILES = ['./', 'index.html', 'store.js', 'firebase-config.js', 'manifest.json', 'firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-database-compat.js', 'qrcode.js', 'jsQR.js', 'jspdf.umd.min.js', 'barlow-400.woff2', 'barlow-500.woff2', 'barlow-600.woff2', 'barlow-700.woff2', 'barlowc-600.woff2', 'barlowc-700.woff2', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C && x.startsWith('boxes-')).map(x => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(C), saved = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (!saved) return net;
    return Promise.race([net, new Promise((_, no) => setTimeout(no, 3000))]).catch(() => saved);
  })());
});
