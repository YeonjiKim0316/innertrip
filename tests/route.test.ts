import assert from 'node:assert/strict';
import { haversineKm, tourKm, nearestNeighborKm, findRouteIssues, RoutePt } from '../functions/lib/route.ts';

// ── haversineKm: 서울시청 ↔ 부산시청 ≈ 325km
const seoul = { lat: 37.5665, lng: 126.9780 };
const busan = { lat: 35.1798, lng: 129.0750 };
const d = haversineKm(seoul, busan);
assert(Math.abs(d - 325) < 10, `서울-부산 거리 오차 초과: ${d}km`);

// ── tourKm: 동일 지점 2개면 0에 가깝고, 3개 일직선이면 두 구간 합
assert.equal(tourKm([seoul, seoul]), 0);
const line = [{ lat: 38.0, lng: 128.5 }, { lat: 38.1, lng: 128.5 }, { lat: 38.2, lng: 128.5 }];
const seg1 = haversineKm(line[0], line[1]);
const seg2 = haversineKm(line[1], line[2]);
assert(Math.abs(tourKm(line) - (seg1 + seg2)) < 1e-9, '일직선 3점 tourKm이 구간 합과 다름');
assert.equal(tourKm([seoul]), 0, '1개 지점이면 0');
assert.equal(tourKm([]), 0, '0개 지점이면 0');

// ── nearestNeighborKm ≤ tourKm (같은 점집합에서 항상)
const zigzag = [
  { lat: 38.0, lng: 128.5 }, // A
  { lat: 38.2, lng: 128.5 }, // C
  { lat: 38.1, lng: 128.5 }, // B (왕복 낭비 순서: A -> C -> B)
];
assert(nearestNeighborKm(zigzag) <= tourKm(zigzag) + 1e-9, 'NN 거리가 현재 순서 거리보다 커서는 안 됨');
assert(nearestNeighborKm(line) <= tourKm(line) + 1e-9);

// ── findRouteIssues: 지그재그 배치는 이슈 1건 검출 (25%+ 차이)
const A: RoutePt = { day: 1, seq: 1, name: 'A', lat: 38.0, lng: 128.5 };
const C: RoutePt = { day: 1, seq: 2, name: 'C', lat: 38.2, lng: 128.5 };
const B: RoutePt = { day: 1, seq: 3, name: 'B', lat: 38.1, lng: 128.5 };
const zigzagIssues = findRouteIssues([A, C, B]);
assert.equal(zigzagIssues.length, 1, '지그재그 Day는 이슈 1건이어야 함');
assert.equal(zigzagIssues[0].day, '1');
const reduction = (zigzagIssues[0].currentKm - zigzagIssues[0].bestKm) / zigzagIssues[0].currentKm;
assert(reduction >= 0.25, `개선폭이 25% 미만: ${reduction}`);

// ── 잘 정렬된 Day는 빈 배열
const A2: RoutePt = { day: 2, seq: 1, name: 'A2', lat: 38.0, lng: 128.5 };
const B2: RoutePt = { day: 2, seq: 2, name: 'B2', lat: 38.1, lng: 128.5 };
const C2: RoutePt = { day: 2, seq: 3, name: 'C2', lat: 38.2, lng: 128.5 };
assert.deepEqual(findRouteIssues([A2, B2, C2]), [], '순서대로인 Day는 이슈가 없어야 함');

// ── 좌표 2개뿐인 Day는 스킵
const A3: RoutePt = { day: 3, seq: 1, name: 'A3', lat: 38.0, lng: 128.5 };
const C3: RoutePt = { day: 3, seq: 2, name: 'C3', lat: 38.2, lng: 128.5 };
assert.deepEqual(findRouteIssues([A3, C3]), [], '좌표 2개뿐인 Day는 스킵해야 함');

// ── 좌표 없는 장소는 무시
const D4: RoutePt = { day: 4, seq: 1, name: 'D4', lat: NaN as any, lng: NaN as any };
assert.deepEqual(findRouteIssues([A, C, B, D4]), findRouteIssues([A, C, B]), '좌표 없는 항목은 무시해야 함');

console.log('route.test.ts 통과');
