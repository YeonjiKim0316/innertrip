import assert from 'node:assert/strict';
import { geocodeOne, GeoBudget, cacheKey, cleanPlaceName } from '../functions/lib/geocode.ts';

// budget이 0이면 fetch 없이 즉시 null을 반환해야 한다 (Cloudflare Workers subrequest 50개 제한 대비)
const zeroBudget: GeoBudget = { left: 0 };
const r1 = await geocodeOne('낙산사', '양양', true, '', null, zeroBudget);
assert.equal(r1, null, 'budget 0이면 null이어야 함');
assert.equal(zeroBudget.left, 0, 'budget 0이면 fetch가 발생하지 않아 left가 그대로여야 함');

// kakaoKey가 없으므로 kakao 시도는 전부 건너뛰고 nominatim 폴백 1회만 소비해야 한다
const oneBudget: GeoBudget = { left: 1 };
await geocodeOne('낙산사', '양양', true, '', null, oneBudget);
assert.equal(oneBudget.left, 0, 'nominatim 폴백 1회만 소모해야 함 (left: 1 -> 0)');

// 지난 deadline(과거 시각)이 설정된 budget은 left가 남아있어도 fetch를 시도하지 않아야 하고,
// "시도 안 함"이므로 miss로 캐시에 남으면 안 된다 (진짜 실패만 기억한다는 원칙 유지).
{
  const store = new Map<string, any>();
  const db = {
    from(_table: string) {
      return {
        select(_fields: string) {
          return {
            eq(_col: string, val: string) {
              return {
                gte(_col2: string, _val2: string) {
                  return { async maybeSingle() { return { data: store.get(val) ?? null }; } };
                },
              };
            },
          };
        },
        async upsert(row: any) { store.set(row.key, row); return { data: row, error: null }; },
      };
    },
  };
  const expiredBudget: GeoBudget = { left: 30, deadline: Date.now() - 1000 };
  const r3 = await geocodeOne('낙산사', '양양', true, '', null, expiredBudget, db);
  assert.equal(r3, null, '지난 deadline이면 null이어야 함');
  assert.equal(expiredBudget.left, 30, '지난 deadline이면 fetch가 발생하지 않아 left가 그대로여야 함');
  const key = cacheKey(cleanPlaceName('낙산사'), '양양');
  assert.equal(store.get(key), undefined, 'deadline 초과로 건너뛴 장소는 miss로 캐시되면 안 됨');
}

console.log('geocode-budget.test.ts 통과');
