// 장소명 → 좌표. 국내는 카카오 로컬(키워드 검색), 해외/실패는 Nominatim.
// ponytail: 순차 단건 호출. 대량 배치·캐시는 SP4에서.
export async function geocodeOne(
  name: string, destination: string, domestic: boolean, kakaoKey: string,
): Promise<{ lat: number; lng: number } | null> {
  if (domestic && kakaoKey) {
    try {
      const r = await fetch(
        `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(name + ' ' + destination)}&size=1`,
        { headers: { Authorization: `KakaoAK ${kakaoKey}` } },
      );
      if (r.ok) {
        const d: any = await r.json();
        const doc = d.documents?.[0];
        if (doc) return { lat: Number(doc.y), lng: Number(doc.x) };
      }
    } catch { /* fall through */ }
  }
  try {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(name + ', ' + destination)}&format=json&limit=1`,
      { headers: { 'User-Agent': 'innertrip/0.1 (contact: admin)' } },
    );
    if (r.ok) {
      const arr: any = await r.json();
      if (arr[0]) return { lat: Number(arr[0].lat), lng: Number(arr[0].lon) };
    }
  } catch { /* null */ }
  return null;
}
