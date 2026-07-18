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

globalThis.fetch = realFetch;
console.log('search-place.test.ts 통과');
