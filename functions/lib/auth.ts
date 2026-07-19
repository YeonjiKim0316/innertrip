// 세션 쿠키 + trip 조회를 묶은 API 공용 가드
import { Env, getLiveTrip, json } from './supa';
import { verifySession, getCookie, sessionCookieName, SessionRole } from './session';
import { isReadonlyTrip } from './readonly';

export interface SessEnv extends Env { SESSION_SECRET: string; }

// 성공: trip 행 반환(호출부 하위호환을 위해 역할은 trip._sessionRole에 실어 반환). 실패: Response(에러).
// 호출부에서 instanceof Response로 분기.
export async function requireTripSession(
  request: Request, env: SessEnv, token: string,
): Promise<any | Response> {
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);
  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);
  if (trip.is_sandbox) return json({ error: '결제 후 편집할 수 있어요' }, 402);
  const sess = getCookie(request, sessionCookieName(token));
  const valid = await verifySession(env.SESSION_SECRET, sess);
  if (!valid || valid.token !== token) return json({ error: '입장이 필요해요', needAuth: true }, 401);
  trip._sessionRole = valid.role;
  return trip;
}

// 편집 권한 판정: 읽기전용(샘플/meta.readonly)이면 무조건 불가.
// 소유자(o)는 항상 가능(단, 읽기전용이 아닐 때). 열람자(v)는 meta.collab===true(함께 편집 켜짐)일 때만 가능.
export function canEdit(trip: any, role: SessionRole): boolean {
  if (isReadonlyTrip(trip, false)) return false;
  if (role === 'o') return true;
  return trip?.meta?.collab === true;
}
