import 'dotenv/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = process.env.SUPABASE_URL!;
const anonKey = process.env.SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE!;
if (!url || !anonKey || !serviceKey) throw new Error('SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE 필요');

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

async function createTestUser(email: string): Promise<{ id: string; client: SupabaseClient }> {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: 'TestPassword123!',
    email_confirm: true,
  });
  assert(!error && data.user, `유저 생성 실패: ${error?.message}`);

  const user = createClient(url, anonKey, { auth: { persistSession: false } });
  const { error: loginErr } = await user.auth.signInWithPassword({
    email,
    password: 'TestPassword123!',
  });
  assert(!loginErr, `로그인 실패: ${loginErr?.message}`);
  return { id: data.user!.id, client: user };
}

async function main() {
  const runId = randomUUID().slice(0, 8);
  console.log('▶ 테스트 유저 A, B 생성');
  const userA = await createTestUser(`test-a-${runId}@example.com`);
  const userB = await createTestUser(`test-b-${runId}@example.com`);

  try {
    // ── 시나리오 1: A가 trip 생성·조회
    console.log('\n▶ 시나리오 1: A가 trip 생성·조회');
    const { data: tokA } = await userA.client.rpc('generate_trip_token');
    const { data: tripA, error: insErrA } = await userA.client
      .from('trips')
      .insert({
        owner_id: userA.id,
        trip_token: tokA,
        title: 'A의 여행',
        destination: '교토',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        is_sandbox: false,
      })
      .select()
      .single();
    assert(!insErrA && tripA, `A trip 생성 실패: ${insErrA?.message}`);
    console.log(`  ✅ A가 trip 생성 (${tripA.id})`);

    const { data: readSelf, error: readErr } = await userA.client
      .from('trips').select('*').eq('id', tripA.id).single();
    assert(!readErr && readSelf?.id === tripA.id, 'A가 자기 trip 조회 실패');
    console.log('  ✅ A가 자기 trip 조회 성공');

    // ── 시나리오 2: B는 A의 trip 조회 못함
    console.log('\n▶ 시나리오 2: B가 A의 trip 조회 → 차단');
    const { data: crossRead } = await userB.client
      .from('trips').select('*').eq('id', tripA.id);
    assert(Array.isArray(crossRead) && crossRead.length === 0,
      `RLS 실패: B가 A의 trip을 조회함! → ${JSON.stringify(crossRead)}`);
    console.log('  ✅ B → 0건 (격리 성공)');

    // ── 시나리오 3: places 격리
    console.log('\n▶ 시나리오 3: places 격리');
    const { error: placeErr } = await userA.client
      .from('places')
      .insert({ trip_id: tripA.id, name: '킨카쿠지', kind: 'sight', day: 1, seq: 1 });
    assert(!placeErr, `A places insert 실패: ${placeErr?.message}`);

    const { data: crossPlaces } = await userB.client
      .from('places').select('*').eq('trip_id', tripA.id);
    assert(Array.isArray(crossPlaces) && crossPlaces.length === 0,
      'RLS 실패: B가 A의 places를 조회함');
    console.log('  ✅ B → places 0건');

    // ── 시나리오 4: 익명은 sandbox만 insert 가능
    console.log('\n▶ 시나리오 4: 익명 sandbox 생성 vs paid 차단');
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    const { data: sb, error: sbErr } = await anon.rpc('create_sandbox_trip');
    assert(!sbErr && sb, `익명 sandbox 생성(rpc) 실패: ${sbErr?.message}`);
    console.log(`  ✅ 익명 create_sandbox_trip → ${JSON.stringify(sb)}`);

    const { data: anonTok2 } = await anon.rpc('generate_trip_token');
    const { error: anonPaidErr } = await anon
      .from('trips')
      .insert({
        trip_token: anonTok2,
        expires_at: new Date(Date.now() + 1800_000).toISOString(),
        is_sandbox: false,   // 익명이 paid로 생성 시도
      });
    assert(anonPaidErr, 'RLS 실패: 익명이 paid trip 생성 성공함!');
    console.log(`  ✅ 익명 paid 생성 → 차단 (${anonPaidErr!.message.slice(0, 60)})`);

    // ── 시나리오 5: 익명은 trip_sessions 접근 불가 (기본 deny)
    console.log('\n▶ 시나리오 5: trip_sessions 기본 deny');
    const { data: sessRead } = await anon.from('trip_sessions').select('*').limit(1);
    assert(Array.isArray(sessRead) && sessRead.length === 0, 'RLS 실패: 익명이 trip_sessions 조회함');
    console.log('  ✅ 익명 trip_sessions → 0건');

    console.log('\n모든 RLS 시나리오 통과 ✨');
  } finally {
    console.log('\n▶ 테스트 유저 정리');
    await admin.auth.admin.deleteUser(userA.id);
    await admin.auth.admin.deleteUser(userB.id);
    console.log('  ✅ 정리 완료');
  }
}

main().catch((e) => { console.error('\n실패:', e.message); process.exit(1); });
