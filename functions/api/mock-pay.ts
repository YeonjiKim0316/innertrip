// mock 결제 — 개발 기간 한정. DEV_FREE_PAY=true 일 때만 열린다.
// ⚠️ SP7(실결제)의 첫 task가 이 파일 삭제다. 프로덕션 공개 상태는 사용자 승인됨(2026-07-17).
import { Env, admin, json, getLiveTrip } from '../lib/supa';

interface PayEnv extends Env { DEV_FREE_PAY?: string; }

export const onRequestPost: PagesFunction<PayEnv> = async ({ request, env }) => {
  if (env.DEV_FREE_PAY !== 'true') return json({ error: 'not found' }, 404);

  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);
  if (!trip.is_sandbox) return json({ error: '이미 결제된 trip' }, 409);

  // 여행 종료 + 30일. 종료일 없으면 오늘 + 37일 (7일 여행 가정)
  const end = trip.end_date ? new Date(trip.end_date) : new Date(Date.now() + 7 * 86400_000);
  const expiresAt = new Date(end.getTime() + 30 * 86400_000);

  const { error } = await admin(env).from('trips').update({
    is_sandbox: false,
    paid_at: new Date().toISOString(),
    payment_id: 'mock-' + crypto.randomUUID().slice(0, 8),
    expires_at: expiresAt.toISOString(),
  }).eq('id', trip.id);
  if (error) return json({ error: '전환 실패: ' + error.message }, 500);

  return json({ ok: true, token, expiresAt: expiresAt.toISOString() });
};
