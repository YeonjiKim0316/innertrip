// 장소명 → 좌표. 국내는 카카오 로컬, 해외/실패는 Nominatim.
export interface Coord { lat: number; lng: number; }

// Cloudflare Workers 무료 플랜은 invocation당 subrequest(fetch) 50개 제한.
// 지오코딩은 장소 수만큼 fetch가 늘어나므로, 호출 전체에 걸친 fetch 예산을 공유해서 상한을 건다.
export interface GeoBudget { left: number; kakaoDown?: boolean; }

async function kakaoSearch(budget: GeoBudget, query: string, kakaoKey: string, center?: Coord): Promise<Coord | null> {
  if (budget.kakaoDown) return null;
  if (budget.left <= 0) return null;
  if (!kakaoKey) return null;
  let url = `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(query)}&size=1`;
  // 중심이 있으면 반경 20km로 좁힌다 — 동명 상호 오매칭을 막고 적중률을 올린다
  if (center) url += `&x=${center.lng}&y=${center.lat}&radius=20000&sort=distance`;
  try {
    budget.left--;
    const r = await fetch(url, { headers: { Authorization: `KakaoAK ${kakaoKey}` } });
    if (!r.ok) { budget.kakaoDown = true; return null; }
    const d: any = await r.json();
    if (d.errorType) { budget.kakaoDown = true; return null; }
    const doc = d.documents?.[0];
    return doc ? { lat: Number(doc.y), lng: Number(doc.x) } : null;
  } catch { return null; }
}

async function nominatim(budget: GeoBudget, query: string): Promise<Coord | null> {
  if (budget.left <= 0) return null;
  try {
    budget.left--;
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1`,
      { headers: { 'User-Agent': 'innertrip/0.1 (contact: admin)' } },
    );
    if (!r.ok) return null;
    const arr: any = await r.json();
    return arr[0] ? { lat: Number(arr[0].lat), lng: Number(arr[0].lon) } : null;
  } catch { return null; }
}

// 목적지 문자열 → 중심 좌표. "강원도 양양, 대한민국" 같은 긴 표현도 처리.
export async function geocodeArea(destination: string, domestic: boolean, kakaoKey: string, budget: GeoBudget): Promise<Coord | null> {
  if (!destination) return null;
  const clean = destination.replace(/,?\s*(대한민국|한국|South Korea|Korea)\s*$/i, '').trim();
  if (domestic) {
    const k = (await kakaoSearch(budget, clean, kakaoKey)) || (await kakaoSearch(budget, clean.split(/[\s,]+/).pop() || clean, kakaoKey));
    if (k) return k;
  }
  return nominatim(budget, destination);
}

// 장소 1건. 장소당 최대 3회 시도:
//   국내: kakao(clean, center) → kakao(`${clean} ${area}`) → nominatim(`${clean}, ${destination}`)
//   해외: nominatim(`${clean}, ${destination}`) 1회만
export async function geocodeOne(
  name: string, destination: string, domestic: boolean, kakaoKey: string, center: Coord | null | undefined, budget: GeoBudget,
): Promise<Coord | null> {
  if (!name) return null;
  const area = destination.replace(/,?\s*(대한민국|한국|South Korea|Korea)\s*$/i, '').trim();
  // 검색 노이즈 제거: "낙산사 (일출 명소)" → "낙산사"
  const clean = name.replace(/\s*[(（][^)）]*[)）]/g, '').replace(/\s*[-–—/].*$/, '').trim() || name;

  if (domestic && kakaoKey) {
    if (center) {
      const hit = await kakaoSearch(budget, clean, kakaoKey, center);
      if (hit) return hit;
    }
    const withArea = await kakaoSearch(budget, `${clean} ${area}`, kakaoKey);
    if (withArea) return withArea;
  }
  return nominatim(budget, `${clean}, ${destination}`);
}
