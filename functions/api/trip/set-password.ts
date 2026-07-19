// 결제 직후 1회: 동행자용 비밀번호 설정. 이미 설정돼 있으면 거부(변경은 SP4 이후).
// 편집 PIN(선택)도 함께 설정 가능 — PIN을 아는 사람만 편집 모드로 전환할 수 있다(/api/trip/unlock-edit).
import { Env, admin, json, getLiveTrip } from '../../lib/supa';
import { createSession, sessionCookieName, setCookieHeader } from '../../lib/session';

interface SessEnv extends Env { SESSION_SECRET: string; }

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  const pw = String(body?.password || '');
  const hasEditPin = !!body && 'editPin' in body && body.editPin != null && body.editPin !== '';
  const editPin = hasEditPin ? String(body.editPin) : '';
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);
  if (pw.length < 4 || pw.length > 50) return json({ error: '비밀번호는 4~50자' }, 400);
  if (hasEditPin && (editPin.length < 4 || editPin.length > 50)) return json({ error: '편집 PIN은 4~50자' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);
  if (trip.is_sandbox) return json({ error: '결제 후 설정할 수 있어요' }, 402);
  if (trip.family_pw_hash) return json({ error: '이미 비밀번호가 설정되어 있어요' }, 409);

  const db = admin(env);
  const { data: hash, error: he } = await db.rpc('hash_family_pw', { pw });
  if (he || !hash) return json({ error: '해시 실패' }, 500);

  const patch: Record<string, any> = { family_pw_hash: hash };
  if (hasEditPin) {
    const { data: pinHash, error: pe } = await db.rpc('hash_family_pw', { pw: editPin });
    if (pe || !pinHash) return json({ error: '편집 PIN 해시 실패' }, 500);
    patch.edit_pin_hash = pinHash;
  }

  const { error } = await db.from('trips').update(patch).eq('id', trip.id);
  if (error) return json({ error: '저장 실패: ' + error.message }, 500);

  // 세션 발급: 편집 비밀번호를 설정했다면 설정자 본인도 편집하려면 PIN을 입력해야 한다(role 'v').
  // "편집 = 무조건 편집 비밀번호"를 일관되게 지켜 setup 직후 PIN 없이 편집되는 우회를 막는다.
  // 편집 PIN을 아예 설정하지 않은 경우에만 설정자에게 편집 권한('o')을 줘서 잠금(편집 불가) 상태를 피한다.
  const exp = new Date(trip.expires_at);
  const sess = await createSession(env.SESSION_SECRET, token, exp, hasEditPin ? 'v' : 'o');
  return new Response(JSON.stringify({ ok: true, token }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': setCookieHeader(sessionCookieName(token), sess, exp),
    },
  });
};
