import assert from 'node:assert/strict';
import { densestCenter } from '../web/map-adapter.mjs';

// ── 서울 밀집 5점 + 부산 2점 → 밀집 중심은 서울 클러스터 내에 있어야 함
const pts = [
  { lat: 37.55, lng: 126.98 }, // 서울 시청
  { lat: 37.56, lng: 126.97 }, // 서울
  { lat: 37.57, lng: 127.00 }, // 서울
  { lat: 37.54, lng: 126.99 }, // 서울
  { lat: 37.56, lng: 127.02 }, // 서울
  { lat: 35.18, lng: 129.08 }, // 부산
  { lat: 35.15, lng: 129.06 }, // 부산
];
const center = densestCenter(pts);
assert.ok(center, '밀집 중심은 null이 아니어야 함');
assert.ok(center.lat >= 37.4 && center.lat <= 37.7, `중심 위도가 서울 클러스터 내여야 함 (got ${center.lat})`);

// ── 빈 배열 → null
assert.equal(densestCenter([]), null, '빈 배열은 null을 반환해야 함');

console.log('map-center.test.ts 통과');
