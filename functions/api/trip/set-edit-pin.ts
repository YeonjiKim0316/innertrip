// 편집 PIN 설정/변경 — 소유자(role 'o')만. 대시보드에서 "편집 PIN 설정하기"로 호출.
// PIN을 아는 사람은 누구나 /api/trip/unlock-edit로 편집 모드(role 'o' 세션)에 들어올 수 있게 된다.
import { admin, json } from '../../lib/supa';
import { requireTripSession, SessEnv } from '../../lib/auth';

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  const editPin = String(body?.editPin || '');
  if (editPin.length < 4 || editPin.length > 50) return json({ error: '편집 PIN은 4~50자' }, 400);

  const trip = await requireTripSession(request, env, token);
  if (trip instanceof Response) return trip;
  const role: 'o' | 'v' = trip._sessionRole === 'o' ? 'o' : 'v';
  if (role !== 'o') return json({ error: '소유자만 설정할 수 있어요' }, 403);

  const db = admin(env);
  const { data: hash, error: he } = await db.rpc('hash_family_pw', { pw: editPin });
  if (he || !hash) return json({ error: '해시 실패' }, 500);

  const { error } = await db.from('trips').update({ edit_pin_hash: hash }).eq('id', trip.id);
  if (error) return json({ error: '저장 실패: ' + error.message }, 500);

  return json({ ok: true });
};
