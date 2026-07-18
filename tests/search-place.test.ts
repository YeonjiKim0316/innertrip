import assert from 'node:assert/strict';
import { searchPlaces } from '../functions/api/search-place.ts';

const realFetch = globalThis.fetch;
function mockFetch(calls: string[], kakaoDocs: any[], nominatimResults: any[]) {
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('dapi.kakao.com')) {
      return { ok: true, json: async () => ({ documents: kakaoDocs }) } as any;
    }
    if (u.includes('nominatim.openstreetmap.org')) {
      return { ok: true, json: async () => nominatimResults } as any;
    }
    throw new Error('unexpected url: ' + u);
  }) as any;
}

// 국내 + 카카오 0건 → nominatim으로 폴백해야 한다
{
  const calls: string[] = [];
  mockFetch(calls, [], [
    { display_name: '고성 G2002, 강원도, 대한민국', lat: '38.1', lon: '128.5' },
  ]);
  const items = await searchPlaces('고성 G2002', '강원 고성', true, 'fake-kakao-key');
  assert.ok(calls.some((c) => c.includes('dapi.kakao.com')), '카카오를 먼저 시도해야 함');
  assert.ok(calls.some((c) => c.includes('nominatim.openstreetmap.org')), '카카오 0건이면 nominatim 폴백해야 함');
  assert.equal(items.length, 1, '폴백 결과가 반환되어야 함');
  assert.equal(items[0].name, '고성 G2002');
  assert.equal(items[0].lat, 38.1);
  assert.equal(items[0].lng, 128.5);
}

// 국내 + 카카오 결과 있음 → nominatim은 호출하지 않아야 한다
{
  const calls: string[] = [];
  mockFetch(calls, [
    { place_name: '고성 G2002', road_address_name: '강원 고성군', address_name: '강원 고성군', x: '128.5', y: '38.1' },
  ], []);
  const items = await searchPlaces('고성 G2002', '강원 고성', true, 'fake-kakao-key');
  assert.ok(calls.some((c) => c.includes('dapi.kakao.com')));
  assert.ok(!calls.some((c) => c.includes('nominatim.openstreetmap.org')), '카카오 결과가 있으면 nominatim을 호출하면 안 됨');
  assert.equal(items.length, 1);
  assert.equal(items[0].lat, 38.1);
  assert.equal(items[0].lng, 128.5);
}

// 해외는 nominatim만 호출해야 한다 (카카오 호출 안 함)
{
  const calls: string[] = [];
  mockFetch(calls, [], [
    { display_name: 'Some Hotel, Phuket, Thailand', lat: '7.9', lon: '98.3' },
  ]);
  const items = await searchPlaces('Some Hotel', 'Phuket', false, 'fake-kakao-key');
  assert.ok(!calls.some((c) => c.includes('dapi.kakao.com')), '해외는 카카오를 호출하면 안 됨');
  assert.ok(calls.some((c) => c.includes('nominatim.openstreetmap.org')));
  assert.equal(items.length, 1);
}

// 둘 다 0건이면 빈 배열
{
  const calls: string[] = [];
  mockFetch(calls, [], []);
  const items = await searchPlaces('존재하지않는곳', '어딘가', true, 'fake-kakao-key');
  assert.equal(items.length, 0);
}

// 국내 + 카카오 0건 + nominatim 목적지-접미사 쿼리 0건 → q 단독으로 재시도해서 성공해야 한다
// (도로명 주소처럼 구체적인 쿼리는 목적지 접미사가 오염을 일으켜 0건이 되는 경우가 있음)
{
  const calls: string[] = [];
  globalThis.fetch = (async (url: any) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('dapi.kakao.com')) {
      return { ok: true, json: async () => ({ documents: [] }) } as any;
    }
    if (u.includes('nominatim.openstreetmap.org')) {
      // 목적지 접미사가 붙은 쿼리(콤마 포함, encodeURIComponent(',') === '%2C')는 0건으로 실패시킨다
      if (u.includes('%2C')) return { ok: true, json: async () => [] } as any;
      return {
        ok: true,
        json: async () => [
          { display_name: '강원특별자치도 고성군 죽왕면 공현진길 8, 대한민국', lat: '38.2', lon: '128.4' },
        ],
      } as any;
    }
    throw new Error('unexpected url: ' + u);
  }) as any;
  const items = await searchPlaces('강원특별자치도 고성군 죽왕면 공현진길 8', '강원 고성', true, 'fake-kakao-key');
  const nomCalls = calls.filter((c) => c.includes('nominatim.openstreetmap.org'));
  assert.equal(nomCalls.length, 2, '접미사 쿼리 실패 후 q 단독으로 1회 재시도해야 함');
  assert.ok(nomCalls[0].includes('%2C'), '첫 시도는 목적지를 접미사로 붙여야 함');
  assert.ok(!nomCalls[1].includes('%2C'), '재시도는 목적지 접미사 없이 q 단독이어야 함');
  assert.equal(items.length, 1, '단독 쿼리 재시도로 결과를 찾아야 함');
  assert.equal(items[0].lat, 38.2);
  assert.equal(items[0].lng, 128.4);
}

globalThis.fetch = realFetch;
console.log('search-place.test.ts 통과');
