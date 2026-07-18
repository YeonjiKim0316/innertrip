import { Env, admin, json, getLiveTrip } from '../../lib/supa';
import { verifySession, getCookie, sessionCookieName } from '../../lib/session';

interface SessEnv extends Env { SESSION_SECRET: string; }

export const onRequestGet: PagesFunction<SessEnv> = async ({ params, env, request }) => {
  const token = String(params.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);

  // sandbox(미리보기)는 공개, paid는 세션 쿠키 필수
  if (!trip.is_sandbox) {
    const sess = getCookie(request, sessionCookieName(token));
    const valid = await verifySession(env.SESSION_SECRET, sess);
    if (valid !== token) return json({ error: '입장이 필요해요', needAuth: true }, 401);
  }

  const db = admin(env);
  const since = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const [{ data: places }, { data: budget }, { data: checklist }, { count: activeCount }] = await Promise.all([
    db.from('places').select('*').eq('trip_id', trip.id).order('day').order('seq'),
    db.from('budget').select('*').eq('trip_id', trip.id),
    db.from('checklist').select('*').eq('trip_id', trip.id),
    db.from('trip_sessions').select('*', { count: 'exact', head: true })
      .eq('trip_id', trip.id).neq('nickname', 'pw_fail').gte('last_seen', since),
  ]);

  // 민감 필드 제외
  const { family_pw_hash, payment_id, owner_id, ...safeTrip } = trip;
  return json({ trip: safeTrip, places: places || [], budget: budget || [], checklist: checklist || [], activeCount: activeCount || 0 });
};
