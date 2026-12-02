const CACHE = 'sss-v9';
const TILES = 'ssstiles';     // map pictures seen before, so the map works offshore
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './disclaimer.js',
  './manifest.json',
  './js/app.js',
  './js/geo.js',
  './js/net.js',
  './js/bathy.js',
  './js/marine.js',
  './js/surfcast.js',
  './js/surfmodel.js',
  './js/guidance.js',
  './js/mapview.js',
  './js/profile.js',
  './js/estuary.js',
  './vendor/leaflet/leaflet.js',
  './vendor/leaflet/leaflet.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './Sea-Swell-Surf%20Users%20Manual.pdf',     // so the manual opens offshore with no signal
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    // cache: 'reload' skips the browser's HTTP cache so a new version never installs stale files.
    caches.open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      // Only this app's old versions: the other apps on this site keep theirs in the same
      // store, and this app's downloaded data ('sssdata', 'ssstiles') must survive updates.
      Promise.all(keys.filter((k) => k.startsWith('sss-v') && k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  // Map pictures: cached ones first (they rarely change), then the network.
  if (url.hostname === 'server.arcgisonline.com' && url.pathname.includes('/tile/')) {
    event.respondWith(caches.open(TILES).then((cache) => cache.match(event.request).then((hit) => hit ||
      fetch(event.request).then((resp) => {
        if (resp.ok) cache.put(event.request, resp.clone());
        return resp;
      }))));
    return;
  }
  if (url.origin !== self.location.origin) return;   // forecasts: the app keeps its own cache
  // The app's own files: cache first so it opens with no signal; bump CACHE to ship updates.
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => cached || fetch(event.request).then((resp) => {
      if (resp.ok) { const copy = resp.clone(); caches.open(CACHE).then((cache) => cache.put(event.request, copy)); }
      return resp;
    }))
  );
});
