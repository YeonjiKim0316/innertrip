// 베타 신청 — 결제 없이 화이트리스트 수동 발급 전 단계. 인증 불필요(토큰 소지 = 신청 자격).
// 신청 시 만료를 72시간 뒤로 연장해, 관리자가 검토 후 수동 발급할 시간을 확보한다.
import { Env, admin, json, getLiveTrip } from '../lib/supa';

async function notifyAdmin(env: any, token: string, contact: string): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'InnerTrip <onboarding@resend.dev>',
        to: ['atangi@naver.com'],
        subject: `[InnerTrip] 새 베타 신청 — ${token}`,
        html: `<p>새 베타 신청이 도착했어요.</p><ul><li>카드 번호: <b>${token}</b></li><li>연락처: <b>${contact.replace(/</g,'&lt;')}</b></li></ul><p><a href="https://innertrip.pages.dev/admin.html">관리자 페이지에서 발급하기</a></p>`,
      }),
    });
    return r.ok;
  } catch { return false; }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const contact = String(body?.contact || '');
  if (contact.length < 5 || contact.length > 100) {
    return json({ error: '연락처를 입력해주세요 (이메일 또는 전화번호)' }, 400);
  }

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 카드예요' }, 404);
  if (!trip.is_sandbox) return json({ error: '이미 발급된 카드예요' }, 409);

  const expiresAt = new Date(Date.now() + 72 * 3600_000);
  const meta = { ...(trip.meta || {}), beta_applied: new Date().toISOString(), beta_contact: contact.slice(0, 100) };

  const { error } = await admin(env).from('trips').update({
    expires_at: expiresAt.toISOString(),
    meta,
  }).eq('id', trip.id);
  if (error) return json({ error: '신청 처리 실패: ' + error.message }, 500);

  const mailed = await notifyAdmin(env, token, contact);

  return json({ ok: true, token, expiresAt: expiresAt.toISOString(), mailed });
};
