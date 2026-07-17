// purge_expired_trips() 통합 테스트 — 만료 trip이 아카이브 후 삭제되는지 확인
import assert from 'node:assert/strict';
import { makeClient, SERVICE_KEY } from './sb.ts';

const admin = makeClient(SERVICE_KEY);

async function main() {
  console.log('▶ 만료된 trip 생성 (consent_archive=true)');
  const { data: token, error: tokErr } = await admin.rpc('generate_trip_token');
  assert(!tokErr && token, `trip_token 생성 실패: ${tokErr?.message}`);

  const { data: trip, error: insErr } = await admin
    .from('trips')
    .insert({
      trip_token: token,
      expires_at: new Date(Date.now() - 3600_000).toISOString(), // 1시간 전 만료
      is_sandbox: false,
      consent_archive: true,
      destination: '테스트시',
      start_date: '2026-07-01',
      end_date: '2026-07-03',
    })
    .select()
    .single();
  assert(!insErr && trip, `trip 생성 실패: ${insErr?.message}`);
  console.log(`  ✅ 만료 trip 생성 (${trip.id})`);

  console.log('\n▶ places 2건 생성');
  const { error: placeErr } = await admin.from('places').insert([
    { trip_id: trip.id, day: 1, seq: 1, name: '가장소', kind: 'sight', lat: 37.5, lng: 127.0, time: '10:00' },
    { trip_id: trip.id, day: 1, seq: 2, name: '나장소', kind: 'food' },
  ]);
  assert(!placeErr, `places 생성 실패: ${placeErr?.message}`);
  console.log('  ✅ places 2건 생성');

  console.log('\n▶ budget 1건 생성');
  const { error: budgetErr } = await admin.from('budget').insert({
    trip_id: trip.id, item: '숙소', amount: 300000,
  });
  assert(!budgetErr, `budget 생성 실패: ${budgetErr?.message}`);
  console.log('  ✅ budget 1건 생성');

  let archiveTripId: string | undefined;
  try {
    console.log('\n▶ purge_expired_trips() 호출');
    const { data: n, error: purgeErr } = await admin.rpc('purge_expired_trips');
    assert(!purgeErr, `purge_expired_trips 호출 실패: ${purgeErr?.message}`);
    assert(typeof n === 'number' && n >= 1, `purge 반환값이 1 미만: ${n}`);
    console.log(`  ✅ purge_expired_trips() → ${n}건 정리`);

    console.log('\n▶ trips에서 삭제 확인');
    const { data: afterTrip } = await admin.from('trips').select('*').eq('id', trip.id);
    assert(Array.isArray(afterTrip) && afterTrip.length === 0, 'trip이 삭제되지 않음');
    console.log('  ✅ trips → 0건 (삭제 확인)');

    console.log('\n▶ archive_trips 확인');
    const { data: archives, error: archErr } = await admin
      .from('archive_trips').select('*').eq('destination', '테스트시');
    assert(!archErr && Array.isArray(archives) && archives.length >= 1, 'archive_trips에 기록이 없음');
    const archive = archives![archives!.length - 1];
    archiveTripId = archive.id;
    assert.equal(archive.duration_days, 3, `duration_days 불일치: ${archive.duration_days}`);
    assert.equal(archive.total_budget_range, '0-50만', `total_budget_range 불일치: ${archive.total_budget_range}`);
    console.log(`  ✅ archive_trips 1건 이상, duration_days=3, total_budget_range=0-50만 (${archiveTripId})`);

    console.log('\n▶ archive_places 확인');
    const { data: archivePlaces, error: apErr } = await admin
      .from('archive_places').select('*').eq('archive_trip_id', archiveTripId);
    assert(!apErr && Array.isArray(archivePlaces) && archivePlaces.length === 2, `archive_places 2건이어야 함: ${archivePlaces?.length}`);
    console.log('  ✅ archive_places 2건');

    console.log('\n통과');
  } finally {
    if (archiveTripId) {
      console.log('\n▶ 정리 (archive_trips 삭제, cascade로 archive_places도 삭제)');
      await admin.from('archive_trips').delete().eq('id', archiveTripId);
      console.log('  ✅ 정리 완료');
    }
  }
}

main().catch((e) => { console.error('\n실패:', e.message); process.exit(1); });
