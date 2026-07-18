// 여행 카드 전용 매니페스트 — blob manifest는 Chrome이 scope를 해석하지 못해 start_url을
// 무시하는 문제(“URL is invalid” 경고 → 홈 화면 추가 시 메인페이지로 열림)가 있어,
// 실제 네트워크 URL로 서빙해 start_url이 이 여행 대시보드를 가리키게 한다.
// web/manifest.json의 값(색상·아이콘)은 정적 파일과 어긋나지 않도록 여기서 하드코드로 복사한다.
const TOKEN_RE = /^[a-z0-9]{4,16}$/;

export const onRequestGet: PagesFunction = async ({ request }) => {
  const url = new URL(request.url);
  const raw = url.searchParams.get('t') || '';
  const t = TOKEN_RE.test(raw) ? raw : '';

  const manifest = {
    name: 'InnerTrip 여행 카드',
    short_name: 'InnerTrip',
    start_url: t ? `/trip?t=${t}` : '/trip',
    scope: '/',
    display: 'standalone',
    background_color: '#fffbeb',
    theme_color: '#f59e0b',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
    ],
  };

  return new Response(JSON.stringify(manifest), {
    status: 200,
    headers: {
      'Content-Type': 'application/manifest+json',
      'Cache-Control': 'public, max-age=3600',
    },
  });
};
