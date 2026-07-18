import assert from 'node:assert/strict';
import { geocodeOne, GeoBudget } from '../functions/lib/geocode.ts';

// 메모리 Map 기반 supabase 흉내 mock.
// geocode.ts가 실제로 쓰는 체인만 구현한다: from('geocode_cache').select(...).eq(...).gte(...).maybeSingle(), 그리고 upsert(...)
function makeMockDb() {
  const store = new Map<string, any>(); // key -> { key, lat, lng, provider, created_at }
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

// ── 시나리오 1: 존재하지 않는 장소 → 검색 실패 → miss로 캐시에 남아야 함
const { db, store } = makeMockDb();
const budget: GeoBudget = { left: 5 };
const r1 = await geocodeOne('zzz존재안함9999', '양양', true, '', null, budget, db);
assert.equal(r1, null, '존재하지 않는 장소는 null이어야 함');
// 접미사 쿼리 실패 후 이름 단독 쿼리까지 폴백하므로 nominatim 2회 소비해야 함
assert.equal(budget.left, 3, '국내+kakaoKey 없음 → nominatim 2회(접미사 실패+단독명 실패) 소비해야 함 (5 -> 3)');

const cacheKeyMod = await import('../functions/lib/geocode.ts');
const key = cacheKeyMod.cacheKey('zzz존재안함9999', '양양');
const missRow = store.get(key);
assert(missRow, 'miss 행이 캐시에 저장되어야 함');
assert.equal(missRow.provider, 'miss', "provider가 'miss'여야 함");
assert.equal(Number(missRow.lat), 0, 'miss 좌표 lat은 0이어야 함');
assert.equal(Number(missRow.lng), 0, 'miss 좌표 lng은 0이어야 함');

// ── 시나리오 2: 같은 호출을 다시 실행하면 miss 캐시를 맞아 fetch 없이 즉시 null이어야 함
const budgetBefore = budget.left;
const r2 = await geocodeOne('zzz존재안함9999', '양양', true, '', null, budget, db);
assert.equal(r2, null, 'miss 캐시가 있으면 null이어야 함');
assert.equal(budget.left, budgetBefore, 'miss 캐시 히트는 fetch를 하지 않아 budget이 그대로여야 함');

// ── 시나리오 3: mock에 성공 좌표를 심어두면(예: 나중에 다른 provider가 채움) Coord를 반환해야 함
store.set(key, { key, lat: 38.05, lng: 128.62, provider: 'nominatim', created_at: new Date().toISOString() });
const budgetBefore3 = budget.left;
const r3 = await geocodeOne('zzz존재안함9999', '양양', true, '', null, budget, db);
assert(r3, '캐시에 성공 좌표가 있으면 Coord를 반환해야 함');
assert.equal(r3!.lat, 38.05);
assert.equal(r3!.lng, 128.62);
assert.equal(budget.left, budgetBefore3, '캐시 히트는 fetch를 하지 않아 budget이 그대로여야 함');

// ── 시나리오 4(보너스): budget 소진으로 시도조차 못 한 경우엔 miss를 남기면 안 됨
const { db: db2, store: store2 } = makeMockDb();
const zeroBudget: GeoBudget = { left: 0 };
const r4 = await geocodeOne('또다른미존재장소8888', '양양', true, '', null, zeroBudget, db2);
assert.equal(r4, null);
const key4 = cacheKeyMod.cacheKey('또다른미존재장소8888', '양양');
assert.equal(store2.get(key4), undefined, 'budget 소진으로 시도 못 한 경우엔 miss를 남기지 않아야 함');

// ── 시나리오 5(보너스): 24시간 지난 miss는 만료 취급 → 재시도(fetch)해야 함
const { db: db3, store: store3 } = makeMockDb();
const key5 = cacheKeyMod.cacheKey('오래된미존재장소7777', '양양');
const staleCreatedAt = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(); // 25시간 전
store3.set(key5, { key: key5, lat: 0, lng: 0, provider: 'miss', created_at: staleCreatedAt });
const budget5: GeoBudget = { left: 3 };
await geocodeOne('오래된미존재장소7777', '양양', true, '', null, budget5, db3);
assert.equal(budget5.left, 1, '24시간 지난 miss는 만료로 취급해 다시 fetch를 시도해야 함 (nominatim 2회: 3 -> 1)');

console.log('geocode-negcache.test.ts 통과');
