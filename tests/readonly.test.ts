import assert from 'node:assert/strict';
import { sampleTokens, isSampleToken, isReadonlyTrip } from '../functions/lib/readonly.ts';
import { canEdit } from '../functions/lib/auth.ts';

// ── sampleTokens: 기본값 sample01,sample02
{
  assert.deepEqual(sampleTokens({}), ['sample01', 'sample02']);
  assert.deepEqual(sampleTokens(undefined as any), ['sample01', 'sample02']);
}

// ── sampleTokens: env로 교체 가능 (쉼표 구분)
{
  assert.deepEqual(sampleTokens({ SAMPLE_TRIP_TOKENS: 'foo01,bar02,baz03' }), ['foo01', 'bar02', 'baz03']);
}

// ── isSampleToken: 기본 샘플 토큰 판정
{
  assert.equal(isSampleToken({}, 'sample01'), true);
  assert.equal(isSampleToken({}, 'sample02'), true);
  assert.equal(isSampleToken({}, 'abcd1234'), false, '일반 발급 토큰은 샘플이 아니어야 함');
}

// ── isSampleToken: env로 교체된 목록을 따름
{
  const env = { SAMPLE_TRIP_TOKENS: 'demo0001' };
  assert.equal(isSampleToken(env, 'demo0001'), true);
  assert.equal(isSampleToken(env, 'sample01'), false, '교체 후엔 기본 샘플 토큰이 통과되면 안 됨');
}

// ── isReadonlyTrip: 샘플이면 meta와 무관하게 readonly
{
  assert.equal(isReadonlyTrip({ meta: null }, true), true);
  assert.equal(isReadonlyTrip({ meta: { readonly: false } }, true), true, '샘플은 meta.readonly=false여도 readonly여야 함');
}

// ── isReadonlyTrip: 비샘플은 meta.readonly===true일 때만 readonly
{
  assert.equal(isReadonlyTrip({ meta: { readonly: true } }, false), true);
  assert.equal(isReadonlyTrip({ meta: { readonly: false } }, false), false);
  assert.equal(isReadonlyTrip({ meta: null }, false), false);
  assert.equal(isReadonlyTrip({}, false), false);
  assert.equal(isReadonlyTrip({ meta: { readonly: 'true' } }, false), false, '문자열 "true"는 boolean true가 아니므로 readonly가 아니어야 함(===true 엄격 비교)');
}

// ── canEdit("편집 PIN" 모델): role 'o'(편집 모드)만 허용, meta.collab은 완전히 무관해야 함
{
  // 비읽기전용 trip: role 'o'만 편집 가능
  assert.equal(canEdit({ meta: null }, 'o'), true, 'role o는 편집 가능해야 함');
  assert.equal(canEdit({ meta: null }, 'v'), false, 'role v는 편집 불가여야 함');

  // meta.collab이 true여도 role v면 여전히 편집 불가 (collab 토글은 폐지됨 — 완전히 무시되어야 함)
  assert.equal(canEdit({ meta: { collab: true } }, 'v'), false, 'collab:true여도 role v는 편집 불가여야 함(collab 폐지)');
  assert.equal(canEdit({ meta: { collab: false } }, 'o'), true, 'collab:false여도 role o는 편집 가능해야 함');

  // 읽기전용(meta.readonly===true)이면 role과 무관하게 항상 불가
  assert.equal(canEdit({ meta: { readonly: true } }, 'o'), false, '읽기전용이면 role o여도 편집 불가여야 함');
  assert.equal(canEdit({ meta: { readonly: true, collab: true } }, 'o'), false, '읽기전용이면 collab:true여도 편집 불가여야 함');
}

console.log('readonly.test.ts 통과');
