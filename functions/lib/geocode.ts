// 장소명 → 좌표. 국내는 카카오 로컬(실패 시 네이버 지역검색 폴백), 해외/실패는 Nominatim.
export interface Coord { lat: number; lng: number; }

// 네이버 지역검색 오픈API 키. 둘 다 있어야 유효 — naverKeysFrom이 검증해서 만들어준다.
export interface NaverKeys { id: string; secret: string; }

// env(NAVER_CLIENT_ID/NAVER_CLIENT_SECRET)에서 네이버 키를 뽑는다. 하나라도 없으면 undefined —
// 호출부는 undefined를 그대로 geocodeOne/geocodeArea/searchPlaces에 넘기면 네이버 경로가
// 조용히 스킵된다(배포 환경에 키가 아직 없어도 동작에 영향 없음).
export function naverKeysFrom(env: { NAVER_CLIENT_ID?: string; NAVER_CLIENT_SECRET?: string }): NaverKeys | undefined {
  return env.NAVER_CLIENT_ID && env.NAVER_CLIENT_SECRET
    ? { id: env.NAVER_CLIENT_ID, secret: env.NAVER_CLIENT_SECRET }
    : undefined;
}

// Cloudflare Workers 무료 플랜은 invocation당 subrequest(fetch) 50개 제한.
// 지오코딩은 장소 수만큼 fetch가 늘어나므로, 호출 전체에 걸친 fetch 예산을 공유해서 상한을 건다.
// deadline(epoch ms)을 넘기면 left가 남아있어도 fetch를 중단한다 — Safari가 fetch를 끊는
// wall-clock 한도(60초) 안에서 planner LLM 몫을 남겨두기 위한 벽시계 상한.
export interface GeoBudget { left: number; kakaoDown?: boolean; deadline?: number; }

const CACHE_TABLE = 'geocode_cache';
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30일 — purge_expired_trips에서도 같은 기간으로 삭제
const MISS_TTL_MS = 24 * 60 * 60 * 1000; // 24시간 — 실패는 짧게만 기억한다(일시적 장애·오탈자 교정 기회를 위해 성공보다 훨씬 짧게)
// 실패 마커 좌표. (0,0)은 기니만 인근 공해상이라 실제 장소 데이터와 충돌하지 않는다.
const MISS_COORD: Coord = { lat: 0, lng: 0 };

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

// 괄호 속 대체 검색어 추출: "쇤브룬 궁전 (Schönbrunn Palace)" → "Schönbrunn Palace"
// 해외 지명은 한글 표기가 지도 검색에서 실패하는 경우가 많은데, 괄호 속 영문명이 최고의 폴백 검색어가 된다.
// cleanPlaceName은 괄호를 버리므로, 원본 name에서 별도로 뽑아 써야 한다.
export function parenAltName(name: string): string | null {
  if (!name) return null;
  const m = name.match(/[(（]([^)）]+)[)）]/);
  if (!m) return null;
  const alt = m[1].trim();
  return alt.length >= 2 ? alt : null;
}

// 한국 대략 bbox: lat 33~39, lng 124~132
export function isKoreaCoord(lat: number, lng: number): boolean {
  return lat >= 33 && lat <= 39 && lng >= 124 && lng <= 132;
}

// 좌표 있는 장소들의 다수결로 국내 여부 판정한다.
// destination 문자열 휴리스틱(ABROAD_HINTS/KR_HINTS)이 놓친 경우를 실제 좌표로 교정하는 용도.
// 유효 좌표(숫자로 파싱 가능한 lat/lng) 2개 미만이면 판단을 보류하고 null을 반환한다.
export function majorityDomestic(places: { lat: any; lng: any }[]): boolean | null {
  const valid = places
    .map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (valid.length < 2) return null;
  const koreaCount = valid.filter((p) => isKoreaCoord(p.lat, p.lng)).length;
  return koreaCount / valid.length > 0.5;
}

// 지오코딩 대상이 아닌 행: 이동 경로 표기, 자유시간, 현지 식당처럼 실존 좌표가 없는 게 정상인 항목.
// true면 지오코딩을 시도하지 않고 조용히 건너뛴다(경고/미확인 표시 없음).
export function isNonGeocodable(name: string, kind?: string): boolean {
  if (!name) return false;
  if (name.includes('->') || name.includes('→')) return true;
  if (/현지\s*식당|현지식|호텔\s*식당|자유\s*시간|자유일정|시내\s*관광|시내$|기내|선택\s*관광/.test(name)) return true;
  if (kind === 'transport' && /이동|출발|도착/.test(name)) return true;
  return false;
}

// 캐시 조회. 성공 좌표는 Coord, "이미 찾아봤지만 못 찾았음"은 'miss', 캐시 없음/만료는 null.
// 쿼리 자체는 (더 긴) 성공 TTL 30일로 걸러 신선도를 1차로 거르고,
// provider==='miss'인 행은 24시간 TTL을 코드에서 추가로 적용한다(성공보다 훨씬 짧게 기억).
async function cacheGet(db: any, key: string): Promise<Coord | 'miss' | null> {
  if (!db) return null;
  try {
    const cutoff = new Date(Date.now() - CACHE_TTL_MS).toISOString();
    const { data } = await db.from(CACHE_TABLE).select('lat, lng, provider, created_at')
      .eq('key', key).gte('created_at', cutoff).maybeSingle();
    if (!data) return null;
    if (data.provider === 'miss') {
      const age = Date.now() - new Date(data.created_at).getTime();
      return age <= MISS_TTL_MS ? 'miss' : null;
    }
    return { lat: Number(data.lat), lng: Number(data.lng) };
  } catch { return null; }
}

async function cacheSet(db: any, key: string, coord: Coord, provider: string): Promise<void> {
  if (!db) return;
  try {
    await db.from(CACHE_TABLE).upsert({ key, lat: coord.lat, lng: coord.lng, provider });
  } catch { /* 캐시 기록 실패는 치명적이지 않다 — 다음 호출에서 다시 시도 */ }
}

// 배치 캐시. Workers 무료 플랜은 invocation당 subrequest(fetch) 50개 제한인데,
// 개별 cacheGet/cacheSet은 장소당 DB fetch 2회를 쓴다 — 20곳이면 그것만으로 40개를 먹어
// verifier 2차 LLM 재질의(geocodeOne 재호출)까지 쓸 여유가 없어진다.
// cachePreload로 필요한 키를 한 번에 읽어두고(hits), 새로 찾은 결과는 즉시 DB에 쓰지 않고
// pending에 모아뒀다가 cacheFlush로 한 번에 upsert한다 — invocation당 DB fetch를 2회로 줄인다.
export interface GeoCache {
  hits: Map<string, Coord | 'miss'>;     // 프리로드 결과 + 이번 invocation에서 새로 찾은 결과
  pending: { key: string; lat: number; lng: number; provider: string }[]; // flush 대기 중인 신규 결과
}

export async function cachePreload(db: any, keys: string[]): Promise<GeoCache> {
  const cache: GeoCache = { hits: new Map(), pending: [] };
  if (!db || !keys.length) return cache;
  try {
    const cutoff = new Date(Date.now() - CACHE_TTL_MS).toISOString();
    const { data } = await db.from(CACHE_TABLE).select('key,lat,lng,provider,created_at')
      .in('key', keys).gte('created_at', cutoff);
    for (const row of data || []) {
      if (row.provider === 'miss') {
        const age = Date.now() - new Date(row.created_at).getTime();
        if (age <= MISS_TTL_MS) cache.hits.set(row.key, 'miss');
        // 24시간 지난 miss는 만료 취급 — hits에 넣지 않아 재조회(fetch)하게 둔다
      } else {
        cache.hits.set(row.key, { lat: Number(row.lat), lng: Number(row.lng) });
      }
    }
  } catch { /* 프리로드 실패는 치명적이지 않다 — hits가 비어있으면 개별 fetch로 폴백된다 */ }
  return cache;
}

export async function cacheFlush(db: any, cache: GeoCache): Promise<void> {
  if (!db || !cache.pending.length) return;
  try {
    await db.from(CACHE_TABLE).upsert(cache.pending);
  } catch { /* 캐시 기록 실패는 치명적이지 않다 — 다음 호출에서 다시 시도 */ }
}

// cache가 있으면 개별 DB 호출 없이 cache.hits만 본다. cache가 없으면 기존 cacheGet(db,·)로 폴백한다.
async function cacheLookup(db: any, cache: GeoCache | undefined, key: string): Promise<Coord | 'miss' | null> {
  if (cache) {
    const hit = cache.hits.get(key);
    return hit === undefined ? null : hit;
  }
  return cacheGet(db, key);
}

// cache가 있으면 hits+pending에만 기록하고(개별 upsert 없음) cacheFlush가 나중에 한 번에 반영한다.
// cache가 없으면 기존 cacheSet(db,·)으로 즉시 upsert한다(하위 호환).
async function cacheStore(
  db: any, cache: GeoCache | undefined, key: string, result: Coord | null, provider: string, attempted: boolean,
): Promise<void> {
  if (result) {
    if (cache) {
      cache.hits.set(key, result);
      cache.pending.push({ key, lat: result.lat, lng: result.lng, provider });
    } else {
      await cacheSet(db, key, result, provider);
    }
  } else if (attempted) {
    if (cache) {
      cache.hits.set(key, 'miss');
      cache.pending.push({ key, lat: MISS_COORD.lat, lng: MISS_COORD.lng, provider: 'miss' });
    } else {
      await cacheSet(db, key, MISS_COORD, 'miss');
    }
  }
}

// 카카오 연속 호출 버스트가 rate limit("API limit has been exceeded")을 유발하는 것으로 진단됨
// (월 사용량 103/30만인데 차단 — 총량이 아니라 순간 속도 문제). 호출 간 최소 간격을 보장한다.
let lastKakaoCall = 0;
const KAKAO_MIN_INTERVAL_MS = 250;

async function kakaoSearch(budget: GeoBudget, query: string, kakaoKey: string, center?: Coord): Promise<Coord | null> {
  if (budget.kakaoDown) return null;
  if (budget.left <= 0) return null;
  if (budget.deadline && Date.now() > budget.deadline) return null;
  if (!kakaoKey) return null;
  const wait = lastKakaoCall + KAKAO_MIN_INTERVAL_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastKakaoCall = Date.now();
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

// 네이버 지역검색 오픈API(https://openapi.naver.com/v1/search/local.json). 일 25,000건 무료 —
// 카카오 로컬이 쿼터로 전면 차단됐을 때의 국내 폴백. items[].mapx/mapy는 WGS84 × 1e7 정수 문자열.
async function naverLocal(budget: GeoBudget, query: string, id: string, secret: string): Promise<Coord | null> {
  if (!id || !secret) return null;
  if (budget.left <= 0) return null;
  if (budget.deadline && Date.now() > budget.deadline) return null;
  try {
    budget.left--;
    const r = await fetch(
      `https://openapi.naver.com/v1/search/local.json?query=${encodeURIComponent(query)}&display=1`,
      { headers: { 'X-Naver-Client-Id': id, 'X-Naver-Client-Secret': secret } },
    );
    if (!r.ok) return null;
    const d: any = await r.json();
    const item = d.items?.[0];
    if (!item) return null;
    const lat = Number(item.mapy) / 1e7;
    const lng = Number(item.mapx) / 1e7;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return { lat, lng };
  } catch { return null; }
}

async function nominatim(budget: GeoBudget, query: string): Promise<Coord | null> {
  if (budget.left <= 0) return null;
  if (budget.deadline && Date.now() > budget.deadline) return null;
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
// cache(GeoCache)를 넘기면 개별 DB 호출 대신 배치 프리로드된 hits/pending만 쓴다(호출자가 cacheFlush로 반영).
export async function geocodeArea(
  destination: string, domestic: boolean, kakaoKey: string, budget: GeoBudget, db?: any, cache?: GeoCache, naver?: NaverKeys,
): Promise<Coord | null> {
  if (!destination) return null;
  const key = cacheKey('__area__', destination);
  const cached = await cacheLookup(db, cache, key);
  if (cached === 'miss') return null;
  if (cached) return cached;

  const clean = destination.replace(/,?\s*(대한민국|한국|South Korea|Korea)\s*$/i, '').trim();
  let result: Coord | null = null;
  let provider = '';
  let attempted = false;
  // 실제로 fetch를 시도했는지(예산 소진/카카오 다운으로 건너뛴 게 아닌지) 판별용.
  // 이 값이 true인 경로를 하나라도 거쳤을 때만 실패를 캐시에 남긴다 — "진짜 실패"만 기억한다.
  const willAttempt = () => budget.left > 0 && !budget.kakaoDown && !(budget.deadline && Date.now() > budget.deadline);
  if (domestic) {
    if (willAttempt()) attempted = true;
    const k = (await kakaoSearch(budget, clean, kakaoKey)) || (await kakaoSearch(budget, clean.split(/[\s,]+/).pop() || clean, kakaoKey));
    if (k) { result = k; provider = 'kakao'; }
  }
  // 카카오 실패(또는 키 없음) 후, nominatim 가기 전에 네이버 지역검색을 한 번 더 시도한다 —
  // 국내 상호명은 Nominatim보다 네이버가 훨씬 강하다. 키가 없으면 naverLocal이 조용히 null을 반환한다.
  if (!result && domestic && naver) {
    if (willAttempt()) attempted = true;
    const nv = await naverLocal(budget, clean, naver.id, naver.secret);
    if (nv) { result = nv; provider = 'naver'; }
  }
  if (!result) {
    if (willAttempt()) attempted = true;
    const n = await nominatim(budget, destination);
    if (n) { result = n; provider = 'nominatim'; }
  }
  // 국내인데 카카오가 다운된 채 실패했다면 miss를 남기지 않는다 (geocodeOne과 같은 이유).
  // 네이버까지 시도했다가 실패한 경우도 마찬가지로 miss로 남기지 않는다 — kakaoDown 상태에서는
  // "이 invocation에서 정상적으로 못 찾았다"를 신뢰할 수 없다고 보는 기존 판단을 그대로 따른다.
  if (domestic && !result && budget.kakaoDown) attempted = false;
  await cacheStore(db, cache, key, result, provider, attempted);
  return result;
}

// 장소 1건. 장소당 최대 6회 시도:
//   국내: kakao(clean, center) → kakao(`${clean} ${area}`) → kakao(clean, 전국) → naver(clean, 키 있을 때만) → nominatim(`${clean}, ${destination}`) → nominatim(clean)
//   해외: destination에 콤마 있으면(다국가 표기) nominatim(clean) → 실패 시 괄호 속 대체 검색어(altName) → 그래도 실패면 nominatim(`${clean}, 첫 국가`)
//         콤마 없으면 nominatim(`${clean}, ${destination}`) → 실패 시 altName
// db(supabase client)를 넘기면 geocode_cache를 먼저 조회하고, 새로 찾은 결과는 캐시에 남긴다.
// cache(GeoCache)를 넘기면 개별 DB 호출 대신 배치 프리로드된 hits/pending만 쓴다(호출자가 cacheFlush로 반영).
export async function geocodeOne(
  name: string, destination: string, domestic: boolean, kakaoKey: string, center: Coord | null | undefined, budget: GeoBudget,
  db?: any, cache?: GeoCache, naver?: NaverKeys,
): Promise<Coord | null> {
  if (!name) return null;
  const area = destination.replace(/,?\s*(대한민국|한국|South Korea|Korea)\s*$/i, '').trim();
  const clean = cleanPlaceName(name);

  const key = cacheKey(clean, destination);
  const cached = await cacheLookup(db, cache, key);
  if (cached === 'miss') return null;
  if (cached) return cached;

  let result: Coord | null = null;
  let provider = '';
  let attempted = false;
  // 실제로 fetch를 시도했는지(예산 소진/카카오 다운으로 건너뛴 게 아닌지) 판별용.
  // 이 값이 true인 경로를 하나라도 거쳤을 때만 실패를 캐시에 남긴다 — "진짜 실패"만 기억한다.
  const willAttempt = () => budget.left > 0 && !budget.kakaoDown && !(budget.deadline && Date.now() > budget.deadline);
  if (domestic && kakaoKey) {
    if (center) {
      if (willAttempt()) attempted = true;
      const hit = await kakaoSearch(budget, clean, kakaoKey, center);
      if (hit) { result = hit; provider = 'kakao'; }
    }
    if (!result) {
      if (willAttempt()) attempted = true;
      const withArea = await kakaoSearch(budget, `${clean} ${area}`, kakaoKey);
      if (withArea) { result = withArea; provider = 'kakao'; }
    }
    if (!result) {
      // 전국 검색(접미사·중심 없음): 집결지가 여행 목적지 반경 밖인 경우(예: 서울 "양재역"이
      // 강원 여행 반경 밖) center+area 검색이 모두 실패한다. nominatim 가기 전 마지막으로 전국
      // 범위 카카오 검색을 한 번 더 시도한다 — 장소당 최대 4회가 되지만 배치 캐시로 상쇄된다.
      if (willAttempt()) attempted = true;
      const nationwide = await kakaoSearch(budget, clean, kakaoKey);
      if (nationwide) { result = nationwide; provider = 'kakao'; }
    }
  }
  // 카카오 3회 시도가 모두 실패(또는 kakaoKey 없음) 후, nominatim 가기 전에 네이버 지역검색을
  // 한 번 더 시도한다 — 국내 상호명은 Nominatim보다 네이버가 훨씬 강하다.
  // 키가 없으면 naver가 undefined라 이 블록 전체가 스킵된다(조용히 무동작).
  if (!result && domestic && naver) {
    if (willAttempt()) attempted = true;
    const nv = await naverLocal(budget, clean, naver.id, naver.secret);
    if (nv) { result = nv; provider = 'naver'; }
  }
  if (!result) {
    if (domestic) {
      if (willAttempt()) attempted = true;
      let n = await nominatim(budget, `${clean}, ${destination}`);
      if (!n) {
        // 목적지 접미사가 쿼리를 오염시켜(예: "양재역, 강원도 양양") OSM에 실존하는
        // 장소도 실패하는 경우가 있어, 이름 단독으로 한 번 더 시도한다.
        if (willAttempt()) attempted = true;
        n = await nominatim(budget, clean);
      }
      if (n) { result = n; provider = 'nominatim'; }
    } else {
      // 해외: 다국가 destination("오스트리아, 헝가리, 체코")은 접미사로 붙이면 쿼리가 오염되어
      // 검색이 실패하므로, 콤마가 있으면 접미사 없이 먼저 시도한다.
      const hasComma = destination.includes(',');
      if (willAttempt()) attempted = true;
      let n: Coord | null = hasComma
        ? await nominatim(budget, clean)
        : await nominatim(budget, `${clean}, ${destination}`);
      if (!n) {
        const alt = parenAltName(name);
        if (alt) {
          if (willAttempt()) attempted = true;
          n = await nominatim(budget, alt);
        }
      }
      if (!n && hasComma) {
        const firstCountry = destination.split(',')[0].trim();
        if (willAttempt()) attempted = true;
        n = await nominatim(budget, `${clean}, ${firstCountry}`);
      }
      if (n) { result = n; provider = 'nominatim'; }
    }
  }
  // 카카오가 이번 invocation 중 다운됐다면 국내 실패는 "진짜 실패"가 아니다 — 첫 장소는
  // kakaoDown 감지 전에 attempted=true가 되어 miss로 캐시되고, 24시간 동안 재시도를 막는다.
  if (domestic && !result && budget.kakaoDown) attempted = false;
  await cacheStore(db, cache, key, result, provider, attempted);
  return result;
}
