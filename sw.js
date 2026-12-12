const CACHE_NAME = 'charizard-h5-v9';

const PRECACHE_URLS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './storage.js',
  './features.js',
  './gbuffer-processor.js',
  './gbuffer-worker.js',
  './depth-worker.js',
  './single-card-generator.js',
  './parallax-renderer.js',
  './relight-card.js',
  './cards.json',
  './manifest.json',
  './assets/gbuffer_2x2.webp',
  './assets/rainy-umbrella/L1.webp',
  './assets/rainy-umbrella/L2.webp',
  './assets/rainy-umbrella/L3.webp',
  './assets/rainy-umbrella/thumb.webp',
  './assets/icon-192.png',
  './assets/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;

  const isStaticAsset = url.pathname.includes('/assets/');

  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then(
        (cached) =>
          cached ||
          fetch(req).then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
            }
            return res;
          })
      )
    );
    return;
  }

  // Network-first for HTML/JS/CSS/JSON so updates arrive promptly when online
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached;
          if (req.mode === 'navigate') return caches.match('./index.html');
          return Response.error();
        })
      )
  );
});
