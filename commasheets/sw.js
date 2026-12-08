/**
 * CommaSheets Service Worker
 * Chromebook オフライン動作 & ホワイトリスト型セキュアキャッシュ戦略
 */
'use strict';

const CACHE_VERSION = 'commasheets-v1.0.5';
const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json'
];

// 外部リソースは信頼済みのフォント・スタイルCDNのみ許可（キャッシュ汚染防止）
const ALLOWED_CDN_HOSTS = new Set([
  'cdn.tailwindcss.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com'
]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_VERSION)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function isCacheableResponse(response, isSameOrigin) {
  if (!response) return false;
  if (isSameOrigin) {
    return response.status === 200 && response.type === 'basic';
  }
  return (response.status === 200 && response.type === 'cors') || response.type === 'opaque';
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  const isSameOrigin = url.origin === self.location.origin;
  const isAllowedCdn = ALLOWED_CDN_HOSTS.has(url.hostname);

  if (!isSameOrigin && !isAllowedCdn) return;

  // ナビゲーションリクエスト（オフライン時・ChromeOSファイルアプリ起動時）
  if (request.mode === 'navigate' && isSameOrigin) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (isCacheableResponse(networkResponse, true)) {
            const copy = networkResponse.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put('./index.html', copy));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = await caches.match('./index.html');
          return cached || Response.error();
        })
    );
    return;
  }

  // 静的アセット：Stale-While-Revalidate
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const networkFetch = fetch(request)
        .then((networkResponse) => {
          if (isCacheableResponse(networkResponse, isSameOrigin)) {
            const copy = networkResponse.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || networkFetch;
    })
  );
});
