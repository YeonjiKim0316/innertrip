// 오프라인 지원. 전략: 전부 network-first(성공 시 캐시 갱신, 실패 시 캐시 폴백)
// — cache-first는 배포 후에도 구버전 HTML/JS를 계속 서빙하는 문제가 있어 v2에서 전환.
const CACHE = 'innertrip-v2';
const STATIC = ['/trip.html', '/render-helpers.mjs', '/edit-helpers.mjs', '/map-adapter.mjs', '/icon.svg', '/manifest.json', '/config.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(STATIC)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const cacheable = STATIC.includes(url.pathname) || url.pathname.startsWith('/api/trip/');
  if (!cacheable) return;
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request)),
  );
});
