// 장소명 → 좌표. 국내는 카카오 로컬, 해외/실패는 Nominatim.
export interface Coord { lat: number; lng: number; }

// Cloudflare Workers 무료 플랜은 invocation당 subrequest(fetch) 50개 제한.
// 지오코딩은 장소 수만큼 fetch가 늘어나므로, 호출 전체에 걸친 fetch 예산을 공유해서 상한을 건다.
export interface GeoBudget { left: number; kakaoDown?: boolean; }

const CACHE_TABLE = 'geocode_cache';
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30일 — purge_expired_trips에서도 같은 기간으로 삭제

// 정규화된 캐시 키. 대소문자·앞뒤/연속 공백 차이로 캐시가 갈리지 않도록 정규화한다.
export function cacheKey(name: string, destination: string): string {
  const norm = (s: string) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return `${norm(name)}|${norm(destination)}`;
}

// 장소명 정제: 지도 검색을 방해하는 부가 설명·서술형 표현을 제거한다.
//   "낙산사 (일출 명소)" → "낙산사"        (괄호 부연설명)
//   "A 또는 B" → "A"                       (선택지 나열)
//   "A/B", "A - B" → "A"                   (슬래시·대시 나열)
//   "OO 인근 숙소" → "OO"                  (서술형 "인근/근처/일대/주변 + 업종")
// 정제 결과가 빈 문자열이면 과도한 제거로 보고 원본을 그대로 쓴다.
export function cleanPlaceName(name: string): string {
  if (!name) return name;
  const clean = name
    .replace(/\s*[(（][^)）]*[)）]/g, '')
    .replace(/\s*또는\s+[\s\S]*$/, '')
    .replace(/\s*[-–—/].*$/, '')
    .replace(/\s*(인근|근처|일대|주변)(의)?\s*(숙소|호텔|펜션|식당|맛집|카페)?\s*$/, '')
    .trim();
  return clean || name;
}

async function cacheGet(db: any, key: string): Promise<Coord | null> {
  if (!db) return null;
  try {
    const cutoff = new Date(Date.now() - CACHE_TTL_MS).toISOString();
    const { data } = await db.from(CACHE_TABLE).select('lat, lng')
      .eq('key', key).gte('created_at', cutoff).maybeSingle();
    return data ? { lat: Number(data.lat), lng: Number(data.lng) } : null;
  } catch { return null; }
}

async function cacheSet(db: any, key: string, coord: Coord, provider: string): Promise<void> {
  if (!db) return;
  try {
    await db.from(CACHE_TABLE).upsert({ key, lat: coord.lat, lng: coord.lng, provider });
  } catch { /* 캐시 기록 실패는 치명적이지 않다 — 다음 호출에서 다시 시도 */ }
}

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
// db(supabase client)를 넘기면 geocode_cache를 먼저 조회해 전 사용자에 걸쳐 재검색을 줄인다.
export async function geocodeArea(
  destination: string, domestic: boolean, kakaoKey: string, budget: GeoBudget, db?: any,
): Promise<Coord | null> {
  if (!destination) return null;
  const key = cacheKey('__area__', destination);
  const cached = await cacheGet(db, key);
  if (cached) return cached;

  const clean = destination.replace(/,?\s*(대한민국|한국|South Korea|Korea)\s*$/i, '').trim();
  let result: Coord | null = null;
  let provider = '';
  if (domestic) {
    const k = (await kakaoSearch(budget, clean, kakaoKey)) || (await kakaoSearch(budget, clean.split(/[\s,]+/).pop() || clean, kakaoKey));
    if (k) { result = k; provider = 'kakao'; }
  }
  if (!result) {
    const n = await nominatim(budget, destination);
    if (n) { result = n; provider = 'nominatim'; }
  }
  if (result) await cacheSet(db, key, result, provider);
  return result;
}

// 장소 1건. 장소당 최대 3회 시도:
//   국내: kakao(clean, center) → kakao(`${clean} ${area}`) → nominatim(`${clean}, ${destination}`)
//   해외: nominatim(`${clean}, ${destination}`) 1회만
// db(supabase client)를 넘기면 geocode_cache를 먼저 조회하고, 새로 찾은 결과는 캐시에 남긴다.
export async function geocodeOne(
  name: string, destination: string, domestic: boolean, kakaoKey: string, center: Coord | null | undefined, budget: GeoBudget, db?: any,
): Promise<Coord | null> {
  if (!name) return null;
  const area = destination.replace(/,?\s*(대한민국|한국|South Korea|Korea)\s*$/i, '').trim();
  const clean = cleanPlaceName(name);

  const key = cacheKey(clean, destination);
  const cached = await cacheGet(db, key);
  if (cached) return cached;

  let result: Coord | null = null;
  let provider = '';
  if (domestic && kakaoKey) {
    if (center) {
      const hit = await kakaoSearch(budget, clean, kakaoKey, center);
      if (hit) { result = hit; provider = 'kakao'; }
    }
    if (!result) {
      const withArea = await kakaoSearch(budget, `${clean} ${area}`, kakaoKey);
      if (withArea) { result = withArea; provider = 'kakao'; }
    }
  }
  if (!result) {
    const n = await nominatim(budget, `${clean}, ${destination}`);
    if (n) { result = n; provider = 'nominatim'; }
  }
  if (result) await cacheSet(db, key, result, provider);
  return result;
}
