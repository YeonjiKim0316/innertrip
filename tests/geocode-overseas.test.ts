import assert from 'node:assert/strict';
import { parenAltName, isNonGeocodable, geocodeOne } from '../functions/lib/geocode.ts';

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

console.log('geocode-overseas.test.ts 통과');
