// 비밀번호 변경 (분실 구제). 보안 설계: 유효한 세션 쿠키 보유 = 현재 비번으로 입장했거나
// 결제 직후 브라우저 = 소유 증명으로 간주하고, 그것만으로 변경을 허용한다(추가 현재비번 확인 없음).
// 이유: 현재 비번 확인까지 요구하면 "비번을 잃어버렸다"는 가장 흔한 케이스를 구제할 수 없다.
// 트레이드오프: 세션 쿠키가 있는 기기를 탈취당하면 비번을 바꿔치기 당할 수 있음 — 여행 카드의
// 위험도(금전/개인정보 없음, 만료 있는 공유 카드)에서는 수용 가능하다고 판단.
import { admin, json } from '../../lib/supa';
import { requireTripSession, SessEnv } from '../../lib/auth';

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  const pw = String(body?.password || '');

  const trip = await requireTripSession(request, env, token);
  if (trip instanceof Response) return trip;

  if (pw.length < 4 || pw.length > 50) return json({ error: '비밀번호는 4~50자' }, 400);

  const db = admin(env);
  const { data: hash, error: he } = await db.rpc('hash_family_pw', { pw });
  if (he || !hash) return json({ error: '해시 실패' }, 500);

  const { error } = await db.from('trips').update({ family_pw_hash: hash }).eq('id', trip.id);
  if (error) return json({ error: '저장 실패: ' + error.message }, 500);

  // 잠금 해제: 이 비번으로의 과거 실패 기록은 더 이상 의미가 없다
  await db.from('trip_sessions').delete().eq('trip_id', trip.id).eq('nickname', 'pw_fail');

  // 기존 세션 쿠키는 서명 기반이라 이번 변경과 무관하게 계속 유효함(재로그인 불필요).
  // 다만 다른 가족 구성원은 새 비밀번호로만 재입장할 수 있음을 응답으로 알려준다.
  return json({ ok: true, note: '다른 동행자는 새 비밀번호로 재입장해야 해요' });
};
