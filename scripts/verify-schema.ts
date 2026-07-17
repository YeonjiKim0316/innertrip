import assert from 'node:assert/strict';
import { makeClient, SERVICE_KEY } from './sb.ts';

const admin = makeClient(SERVICE_KEY);

const EXPECTED_TABLES = [
  'trips', 'places', 'budget', 'checklist',
  'chat_logs', 'trip_sessions',
  'archive_trips', 'archive_places',
];

async function main() {
  // 테이블 접근 확인 (service_role은 RLS bypass)
  for (const t of EXPECTED_TABLES) {
    const { error } = await admin.from(t).select('*', { count: 'exact', head: true });
    assert(!error, `테이블 ${t} 접근 실패: ${error?.message}`);
    console.log(`✅ table ${t}`);
  }

  // 함수 존재·동작 확인
  const { data: tok, error: fe } = await admin.rpc('generate_trip_token');
  assert(!fe, `generate_trip_token 호출 실패: ${fe?.message}`);
  assert(typeof tok === 'string' && tok.length === 8, `token 형식 오류: ${tok}`);
  console.log(`✅ function generate_trip_token → ${tok}`);

  const { data: hash, error: he } = await admin.rpc('hash_family_pw', { pw: 'test1234' });
  assert(!he && typeof hash === 'string', `hash_family_pw 실패: ${he?.message}`);
  const { data: ok } = await admin.rpc('verify_family_pw', { pw: 'test1234', hash });
  const { data: bad } = await admin.rpc('verify_family_pw', { pw: 'wrong', hash });
  assert(ok === true && bad === false, `verify_family_pw 검증 오류 (ok=${ok}, bad=${bad})`);
  console.log(`✅ function hash/verify_family_pw`);

  console.log('\n스키마 검증 성공');
}

main().catch((e) => { console.error('\n실패:', e.message); process.exit(1); });
