import assert from 'node:assert/strict';
import { geocodeOne, type GeoBudget, type NaverKeys } from '../functions/lib/geocode.ts';

const realFetch = globalThis.fetch;

function mockFetch(calls: { url: string; headers: Record<string, string> }[]) {
  globalThis.fetch = (async (url: any, opts: any) => {
    const u = String(url);
    calls.push({ url: u, headers: (opts && opts.headers) || {} });
    if (u.includes('dapi.kakao.com')) {
      return { ok: true, json: async () => ({ documents: [] }) } as any; // 카카오는 항상 0건 (쿼터 소진 상황 재현)
    }
    if (u.includes('openapi.naver.com')) {
      return {
        ok: true,
        json: async () => ({
          items: [
            {
              title: '<b>테스트</b> 카페',
              roadAddress: '강원 양양군 테스트로 1',
              mapx: '1270000000', // WGS84 * 1e7 → lng 127.0
              mapy: '380000000',  // WGS84 * 1e7 → lat 38.0
            },
          ],
        }),
      } as any;
    }
    if (u.includes('nominatim.openstreetmap.org')) {
      return { ok: true, json: async () => [] } as any; // 여기까지 오면 안 됨(naver가 먼저 성공)
    }
    throw new Error('unexpected url: ' + u);
  }) as any;
}

// ① 네이버 키가 있으면: 카카오 3회(centeк 없어 2회만 실제 실행) 실패 후 nominatim 가기 전에
// 네이버 지역검색이 나가야 하고, mapx/mapy(WGS84 × 1e7 정수 문자열) → lng/lat 변환이 맞아야 한다.
{
  const calls: { url: string; headers: Record<string, string> }[] = [];
  mockFetch(calls);
  const naver: NaverKeys = { id: 'test-id', secret: 'test-secret' };
  const budget: GeoBudget = { left: 5 };

  const r = await geocodeOne('테스트 카페', '양양', true, 'fake-kakao-key', null, budget, undefined, undefined, naver);

  assert.ok(calls.some((c) => c.url.includes('dapi.kakao.com')), '카카오를 먼저 시도해야 함');
  const naverCalls = calls.filter((c) => c.url.includes('openapi.naver.com'));
  assert.equal(naverCalls.length, 1, '카카오 실패 후 네이버를 정확히 1회 시도해야 함');
  assert.ok(!calls.some((c) => c.url.includes('nominatim.openstreetmap.org')), '네이버가 성공했으면 nominatim은 호출하면 안 됨');

  // 호출 순서: 카카오가 네이버보다 먼저 나가야 한다
  const kakaoIdx = calls.findIndex((c) => c.url.includes('dapi.kakao.com'));
  const naverIdx = calls.findIndex((c) => c.url.includes('openapi.naver.com'));
  assert.ok(kakaoIdx < naverIdx, '카카오 실패 후 네이버로 폴백하는 순서여야 함');

  // 헤더에 네이버 클라이언트 자격증명이 실려야 한다
  assert.equal(naverCalls[0].headers['X-Naver-Client-Id'], 'test-id');
  assert.equal(naverCalls[0].headers['X-Naver-Client-Secret'], 'test-secret');

  assert.ok(r, '네이버 결과로 좌표를 찾아야 함');
  assert.equal(r!.lng, 127.0, 'mapx(1270000000) / 1e7 = 127.0 이어야 함');
  assert.equal(r!.lat, 38.0, 'mapy(380000000) / 1e7 = 38.0 이어야 함');
}

// ② 네이버 키가 없으면(undefined): 네이버 fetch가 아예 나가면 안 되고, 조용히 다음 단계(nominatim)로 넘어가야 한다.
{
  const calls: { url: string; headers: Record<string, string> }[] = [];
  mockFetch(calls);
  const budget: GeoBudget = { left: 5 };

  const r = await geocodeOne('테스트 카페', '양양', true, 'fake-kakao-key', null, budget /* naver 생략 */);

  assert.ok(!calls.some((c) => c.url.includes('openapi.naver.com')), '네이버 키가 없으면 네이버 fetch가 전혀 없어야 함');
  assert.ok(calls.some((c) => c.url.includes('nominatim.openstreetmap.org')), '네이버를 건너뛰고 nominatim으로 넘어가야 함');
  assert.equal(r, null, '카카오·네이버(스킵)·nominatim 모두 실패하면 null이어야 함');
}

globalThis.fetch = realFetch;
console.log('geocode-naver.test.ts 통과');
