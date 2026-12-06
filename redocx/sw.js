/* =========================================================================
 * Re:Docx Offline-First Service Worker (Zero External Data Transmission)
 * ========================================================================= */
const CACHE_VERSION = 'redocx-offline-v1.0.0';

const CORE_PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  'https://cdn.tailwindcss.com',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then(async (cache) => {
      for (const url of CORE_PRECACHE_ASSETS) {
        try {
          const req = new Request(url, { mode: url.startsWith('http') ? 'cors' : 'same-origin' });
          const res = await fetch(req);
          if (res && (res.ok || res.type === 'opaque')) {
            await cache.put(req, res);
          }
        } catch (_) {
          // Opaque fallback for no-cors scripts if needed
          try {
            const fallbackReq = new Request(url, { mode: 'no-cors' });
            const fallbackRes = await fetch(fallbackReq);
            await cache.put(url, fallbackRes);
          } catch (__) {}
        }
      }
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_VERSION).map((oldKey) => caches.delete(oldKey))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (!['http:', 'https:'].includes(url.protocol)) return;

  // 1. Google Fonts (wght / woff2) ＆ CDN ライブラリは Cache-First で高速・完全オフライン応答
  const isFontOrCdn =
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    url.hostname.includes('cdnjs.cloudflare.com') ||
    url.hostname.includes('cdn.tailwindcss.com');

  if (isFontOrCdn) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((netRes) => {
          if (netRes && (netRes.ok || netRes.type === 'opaque')) {
            const clone = netRes.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(req, clone));
          }
          return netRes;
        });
      })
    );
    return;
  }

  // 2. アプリ本体 (index.html / manifest.json) は Stale-While-Revalidate（オフライン時は即座にキャッシュ返却）
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then((cached) => {
        const networkFetch = fetch(req)
          .then((netRes) => {
            if (netRes && netRes.ok) {
              const clone = netRes.clone();
              caches.open(CACHE_VERSION).then((c) => c.put(req, clone));
            }
            return netRes;
          })
          .catch(() => cached || caches.match('./index.html'));

        return cached || networkFetch;
      })
    );
  }
});
