import assert from 'node:assert/strict';
import { cachePreload, cacheFlush, cacheKey, cleanPlaceName, geocodeOne, GeoBudget } from '../functions/lib/geocode.ts';

// 메모리 Map 기반 supabase 흉내 mock.
// cachePreload가 실제로 쓰는 체인: from('geocode_cache').select(...).in('key', keys).gte(...) → { data: [...] }
// cacheFlush가 쓰는 체인: from('geocode_cache').upsert(rows: array)
function makeMockDb(seed: Record<string, any> = {}) {
  const store = new Map<string, any>(Object.entries(seed));
  let inCalls = 0;
  let upsertCalls = 0;
  const db = {
    from(_table: string) {
      return {
        select(_fields: string) {
          return {
            in(_col: string, keys: string[]) {
              inCalls++;
              return {
                async gte(_col2: string, _val2: string) {
                  const data = keys.map((k) => store.get(k)).filter(Boolean);
                  return { data };
                },
              };
            },
          };
        },
        async upsert(rowOrRows: any) {
          upsertCalls++;
          const rows = Array.isArray(rowOrRows) ? rowOrRows : [rowOrRows];
          for (const row of rows) {
            store.set(row.key, { ...row, created_at: row.created_at ?? new Date().toISOString() });
          }
          return { data: rowOrRows, error: null };
        },
      };
    },
  };
  return { db, store, getInCalls: () => inCalls, getUpsertCalls: () => upsertCalls };
}

// ── cachePreload: 성공·miss·만료 판정
{
  const keySuccess = cacheKey('낙산사', '양양');
  const keyMissFresh = cacheKey('없는곳', '양양');
  const keyMissStale = cacheKey('오래된없는곳', '양양');
  const keyAbsent = cacheKey('전혀없는키', '양양');

  const fresh = new Date().toISOString();
  const stale = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(); // 25시간 전 (miss TTL 24h 초과)

  const { db, getInCalls } = makeMockDb({
    [keySuccess]: { key: keySuccess, lat: 38.12, lng: 128.62, provider: 'kakao', created_at: fresh },
    [keyMissFresh]: { key: keyMissFresh, lat: 0, lng: 0, provider: 'miss', created_at: fresh },
    [keyMissStale]: { key: keyMissStale, lat: 0, lng: 0, provider: 'miss', created_at: stale },
  });

  const cache = await cachePreload(db, [keySuccess, keyMissFresh, keyMissStale, keyAbsent]);

  assert.equal(getInCalls(), 1, 'cachePreload는 DB fetch 1회만 써야 함');

  const hit = cache.hits.get(keySuccess);
  assert(hit && typeof hit === 'object', '성공 좌표는 Coord 객체여야 함');
  assert.equal((hit as any).lat, 38.12);
  assert.equal((hit as any).lng, 128.62);

  assert.equal(cache.hits.get(keyMissFresh), 'miss', '24시간 이내 miss는 miss로 판정되어야 함');
  assert.equal(cache.hits.has(keyMissStale), false, '24시간 지난 miss는 만료로 취급해 hits에 없어야 함');
  assert.equal(cache.hits.has(keyAbsent), false, '캐시에 없는 키는 hits에 없어야 함');
  assert.equal(cache.pending.length, 0, '프리로드 직후엔 pending이 비어있어야 함');

  console.log('geo-batch.test.ts: cachePreload 성공·miss·만료 판정 통과');
}

// ── cacheFlush: pending을 1회 upsert
{
  const { db, store, getUpsertCalls } = makeMockDb();
  const keyA = cacheKey('장소A', '양양');
  const keyB = cacheKey('장소B', '양양');
  const cache = {
    hits: new Map(),
    pending: [
      { key: keyA, lat: 1.1, lng: 2.2, provider: 'kakao' },
      { key: keyB, lat: 0, lng: 0, provider: 'miss' },
    ],
  };

  await cacheFlush(db, cache);

  assert.equal(getUpsertCalls(), 1, 'cacheFlush는 pending 전체를 upsert 1회로 처리해야 함');
  assert(store.get(keyA), '장소A가 저장되어야 함');
  assert.equal(store.get(keyA).lat, 1.1);
  assert(store.get(keyB), '장소B(miss)가 저장되어야 함');
  assert.equal(store.get(keyB).provider, 'miss');

  // pending이 비어있으면 upsert를 호출하지 않아야 함
  const { db: db2, getUpsertCalls: getUpsertCalls2 } = makeMockDb();
  await cacheFlush(db2, { hits: new Map(), pending: [] });
  assert.equal(getUpsertCalls2(), 0, 'pending이 비어있으면 upsert를 호출하지 않아야 함');

  console.log('geo-batch.test.ts: cacheFlush 배치 upsert 통과');
}

// ── geocodeOne: cache 히트 시 fetch 0회(budget 불변)
{
  const name = '낙산사';
  const destination = '양양';
  const key = cacheKey(cleanPlaceName(name), destination);

  // 성공 캐시 히트
  const cacheHit = { hits: new Map([[key, { lat: 38.12, lng: 128.62 }]]), pending: [] };
  const budget1: GeoBudget = { left: 5 };
  const r1 = await geocodeOne(name, destination, true, '', null, budget1, undefined, cacheHit);
  assert(r1, '캐시 히트면 좌표를 반환해야 함');
  assert.equal(r1!.lat, 38.12);
  assert.equal(r1!.lng, 128.62);
  assert.equal(budget1.left, 5, '캐시 히트는 fetch를 하지 않아 budget이 그대로여야 함');

  // miss 캐시 히트
  const cacheMiss = { hits: new Map([[key, 'miss' as const]]), pending: [] };
  const budget2: GeoBudget = { left: 5 };
  const r2 = await geocodeOne(name, destination, true, '', null, budget2, undefined, cacheMiss);
  assert.equal(r2, null, 'miss 캐시 히트는 null이어야 함');
  assert.equal(budget2.left, 5, 'miss 캐시 히트도 fetch를 하지 않아 budget이 그대로여야 함');

  console.log('geo-batch.test.ts: geocodeOne 캐시 히트 시 fetch 0회 통과');
}

console.log('geo-batch.test.ts 통과');
