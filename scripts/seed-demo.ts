// 데모 trip 시드 — LP의 "완성 예시 구경하기" 링크(/preview.html?t=demo0000)용 고정 데이터
// is_sandbox=true + expires_at 아주 먼 미래로 설정: sandbox는 [token].ts에서 공개 열람 허용되고
// (paid trip은 세션 쿠키 없으면 401), 만료가 멀어 purge_expired_trips()에도 걸리지 않음.
// 실행: cd scripts && npx tsx seed-demo.ts
import assert from 'node:assert/strict';
import { makeClient, SERVICE_KEY } from './sb.ts';

const admin = makeClient(SERVICE_KEY);
const TOKEN = 'demo0000';

async function main() {
  console.log('▶ trips upsert (trip_token=' + TOKEN + ')');
  const { data: trip, error: tripErr } = await admin
    .from('trips')
    .upsert(
      {
        trip_token: TOKEN,
        title: '양양 서핑 & 맛집 2박3일 (예시)',
        destination: '강원도 양양',
        is_domestic: true,
        start_date: '2026-08-14',
        end_date: '2026-08-16',
        is_sandbox: true,
        expires_at: '2099-12-31T00:00:00Z',
        paid_at: new Date().toISOString(),
        payment_id: 'demo',
        family_pw_hash: null,
        consent_archive: false,
      },
      { onConflict: 'trip_token' }
    )
    .select()
    .single();
  assert(!tripErr && trip, `trips upsert 실패: ${tripErr?.message}`);
  console.log(`  ✅ trip ${trip.id}`);

  // 재실행 대비 — 기존 places/budget/checklist 정리 후 재삽입
  console.log('\n▶ 기존 places/budget/checklist 정리');
  await admin.from('places').delete().eq('trip_id', trip.id);
  await admin.from('budget').delete().eq('trip_id', trip.id);
  await admin.from('checklist').delete().eq('trip_id', trip.id);
  console.log('  ✅ 정리 완료');

  console.log('\n▶ places 10건 생성');
  const places = [
    { day: 1, seq: 1, name: '서울고속버스터미널', kind: 'transport', time: '09:00', lat: null, lng: null, memo: '양양행 버스 탑승' },
    { day: 1, seq: 2, name: '낙산사', kind: 'sight', time: '11:30', lat: 38.1254, lng: 128.6280, memo: '동해 전망 · 홍련암' },
    { day: 1, seq: 3, name: '하조대', kind: 'sight', time: '14:30', lat: 38.0221, lng: 128.7278, memo: '정자·등대·일출 명소' },
    { day: 1, seq: 4, name: '양양 시내 숙소', kind: 'hotel', time: '18:00', lat: null, lng: null, memo: '체크인' },
    { day: 2, seq: 1, name: '서피비치', kind: 'activity', time: '09:00', lat: 38.0278, lng: 128.7172, memo: '서핑 강습 2시간' },
    { day: 2, seq: 2, name: '인구해변', kind: 'sight', time: '13:00', lat: null, lng: null, memo: '산책·포토스팟' },
    { day: 2, seq: 3, name: '양양 전통시장', kind: 'food', time: '18:30', lat: null, lng: null, memo: '닭강정·물회 저녁' },
    { day: 3, seq: 1, name: '죽도해변 카페거리', kind: 'food', time: '10:00', lat: null, lng: null, memo: '브런치·커피' },
    { day: 3, seq: 2, name: '오색약수', kind: 'sight', time: '13:00', lat: null, lng: null, memo: '탄산약수 체험' },
    { day: 3, seq: 3, name: '양양시외버스터미널', kind: 'transport', time: '17:00', lat: null, lng: null, memo: '서울행 버스' },
  ].map((p) => ({ ...p, trip_id: trip.id }));
  const { error: placesErr } = await admin.from('places').insert(places);
  assert(!placesErr, `places 생성 실패: ${placesErr?.message}`);
  console.log('  ✅ places 10건 생성');

  console.log('\n▶ budget 3건 생성');
  const { error: budgetErr } = await admin.from('budget').insert([
    { trip_id: trip.id, item: '숙소 (2박)', amount: 240000, memo: '양양 시내 숙소' },
    { trip_id: trip.id, item: '서핑 강습', amount: 80000, memo: '서피비치 2시간 강습' },
    { trip_id: trip.id, item: '식비', amount: 150000, memo: '3일치 예상' },
  ]);
  assert(!budgetErr, `budget 생성 실패: ${budgetErr?.message}`);
  console.log('  ✅ budget 3건 생성');

  console.log('\n▶ checklist 4건 생성');
  const { error: ckErr } = await admin.from('checklist').insert([
    { trip_id: trip.id, text: '래시가드·수영복', done: false },
    { trip_id: trip.id, text: '자외선 차단제', done: false },
    { trip_id: trip.id, text: '여벌 옷·수건', done: false },
    { trip_id: trip.id, text: '버스 예매 확인', done: false },
  ]);
  assert(!ckErr, `checklist 생성 실패: ${ckErr?.message}`);
  console.log('  ✅ checklist 4건 생성');

  console.log(`\n통과 — /preview.html?t=${TOKEN} 에서 확인하세요`);
}

main().catch((e) => { console.error('\n실패:', e.message); process.exit(1); });
