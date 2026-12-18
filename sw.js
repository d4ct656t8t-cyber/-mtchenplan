/* Ämtchenplan – Service Worker: macht die App offline nutzbar.
   Bei einem Update die Versionsnummer erhöhen. */
var CACHE = 'aemtchenplan-v2.0.1';
var FILES = [
  './', './index.html', './styles.css', './logic.js', './store.js', './sync.js', './app.js',
  './manifest.webmanifest', './test.html', './tests.js',
  './icons/apple-touch-icon.png', './icons/icon-192.png', './icons/icon-512.png'
];

// Beim Installieren alle Dateien frisch vom Server holen (nicht aus dem Browser-Zwischenspeicher),
// damit nie alte und neue Dateien gemischt werden.
self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(FILES.map(function (f) { return new Request(f, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

// Zuerst aus dem Netz (so ist immer die neuste Version da), bei fehlendem Netz aus dem Cache.
// Anfragen an andere Adressen (GitHub-API, Daten für die Handys) laufen direkt übers Netz.
self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  if (new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(new Promise(function (resolve) {
    var done = false;
    function fromCache() {
      if (done) return;
      done = true;
      resolve(caches.match(req, { ignoreSearch: true }).then(function (hit) {
        return hit || (req.mode === 'navigate' ? caches.match('./index.html') : fetch(req));
      }));
    }
    var timer = setTimeout(fromCache, 4000);   // schlechtes WLAN: nach 4 s aus dem Cache
    fetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      if (!done) { done = true; clearTimeout(timer); resolve(res); }
    }, function () { clearTimeout(timer); fromCache(); });
  }));
});
