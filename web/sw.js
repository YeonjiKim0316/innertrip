// 오프라인 지원: 정적 자산은 cache-first, /api/trip은 network-first(실패 시 마지막 캐시 = 읽기 전용 오프라인)
const CACHE = 'innertrip-v1';
const STATIC = ['/trip.html', '/render-helpers.mjs', '/edit-helpers.mjs', '/map-adapter.mjs', '/icon.svg', '/manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(STATIC)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  if (url.pathname.startsWith('/api/trip/')) {
    // network-first: 온라인이면 최신, 오프라인이면 마지막 데이터
    e.respondWith(
      fetch(e.request).then((r) => {
        if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return r;
      }).catch(() => caches.match(e.request)),
    );
    return;
  }
  if (STATIC.includes(url.pathname)) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
  }
});
