import { Env, admin, json, getLiveTrip } from '../../lib/supa';
import { verifySession, getCookie, sessionCookieName } from '../../lib/session';
import { isSampleToken, isReadonlyTrip } from '../../lib/readonly';

interface SessEnv extends Env { SESSION_SECRET: string; }

export const onRequestGet: PagesFunction<SessEnv> = async ({ params, env, request }) => {
  const token = String(params.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);

  // 랜딩의 "완성 예시 구경하기"용 공개 샘플 트립 — 비밀번호 없이 읽기 열람 허용.
  // 편집은 /api/data가 세션을 요구하므로 익명 방문자는 볼 수만 있다. env(쉼표구분)로 교체 가능.
  // 국내(sample01)·국외(sample02) 두 샘플.
  const sample = isSampleToken(env, token);

  // sandbox(미리보기)·공개 샘플은 공개, 그 외 paid는 세션 쿠키 필수.
  // role: 클라이언트가 편집 UI·"함께 편집" 토글 노출 여부를 판단하는 데 쓴다. 샘플/비로그인은 null.
  let role: 'o' | 'v' | null = null;
  if (!trip.is_sandbox && !sample) {
    const sess = getCookie(request, sessionCookieName(token));
    const valid = await verifySession(env.SESSION_SECRET, sess);
    if (!valid || valid.token !== token) return json({ error: '입장이 필요해요', needAuth: true }, 401);
    role = valid.role;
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
  // sample: 공개 샘플 토큰인지. readonly: 샘플이거나 소유자가 잠근(meta.readonly) 여행사 일정표인지.
  // role: 이 세션이 소유자('o')·열람자('v')·비로그인(null) 중 무엇인지.
  // collab: 소유자가 "함께 편집"을 켰는지(true면 열람자도 편집 가능).
  // 클라이언트는 이 플래그들로 편집 UI·"함께 편집" 토글 노출 여부를 판단한다.
  const readonly = isReadonlyTrip(trip, sample);
  const collab = trip?.meta?.collab === true;
  return json({
    trip: { ...safeTrip, sample, readonly, role, collab },
    places: places || [], budget: budget || [], checklist: checklist || [], activeCount: activeCount || 0,
  });
};
