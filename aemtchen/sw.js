/* Ämtchenplan – Service Worker: macht die App offline nutzbar.
   Bei einem Update die Versionsnummer erhöhen, dann holt das iPad die neuen Dateien. */
var CACHE = 'aemtchenplan-v2.0.0';
var FILES = [
  './', './index.html', './styles.css', './logic.js', './store.js', './sync.js', './app.js',
  './manifest.webmanifest', './test.html', './tests.js',
  './icons/apple-touch-icon.png', './icons/icon-192.png', './icons/icon-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Zuerst aus dem Cache (funktioniert offline), sonst aus dem Netz.
// Anfragen an andere Adressen (GitHub-API, Daten für die Handys) laufen immer direkt übers Netz.
self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  if (new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(function (hit) {
    return hit || fetch(e.request).catch(function () {
      if (e.request.mode === 'navigate') return caches.match('./index.html');
    });
  }));
});
