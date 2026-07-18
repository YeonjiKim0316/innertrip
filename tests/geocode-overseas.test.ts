import assert from 'node:assert/strict';
import { parenAltName, isNonGeocodable, geocodeOne, type GeoBudget } from '../functions/lib/geocode.ts';

// ── parenAltName
assert.equal(parenAltName('아르코텔 카이저바서 (Arcotel Kaiserwasser)'), 'Arcotel Kaiserwasser');
assert.equal(parenAltName('낙산사'), null);

// ── isNonGeocodable
assert.equal(isNonGeocodable('빈 -> 부다페스트 이동', 'transport'), true);
assert.equal(isNonGeocodable('빈 현지 식당', 'food'), true);
assert.equal(isNonGeocodable('쇤브룬 궁전', 'sight'), false);

// ── geocodeOne (네트워크): 다국가 destination + 괄호 속 영문 대체 검색어로 성공해야 함
const r = await geocodeOne(
  '쇤브룬 궁전 (Schönbrunn Palace)', '오스트리아, 헝가리, 체코', false, '', null, { left: 10 },
);
assert(r, '쇤브룬 궁전 좌표를 찾아야 함');
assert(r!.lat >= 48.1 && r!.lat <= 48.3, `위도가 48.1~48.3 범위여야 함 (got ${r!.lat})`);

// ── geocodeOne (국내, mock fetch): 목적지 접미사 쿼리가 OSM 검색을 오염시켜 실패하면
// 이름 단독 쿼리로 한 번 더 시도해야 함 (예: "양재역, 강원도 양양" 실패 → "양재역" 성공)
{
  const originalFetch = globalThis.fetch;
  const queries: string[] = [];
  globalThis.fetch = (async (url: string) => {
    const q = decodeURIComponent(new URL(String(url)).searchParams.get('q') || '');
    queries.push(q);
    if (q === '양재역, 강원도 양양') return { ok: true, json: async () => [] } as any; // 접미사 오염으로 실패
    if (q === '양재역') return { ok: true, json: async () => [{ lat: '37.4837', lon: '127.0336' }] } as any; // 단독명은 성공
    return { ok: true, json: async () => [] } as any;
  }) as any;

  try {
    const budget: GeoBudget = { left: 5 };
    const r = await geocodeOne('양재역', '강원도 양양', true, '', null, budget);
    assert.deepEqual(queries, ['양재역, 강원도 양양', '양재역'], '접미사 쿼리 실패 후 단독명 쿼리 순서로 나가야 함');
    assert(r, '단독명 폴백으로 좌표를 찾아야 함');
    assert.equal(r!.lat, 37.4837);
    assert.equal(r!.lng, 127.0336);
    assert.equal(budget.left, 3, 'nominatim 2회(접미사 실패 + 단독명 성공) 소비해야 함 (5 -> 3)');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log('geocode-overseas.test.ts 통과');
