// 장소명 → 좌표. 국내는 카카오 로컬, 해외/실패는 Nominatim.
export interface Coord { lat: number; lng: number; }

async function kakaoSearch(query: string, kakaoKey: string, center?: Coord): Promise<Coord | null> {
  if (!kakaoKey) return null;
  let url = `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(query)}&size=1`;
  // 중심이 있으면 반경 20km로 좁힌다 — 동명 상호 오매칭을 막고 적중률을 올린다
  if (center) url += `&x=${center.lng}&y=${center.lat}&radius=20000&sort=distance`;
  try {
    const r = await fetch(url, { headers: { Authorization: `KakaoAK ${kakaoKey}` } });
    if (!r.ok) return null;
    const d: any = await r.json();
    const doc = d.documents?.[0];
    return doc ? { lat: Number(doc.y), lng: Number(doc.x) } : null;
  } catch { return null; }
}

async function nominatim(query: string): Promise<Coord | null> {
  try {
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
export async function geocodeArea(destination: string, domestic: boolean, kakaoKey: string): Promise<Coord | null> {
  if (!destination) return null;
  const clean = destination.replace(/,?\s*(대한민국|한국|South Korea|Korea)\s*$/i, '').trim();
  if (domestic) {
    const k = (await kakaoSearch(clean, kakaoKey)) || (await kakaoSearch(clean.split(/[\s,]+/).pop() || clean, kakaoKey));
    if (k) return k;
  }
  return nominatim(destination);
}

// 장소 1건. center가 있으면 반경 검색 → 없으면 지명 병기 → Nominatim 순으로 폴백.
export async function geocodeOne(
  name: string, destination: string, domestic: boolean, kakaoKey: string, center?: Coord | null,
): Promise<Coord | null> {
  if (!name) return null;
  const area = destination.replace(/,?\s*(대한민국|한국|South Korea|Korea)\s*$/i, '').trim();
  // 검색 노이즈 제거: "낙산사 (일출 명소)" → "낙산사"
  const clean = name.replace(/\s*[(（][^)）]*[)）]/g, '').replace(/\s*[-–—/].*$/, '').trim() || name;

  if (domestic && kakaoKey) {
    if (center) {
      const hit = (await kakaoSearch(clean, kakaoKey, center)) || (await kakaoSearch(name, kakaoKey, center));
      if (hit) return hit;
    }
    const withArea = (await kakaoSearch(`${clean} ${area}`, kakaoKey)) || (await kakaoSearch(clean, kakaoKey));
    if (withArea) return withArea;
  }
  return (await nominatim(`${clean}, ${destination}`)) || (await nominatim(clean));
}
