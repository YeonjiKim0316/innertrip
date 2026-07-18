// 베타 신청 — 결제 없이 화이트리스트 수동 발급 전 단계. 인증 불필요(토큰 소지 = 신청 자격).
// 신청 시 만료를 72시간 뒤로 연장해, 관리자가 검토 후 수동 발급할 시간을 확보한다.
import { Env, admin, json, getLiveTrip } from '../lib/supa';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 카드예요' }, 404);
  if (!trip.is_sandbox) return json({ error: '이미 발급된 카드예요' }, 409);

  const expiresAt = new Date(Date.now() + 72 * 3600_000);
  const meta = { ...(trip.meta || {}), beta_applied: new Date().toISOString() };

  const { error } = await admin(env).from('trips').update({
    expires_at: expiresAt.toISOString(),
    meta,
  }).eq('id', trip.id);
  if (error) return json({ error: '신청 처리 실패: ' + error.message }, 500);

  return json({ ok: true, token, expiresAt: expiresAt.toISOString() });
};
