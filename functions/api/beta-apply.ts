// 베타 신청 — 결제 모듈이 준비될 때까지의 임시 정책: 신청 즉시 자동 발급한다.
// 인증 불필요(토큰 소지 = 신청 자격). 관리자에게는 "확인 요청"이 아니라 "자동 발급됨" 통지만 보낸다.
import { Env, admin, json, getLiveTrip } from '../lib/supa';
import { issueTrip } from '../lib/issue';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 저장·발송에 쓸 형태로 정규화 — 대문자 섞인 입력(Foo@Bar.COM)도 소문자로 통일해 발송한다.
export function normalizeContact(contact: string): string {
  return contact.trim().toLowerCase();
}

async function notifyAdmin(env: any, token: string, contact: string, setupUrl: string, mailedUser: boolean): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'InnerTrip <onboarding@resend.dev>',
        to: ['atangi@naver.com'],
        subject: `[InnerTrip] 베타 신청 자동 발급됨 — ${token}`,
        html: `<p>새 베타 신청이 접수되어 <b>자동 발급</b>됐어요. 별도 확인 작업은 필요 없어요.</p>
          <ul>
            <li>카드 번호: <b>${token}</b></li>
            <li>연락처: <b>${contact.replace(/</g,'&lt;')}</b></li>
            <li>사용자 메일 발송: <b>${mailedUser ? '성공' : '실패(도메인 미인증 등 — 사용자는 화면에서 링크를 직접 받음)'}</b></li>
          </ul>
          <p><a href="${setupUrl}">발급된 카드 바로 보기</a></p>
          <p><a href="https://innertrip.pages.dev/admin.html">관리자 페이지</a></p>`,
      }),
    });
    return r.ok;
  } catch { return false; }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const rawContact = String(body?.contact || '');
  const contact = normalizeContact(rawContact);
  if (!EMAIL_RE.test(contact)) {
    return json({ error: '이메일 형식이 올바르지 않아요' }, 400);
  }

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 카드예요' }, 404);
  if (!trip.is_sandbox) return json({ error: '이미 발급된 카드예요' }, 409);

  const db = admin(env);
  const meta = { ...(trip.meta || {}), beta_applied: new Date().toISOString(), beta_contact: contact.slice(0, 100) };

  const { error } = await db.from('trips').update({ meta }).eq('id', trip.id);
  if (error) return json({ error: '신청 처리 실패: ' + error.message }, 500);

  const result = await issueTrip(env, db, { ...trip, meta }, contact);
  if (!result.ok) return json({ error: result.error }, 500);

  const mailedUser = result.issuedMail === 'sent';
  const mailed = await notifyAdmin(env, token, contact, result.setupUrl, mailedUser);

  return json({ ok: true, token, setupUrl: result.setupUrl, mailedUser, mailed });
};
