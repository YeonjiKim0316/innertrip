import assert from 'node:assert/strict';
import { geocodeOne, GeoBudget } from '../functions/lib/geocode.ts';

// 메모리 Map 기반 supabase 흉내 mock (geocode-negcache.test.ts와 동일 패턴).
function makeMockDb() {
  const store = new Map<string, any>();
  const db = {
    from(_table: string) {
      return {
        select(_fields: string) {
          return {
            eq(_col: string, val: string) {
              return {
                gte(_col2: string, _val2: string) {
                  return {
                    async maybeSingle() {
                      const row = store.get(val);
                      return { data: row ?? null };
                    },
                  };
                },
              };
            },
          };
        },
        async upsert(row: any) {
          store.set(row.key, { ...row, created_at: row.created_at ?? new Date().toISOString() });
          return { data: row, error: null };
        },
      };
    },
  };
  return { db, store };
}

// 울진(destination center) 근방 좌표
const ULJIN_CENTER = { lat: 36.993, lng: 129.4 };
// 서울(약 200km 이상 떨어짐) 좌표 — 동명 오매칭 시나리오
const SEOUL_COORD = { lat: 37.5665, lng: 126.978 };
// 울진 반경 30km 내 좌표(정상 매칭)
const NEARBY_COORD = { lat: 37.2, lng: 129.35 };

function mockFetchReturning(coord: { lat: number; lng: number }) {
  return (async (_url: string) => ({
    ok: true,
    json: async () => [{ lat: String(coord.lat), lon: String(coord.lng) }],
  })) as any;
}

// ── ① center에서 200km 이상 떨어진 결과는 버려지고 null 반환, miss로도 저장되지 않아야 함
{
  const { db, store } = makeMockDb();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetchReturning(SEOUL_COORD);
  try {
    const budget: GeoBudget = { left: 5 };
    const r = await geocodeOne('불국사', '울진', true, '', ULJIN_CENTER, budget, db);
    assert.equal(r, null, '목적지 반경(80km) 밖 결과는 오매칭으로 버려져 null이어야 함');

    const cacheKeyMod = await import('../functions/lib/geocode.ts');
    const key = cacheKeyMod.cacheKey('불국사', '울진');
    assert.equal(store.get(key), undefined, '오매칭 배제는 miss로 캐시되면 안 됨(재시도 여지를 남겨야 함)');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ── ② 반경 내(30km) 결과는 정상 통과해야 함
{
  const { db } = makeMockDb();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetchReturning(NEARBY_COORD);
  try {
    const budget: GeoBudget = { left: 5 };
    const r = await geocodeOne('망양정', '울진', true, '', ULJIN_CENTER, budget, db);
    assert(r, '반경 내 결과는 통과해야 함');
    assert.equal(r!.lat, NEARBY_COORD.lat);
    assert.equal(r!.lng, NEARBY_COORD.lng);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ── ③ 출발지/집결지 이름('양재역')은 목적지 반경 밖이어도 허용되어야 함
{
  const { db } = makeMockDb();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetchReturning(SEOUL_COORD);
  try {
    const budget: GeoBudget = { left: 5 };
    const r = await geocodeOne('양재역', '울진', true, '', ULJIN_CENTER, budget, db);
    assert(r, "출발지성 이름('양재역')은 반경 가드를 스킵하고 통과해야 함");
    assert.equal(r!.lat, SEOUL_COORD.lat);
    assert.equal(r!.lng, SEOUL_COORD.lng);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ── ④ center가 없으면(geocodeArea 실패 등) 반경 가드 자체를 스킵해야 함
{
  const { db } = makeMockDb();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockFetchReturning(SEOUL_COORD);
  try {
    const budget: GeoBudget = { left: 5 };
    const r = await geocodeOne('불국사', '울진', true, '', null, budget, db);
    assert(r, 'center가 없으면 바운드할 기준이 없어 가드를 스킵하고 결과를 그대로 반환해야 함');
    assert.equal(r!.lat, SEOUL_COORD.lat);
    assert.equal(r!.lng, SEOUL_COORD.lng);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log('geocode-region.test.ts 통과');
