import assert from 'node:assert/strict';
import { isDomestic } from '../functions/lib/gemini.ts';
import { isKoreaCoord, majorityDomestic } from '../functions/lib/geocode.ts';

// ── isDomestic: 다국가 유럽 여행이 국내로 오판되던 버그 회귀 테스트
assert.equal(isDomestic('오스트리아, 헝가리, 체코'), false);

// ── isDomestic: 한글 폴백은 유지되어야 함
assert.equal(isDomestic('양양'), true);
assert.equal(isDomestic('교토, 일본'), false);
assert.equal(isDomestic('영월'), true);

// ── isKoreaCoord
assert.equal(isKoreaCoord(37.5, 127), true);
assert.equal(isKoreaCoord(48.2, 16.4), false);

// ── majorityDomestic
assert.equal(
  majorityDomestic([
    { lat: 37.5, lng: 127 },   // 서울
    { lat: 37.6, lng: 126.9 }, // 서울
    { lat: 48.2, lng: 16.4 },  // 빈
  ]),
  true,
  '서울2+빈1은 국내 다수결이어야 함',
);
assert.equal(
  majorityDomestic([
    { lat: 48.2, lng: 16.4 },  // 빈
    { lat: 47.5, lng: 19.0 },  // 부다페스트
    { lat: 50.0, lng: 14.4 },  // 프라하
    { lat: 37.5, lng: 126.7 }, // 인천
  ]),
  false,
  '빈3+인천1은 해외 다수결이어야 함',
);
assert.equal(
  majorityDomestic([{ lat: 37.5, lng: 127 }]),
  null,
  '좌표 1개는 판단 보류(null)여야 함',
);

console.log('domestic.test.ts 통과');
