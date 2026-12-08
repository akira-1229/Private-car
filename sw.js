// Network-first cache for the app shell so the app opens offline.
// Spreadsheet requests (other origins) are never cached here; the app keeps its own copy.
// __BUILD__ is replaced on every deploy, so each release gets a fresh cache
const CACHE = 'carapp-__BUILD__';
const SHELL = [
  './', 'index.html', 'style.css', 'manifest.webmanifest',
  'js/app.js', 'js/car.js', 'js/body.js', 'js/model.js', 'js/interior.js', 'js/mirror.js', 'js/detail.js', 'js/emblem.js', 'js/garage.js', 'js/wheel.js', 'js/sheet.js', 'js/demo.js',
  'vendor/three.module.min.js', 'vendor/three.core.min.js', 'vendor/OrbitControls.js', 'vendor/RoomEnvironment.js',
  'vendor/utils/BufferGeometryUtils.js',
  'icons/icon-180.png', 'icons/icon-192.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/version.json')) return; // always straight from the network
  // revalidate with the server every time (cheap 304s), fall back to the cache when offline
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' })
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
