// Keeps the app opening without a signal. Each release is saved as one complete set, so old and new files never mix:
// a new version downloads in the background and is used the next time the app opens.
// Never sees or stores data: requests to Google are left alone. Only touches caches named ohm-*.
const CACHE = 'ohm-dcc15e74f7'; // stamped by `npm run build`
const FILES = ['./', 'app.css', 'app.js', 'api.js', 'core.js', 'splits.js', 'cats.js', 'share.js', 'manifest.webmanifest', 'fonts/bricolage.woff2', 'icons/icon-192.png', 'icons/icon-180.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('ohm-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(hit => hit || fetch(e.request)));
});
