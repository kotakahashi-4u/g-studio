/* =========================================================================
 * Re:Docx Offline-First Service Worker v1.1.0 (Navigation Redirect-Safe)
 * ========================================================================= */
const CACHE_VERSION = 'redocx-offline-v1.1.0';

const APP_SHELL_URLS = ['./', './index.html', './manifest.json'];
const CDN_ASSETS = [
  { url: 'https://cdn.tailwindcss.com', cors: false },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js', cors: true },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js', cors: true },
  { url: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', cors: true }
];

// Chrome PWA 必須対策：res.redirected === true のレスポンスをクリーンな 200 Response に再構築する
async function toCleanNonRedirectedResponse(res) {
  if (!res || res.type === 'opaque' || !res.redirected) return res;
  const bodyBlob = await res.blob();
  const cleanHeaders = new Headers(res.headers);
  return new Response(bodyBlob, {
    status: res.status || 200,
    statusText: res.statusText || 'OK',
    headers: cleanHeaders
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);

      // 1. アプリ本体 (HTML Shell & Manifest) を確実にリダイレクト除去して両方 (./ と ./index.html) のキーへ保存
      let shellResponse = null;
      for (const shellUrl of ['./', './index.html']) {
        try {
          const res = await fetch(shellUrl, { cache: 'reload' });
          if (res && res.ok) {
            shellResponse = await toCleanNonRedirectedResponse(res);
            break;
          }
        } catch (_) {}
      }
      if (shellResponse) {
        await cache.put('./', shellResponse.clone());
        await cache.put('./index.html', shellResponse.clone());
      }

      try {
        const mfRes = await fetch('./manifest.json', { cache: 'reload' });
        if (mfRes && mfRes.ok) {
          await cache.put('./manifest.json', await toCleanNonRedirectedResponse(mfRes));
        }
      } catch (_) {}

      // 2. 必須CDNライブラリを並列プリキャッシュ（scriptタグのcrossorigin有無と一致するモードで保存）
      await Promise.all(
        CDN_ASSETS.map(async ({ url, cors }) => {
          try {
            const req = new Request(url, { mode: cors ? 'cors' : 'no-cors' });
            const res = await fetch(req);
            if (res && (res.ok || res.type === 'opaque')) {
              await cache.put(req, res);
            }
          } catch (_) {}
        })
      );

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((oldKey) => caches.delete(oldKey)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (!['http:', 'https:'].includes(url.protocol)) return;

  // A. PWA起動・ページリロード（mode === 'navigate'）：オフライン時も即座にクリーンHTMLを返す
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_VERSION);
        const cachedShell =
          (await cache.match(req, { ignoreSearch: true })) ||
          (await cache.match('./')) ||
          (await cache.match('./index.html'));

        // バックグラウンドで最新版があればキャッシュ更新
        const networkPromise = fetch(req)
          .then(async (netRes) => {
            if (netRes && netRes.ok) {
              const clean = await toCleanNonRedirectedResponse(netRes);
              await cache.put('./', clean.clone());
              await cache.put('./index.html', clean.clone());
              return clean;
            }
            return netRes;
          })
          .catch(() => null);

        if (cachedShell) {
          event.waitUntil(networkPromise);
          return cachedShell;
        }
        const netFallback = await networkPromise;
        return netFallback || Response.error();
      })()
    );
    return;
  }

  // B. Google Fonts ＆ CDN ライブラリ（Cache-First）
  const isFontOrCdn =
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com') ||
    url.hostname.includes('cdnjs.cloudflare.com') ||
    url.hostname.includes('cdn.tailwindcss.com');

  if (isFontOrCdn) {
    event.respondWith(
      caches.match(req, { ignoreSearch: false }).then((cached) => {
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

  // C. 同一オリジンのその他アセット（manifest.json / アイコン等）
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cached) => {
        const netFetch = fetch(req)
          .then(async (netRes) => {
            if (netRes && netRes.ok) {
              const clean = await toCleanNonRedirectedResponse(netRes);
              const c = await caches.open(CACHE_VERSION);
              await c.put(req, clean.clone());
              return clean;
            }
            return netRes;
          })
          .catch(() => cached);
        return cached || netFetch;
      })
    );
  }
});
