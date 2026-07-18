// 장소 검색 — 국내는 카카오 키워드 검색, 해외는 Nominatim. 결과 최대 5건.
import { json } from '../lib/supa';
import { requireTripSession, SessEnv } from '../lib/auth';
import { isKoreaCoord } from '../lib/geocode';

export interface SearchItem { name: string; address: string; lat: number; lng: number; }

async function searchKakao(q: string, destination: string, kakaoKey: string): Promise<SearchItem[]> {
  async function run(query: string): Promise<SearchItem[] | null> {
    try {
      const r = await fetch(
        `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(query)}&size=5`,
        { headers: { Authorization: `KakaoAK ${kakaoKey}` } },
      );
      if (!r.ok) return null;
      const d: any = await r.json();
      if (d.errorType) return null;
      const docs: any[] = d.documents || [];
      if (!docs.length) return null;
      return docs.map((doc) => ({
        name: doc.place_name,
        address: doc.road_address_name || doc.address_name || '',
        lat: Number(doc.y),
        lng: Number(doc.x),
      }));
    } catch { return null; }
  }

  const first = await run(`${q} ${destination || ''}`.trim());
  if (first && first.length) return first;
  const retry = await run(q);
  return retry || [];
}

async function searchNominatim(q: string, destination: string): Promise<SearchItem[]> {
  async function run(query: string): Promise<SearchItem[]> {
    try {
      const r = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=jsonv2&limit=5&accept-language=ko`,
        { headers: { 'User-Agent': 'innertrip/0.1' } },
      );
      if (!r.ok) return [];
      const arr: any[] = await r.json();
      return (arr || []).map((it) => {
        const parts = String(it.display_name || '').split(',').map((s: string) => s.trim());
        return {
          name: parts[0] || it.display_name || '',
          address: parts.slice(0, 3).join(', '),
          lat: Number(it.lat),
          lng: Number(it.lon),
        };
      });
    } catch { return []; }
  }

  const withDest = await run(`${q}, ${destination || ''}`.trim());
  if (withDest.length) return withDest;
  // 목적지 접미사가 (특히 도로명) 주소 쿼리를 오염시켜 실존하는 장소도 0건이 되는 경우가 있다 —
  // geocode.ts geocodeOne의 국내 nominatim 폴백과 같은 이유로 q 단독으로 한 번 더 시도한다.
  return run(q);
}

// 국내: kakao → 0건이면 nominatim 폴백. 해외: nominatim만.
// guide.ts의 search_place 도구에서도 이 함수를 그대로 재사용한다.
export async function searchPlaces(
  q: string, destination: string, domestic: boolean, kakaoKey: string,
): Promise<SearchItem[]> {
  try {
    let items: SearchItem[];
    if (domestic) {
      items = await searchKakao(q, destination, kakaoKey);
      // 카카오 쿼터 소진 등으로 0건이면 Nominatim으로 폴백 — 검색이 완전히 죽지 않도록
      if (!items.length) items = await searchNominatim(q, destination);
      // 국내 여행 검색 결과가 한국 밖이면 오매칭 — 지도 중심을 해외로 끌고 가는 사고 방지
      items = items.filter((it) => isKoreaCoord(it.lat, it.lng));
    } else {
      items = await searchNominatim(q, destination);
    }
    return items;
  } catch {
    return [];
  }
}

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const q = String(body?.q || '').trim();
  if (!q || q.length > 100) return json({ error: '검색어는 1~100자' }, 400);

  const trip = await requireTripSession(request, env, String(body?.token || ''));
  if (trip instanceof Response) return trip;

  const items = await searchPlaces(q, trip.destination || '', !!trip.is_domestic, env.KAKAO_REST_KEY);
  return json({ items: items.slice(0, 5) });
};
