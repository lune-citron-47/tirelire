// Garde l'app (jamais tes données) pour qu'elle s'ouvre sans réseau.
// Change VERSION à chaque mise à jour de l'app.
const VERSION = 'tirelire-15';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'card.js', 'dessin.js', 'vault.js', 'logic.js', 'manifest.webmanifest', 'titres.woff2', 'icon-180.png', 'icon-512.png'];

self.addEventListener('install', (e) => {
  self.skipWaiting(); // la mise à jour sert dès la prochaine ouverture
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
