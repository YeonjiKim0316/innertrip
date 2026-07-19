import assert from 'node:assert/strict';
import { isRateLimited, checkLimits, clientIp, RateRule } from '../functions/lib/ratelimit.ts';

// 메모리 Map 기반 rl_incr mock. 실제 supabase.rpc('rl_incr', {p_key, p_bucket})를 흉내낸다.
function makeMockDb(opts: { fail?: boolean } = {}) {
  const counts = new Map<string, number>();
  const db = {
    async rpc(fn: string, params: any) {
      assert.equal(fn, 'rl_incr', 'rl_incr RPC를 호출해야 함');
      if (opts.fail) return { data: null, error: { message: 'db down' } };
      const k = `${params.p_key}::${params.p_bucket}`;
      const c = (counts.get(k) ?? 0) + 1;
      counts.set(k, c);
      return { data: c, error: null };
    },
  };
  return { db, counts };
}

// mock db.rpc 자체가 throw하는 경우 (네트워크 예외 등)
function makeThrowingDb() {
  return {
    async rpc() {
      throw new Error('network down');
    },
  };
}

// ── isRateLimited: max 이하는 통과
{
  const { db } = makeMockDb();
  const rule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 3 };
  for (let i = 1; i <= 3; i++) {
    const blocked = await isRateLimited(db, '1.2.3.4', rule);
    assert.equal(blocked, false, `${i}번째 호출은 max(3) 이하이므로 통과해야 함`);
  }
}

// ── isRateLimited: max 초과 시 차단
{
  const { db } = makeMockDb();
  const rule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 2 };
  assert.equal(await isRateLimited(db, '9.9.9.9', rule), false, '1번째: 통과');
  assert.equal(await isRateLimited(db, '9.9.9.9', rule), false, '2번째: 통과 (count==max)');
  assert.equal(await isRateLimited(db, '9.9.9.9', rule), true, '3번째: count(3) > max(2)로 차단되어야 함');
}

// ── isRateLimited: IP가 다르면 서로 영향 없음 (키가 IP별로 분리됨)
{
  const { db } = makeMockDb();
  const rule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 1 };
  assert.equal(await isRateLimited(db, '1.1.1.1', rule), false);
  assert.equal(await isRateLimited(db, '2.2.2.2', rule), false, '다른 IP는 별도 카운터를 가져야 함');
}

// ── isRateLimited: DB 오류 시 fail-open (차단하지 않음)
{
  const { db } = makeMockDb({ fail: true });
  const rule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 1 };
  assert.equal(await isRateLimited(db, '1.2.3.4', rule), false, 'DB 오류(error 반환)는 fail-open이어야 함');
}

// ── isRateLimited: rpc 자체가 throw해도 fail-open
{
  const db = makeThrowingDb();
  const rule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 1 };
  assert.equal(await isRateLimited(db, '1.2.3.4', rule), false, 'rpc throw도 fail-open이어야 함');
}

// ── checkLimits: IP룰+전역룰 병행 — 둘 다 여유 있으면 통과
{
  const { db } = makeMockDb();
  const ipRule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 10 };
  const globalRule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 300 };
  const blocked = await checkLimits(db, '3.3.3.3', [
    { rule: ipRule, scope: 'ip' },
    { rule: globalRule, scope: 'global' },
  ]);
  assert.equal(blocked, false);
}

// ── checkLimits: IP룰만 초과해도 전체 차단
{
  const { db } = makeMockDb();
  const ipRule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 1 };
  const globalRule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 300 };
  // IP 룰을 먼저 소진시킨다 (동일 db, 동일 rl_key:ip 카운터를 두 번째 호출에서 재사용)
  await checkLimits(db, '4.4.4.4', [{ rule: ipRule, scope: 'ip' }]);
  const blocked = await checkLimits(db, '4.4.4.4', [
    { rule: ipRule, scope: 'ip' },
    { rule: globalRule, scope: 'global' },
  ]);
  assert.equal(blocked, true, 'IP룰(count 2 > max 1) 초과로 전체가 차단되어야 함');
}

// ── checkLimits: 전역룰만 초과해도 차단 (IP별로는 여유 있어도)
{
  const { db } = makeMockDb();
  const ipRule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 100 };
  const globalRule: RateRule = { key: 'chat_sandbox', windowSec: 3600, max: 1 };
  await checkLimits(db, '5.5.5.1', [{ rule: globalRule, scope: 'global' }]); // 전역 카운터 1 소진
  const blocked = await checkLimits(db, '5.5.5.2', [
    { rule: ipRule, scope: 'ip' },
    { rule: globalRule, scope: 'global' },
  ]);
  assert.equal(blocked, true, '다른 IP라도 전역 카운터(count 2 > max 1) 초과면 차단되어야 함');
}

// ── clientIp: CF-Connecting-IP 헤더 사용, 없으면 'unknown'
{
  const withIp = new Request('https://example.com', { headers: { 'CF-Connecting-IP': '8.8.8.8' } });
  assert.equal(clientIp(withIp), '8.8.8.8');
  const withoutIp = new Request('https://example.com');
  assert.equal(clientIp(withoutIp), 'unknown');
}

console.log('ratelimit.test.ts 통과');
