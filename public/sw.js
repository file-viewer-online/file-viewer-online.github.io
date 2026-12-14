const SHELL_CACHE = 'fvo-shell-v27';
const ASSETS_CACHE = 'fvo-assets-v27';
const MAX_CACHED_ASSETS = 200;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      cache.addAll(['./favicon.svg', './manifest.webmanifest']).catch(() => {})
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== ASSETS_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > maxEntries) {
    await Promise.all(keys.slice(0, keys.length - maxEntries).map((k) => cache.delete(k)));
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (url.origin !== self.location.origin) return;
  if (request.headers.has('range')) return;

  // Navigation requests: always try fresh network first so index.html matches live chunk hashes
  if (request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('/index.html')) {
    event.respondWith(
      fetch(new Request(request, { cache: 'no-cache' }))
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || Response.error()))
    );
    return;
  }

  // Immutable hashed assets & local WASM/PDF decoders: cache-first, never cache HTML error pages
  if (
    url.pathname.includes('/assets/') ||
    url.pathname.includes('/draco/') ||
    url.pathname.includes('/pdf/') ||
    url.pathname.includes('/libarchive/') ||
    url.pathname.includes('/libav/')
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((res) => {
          const ct = res.headers.get('content-type') || '';
          if (res.status === 200 && res.type === 'basic' && !ct.includes('text/html')) {
            const copy = res.clone();
            caches
              .open(ASSETS_CACHE)
              .then((cache) => cache.put(request, copy))
              .then(() => trimCache(ASSETS_CACHE, MAX_CACHED_ASSETS))
              .catch(() => {});
          }
          return res;
        });
      })
    );
    return;
  }

  // Other same-origin static files: network-first with cache fallback
  event.respondWith(
    fetch(request)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
        }
        return res;
      })
      .catch(() => caches.match(request).then((cached) => cached || Response.error()))
  );
});
