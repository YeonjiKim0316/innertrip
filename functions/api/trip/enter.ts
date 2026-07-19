// 동행자 입장: 비밀번호 검증 → 세션 쿠키.
// 무차별 대입 방지: trip당 최근 10분 실패 5회면 잠금.
// ponytail: 실패 기록을 trip_sessions에 nickname='pw_fail'로 재사용 (전용 테이블 대신)
import { Env, admin, json, getLiveTrip } from '../../lib/supa';
import { createSession, sessionCookieName, setCookieHeader } from '../../lib/session';

interface SessEnv extends Env { SESSION_SECRET: string; }

const MAX_FAILS = 5;
const WINDOW_MS = 10 * 60 * 1000;

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  const pw = String(body?.password || '');
  if (!/^[a-z0-9]{8}$/.test(token) || !pw) return json({ error: '토큰과 비밀번호 필요' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 여행이에요' }, 404);
  if (trip.is_sandbox || !trip.family_pw_hash) return json({ error: '아직 공유 설정이 안 된 여행이에요' }, 409);

  const db = admin(env);

  // 잠금 확인
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const { count: fails } = await db.from('trip_sessions')
    .select('*', { count: 'exact', head: true })
    .eq('trip_id', trip.id).eq('nickname', 'pw_fail').gte('last_seen', since);
  if ((fails ?? 0) >= MAX_FAILS) {
    return json({ error: '시도가 너무 많아요. 10분 후 다시 해주세요.' }, 429);
  }

  const { data: ok } = await db.rpc('verify_family_pw', { pw, hash: trip.family_pw_hash });
  if (!ok) {
    await db.from('trip_sessions').insert({
      trip_id: trip.id,
      anon_session_id: 'fail:' + crypto.randomUUID(),
      nickname: 'pw_fail',
    });
    return json({ error: '비밀번호가 틀렸어요' }, 401);
  }

  // 성공: 실패 기록 정리 + 입장 세션 기록(동시 접속자 파악용) + 쿠키
  await db.from('trip_sessions').delete().eq('trip_id', trip.id).eq('nickname', 'pw_fail');
  await db.from('trip_sessions').upsert({
    trip_id: trip.id,
    anon_session_id: String(body?.anonId || crypto.randomUUID()),
    nickname: String(body?.nickname || '').slice(0, 20) || null,
    last_seen: new Date().toISOString(),
  }, { onConflict: 'trip_id,anon_session_id' });

  // 비번 게이트로 입장 = 동행자(열람자). 편집은 소유자가 "함께 편집"을 켜야 가능.
  const exp = new Date(trip.expires_at);
  const sess = await createSession(env.SESSION_SECRET, token, exp, 'v');
  return new Response(JSON.stringify({ ok: true, token }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': setCookieHeader(sessionCookieName(token), sess, exp),
    },
  });
};
