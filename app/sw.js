// Keeps Pardus working with no connection: the whole app is client-side, so once cached it runs anywhere.
const VERSION = '__VERSION__';
const SHELL = [
  './', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest',
  'film.js', 'ui.js', 'store.js', 'night.js', 'pipeline.js', 'darkroom.js',
  'camera.js', 'studio.js', 'studio.css', 'layers.js', 'stickers.js', 'looks.js',
  'engine/model.js', 'engine/gl.js', 'engine/spectral.js', 'engine/stocks.js', 'engine/develop.js',
  'brand/mark.js', 'brand/pmark.js', 'brand/intro.js', 'brand/panther.js', 'brand/latent.js',
  'fonts/jost-latin.woff2', 'samples/sample.jpg',
  'icons/pardus.svg', 'icons/squircle.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png',
];
self.addEventListener('install', e => { e.waitUntil(caches.open('pardus-' + VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== 'pardus-' + VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// network first (so updates from the laptop land immediately), cache when offline
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open('pardus-' + VERSION).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
