/* UniCalender service worker: cachea la interfaz para instalar como PWA.
   La API (/api/*) siempre va a red para no servir datos viejos. */
const VERSION = 'unicalender-v1.3.1';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './store-shared.js',
  './cloud.js',
  './cloud-adapter.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './icon-maskable-512.png',
  './apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // API: siempre red (datos en vivo).
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(fetch(req));
    return;
  }

  // Red primero y guardo la copia; si falla, uso la caché. Así una release
  // nueva se ve al recargar sin tener que borrar datos a mano.
  function deRed(req, clave) {
    return fetch(req).then((res) => {
      if (res && res.status === 200) {
        const copia = res.clone();
        caches.open(VERSION).then((cache) => cache.put(clave || req, copia));
      }
      return res;
    });
  }

  // Navegación: red primero, fallback a la app cacheada.
  if (req.mode === 'navigate') {
    event.respondWith(
      deRed(req, './index.html').catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Assets estáticos: red primero, caché solo como respaldo (offline).
  event.respondWith(
    deRed(req).catch(() => caches.match(req))
  );
});
