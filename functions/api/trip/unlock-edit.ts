// 편집 모드 진입: 편집 PIN 검증 → role 'o' 세션 쿠키 재발급.
// 공유 비밀번호로 이미 열람 중인 사람이 편집 PIN을 알면 이 API로 편집 모드로 전환한다.
// 무차별 대입 방지: enter.ts와 동일한 패턴 — trip당 최근 10분 실패 5회면 잠금.
// ponytail: 실패 기록을 trip_sessions에 nickname='pin_fail'로 재사용 (전용 테이블 대신)
import { Env, admin, json, getLiveTrip } from '../../lib/supa';
import { createSession, sessionCookieName, setCookieHeader } from '../../lib/session';

interface SessEnv extends Env { SESSION_SECRET: string; }

const MAX_FAILS = 5;
const WINDOW_MS = 10 * 60 * 1000;

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  const pin = String(body?.pin || '');
  if (!/^[a-z0-9]{8}$/.test(token) || !pin) return json({ error: '토큰과 편집 PIN 필요' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 여행이에요' }, 404);
  if (!trip.edit_pin_hash) return json({ error: '편집 PIN이 설정되지 않았어요' }, 409);

  const db = admin(env);

  // 잠금 확인
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const { count: fails } = await db.from('trip_sessions')
    .select('*', { count: 'exact', head: true })
    .eq('trip_id', trip.id).eq('nickname', 'pin_fail').gte('last_seen', since);
  if ((fails ?? 0) >= MAX_FAILS) {
    return json({ error: '시도가 너무 많아요. 10분 후 다시 해주세요.' }, 429);
  }

  const { data: ok } = await db.rpc('verify_family_pw', { pw: pin, hash: trip.edit_pin_hash });
  if (!ok) {
    await db.from('trip_sessions').insert({
      trip_id: trip.id,
      anon_session_id: 'fail:' + crypto.randomUUID(),
      nickname: 'pin_fail',
    });
    return json({ error: '편집 PIN이 틀렸어요' }, 401);
  }

  // 성공: 실패 기록 정리 + role 'o' 세션 재발급(편집 모드 전환)
  await db.from('trip_sessions').delete().eq('trip_id', trip.id).eq('nickname', 'pin_fail');

  const exp = new Date(trip.expires_at);
  const sess = await createSession(env.SESSION_SECRET, token, exp, 'o');
  return new Response(JSON.stringify({ ok: true, token }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': setCookieHeader(sessionCookieName(token), sess, exp),
    },
  });
};
