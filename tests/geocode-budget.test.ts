import assert from 'node:assert/strict';
import { geocodeOne, GeoBudget } from '../functions/lib/geocode.ts';

// budget이 0이면 fetch 없이 즉시 null을 반환해야 한다 (Cloudflare Workers subrequest 50개 제한 대비)
const zeroBudget: GeoBudget = { left: 0 };
const r1 = await geocodeOne('낙산사', '양양', true, '', null, zeroBudget);
assert.equal(r1, null, 'budget 0이면 null이어야 함');
assert.equal(zeroBudget.left, 0, 'budget 0이면 fetch가 발생하지 않아 left가 그대로여야 함');

// kakaoKey가 없으므로 kakao 시도는 전부 건너뛰고 nominatim 폴백 1회만 소비해야 한다
const oneBudget: GeoBudget = { left: 1 };
await geocodeOne('낙산사', '양양', true, '', null, oneBudget);
assert.equal(oneBudget.left, 0, 'nominatim 폴백 1회만 소모해야 함 (left: 1 -> 0)');

console.log('geocode-budget.test.ts 통과');
