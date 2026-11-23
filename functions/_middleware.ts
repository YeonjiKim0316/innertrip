// innertrip.pages.dev(프로덕션 주소)를 공개 샘플 한 장(/trip?t=sample02)만 보이도록 잠근다.
// - 배포별 주소(xxxx.innertrip.pages.dev)와 로컬 개발은 영향 없음.
// - sample02는 서버(lib/readonly.ts)에서 이미 읽기 전용이므로, 여기서는 "다른 여행·다른 화면"만 막는다.

const LOCKED_HOST = 'innertrip.pages.dev';
const TRIP = 'sample02';
const TARGET = '/trip?t=' + TRIP;

// 페이지가 그려지는 데 필요한 정적 파일
const STATIC_RE = /\.(m?js|css|png|jpe?g|svg|webp|gif|ico|woff2?|ttf|json|webmanifest|map)$/;

// 토큰을 JSON 본문으로 받는 API 중 이 페이지가 실제로 부르는 것 (sample02일 때만 통과)
const BODY_TOKEN_APIS = new Set(['/api/guide', '/api/trip/heartbeat', '/api/search-place', '/api/geocode-more']);

const toTarget = (url: URL) => Response.redirect(new URL(TARGET, url).href, 302);
const notFound = () => new Response('Not found', { status: 404 });

export const onRequest: PagesFunction = async ({ request, next }) => {
  const url = new URL(request.url);
  if (url.hostname !== LOCKED_HOST) return next();

  const p = url.pathname;

  // 1) 페이지: /trip?t=sample02 만 허용 (Pages가 /trip.html → /trip 으로 정리함)
  if (p === '/trip' || p === '/trip/' || p === '/trip.html') {
    return url.searchParams.get('t') === TRIP ? next() : toTarget(url);
  }

  // 2) 정적 파일은 통과 (다른 .html 화면은 아래 4번에서 막힘)
  if (STATIC_RE.test(p)) return next();

  // 3) API
  if (p.startsWith('/api/')) {
    if (p === '/api/trip/' + TRIP) return next();
    if (p === '/api/manifest' && url.searchParams.get('t') === TRIP) return next();
    if (request.method === 'POST' && BODY_TOKEN_APIS.has(p)) {
      const body: any = await request.clone().json().catch(() => null);
      if (body?.token === TRIP) return next();
    }
    return notFound();
  }

  // 4) 그 밖의 모든 경로(/, /t/xxx, /gate.html, /admin.html, /setup.html 등)는 샘플로
  return toTarget(url);
};
