// 발급 공용 로직 — admin/trips.ts(수동 발급)와 beta-apply.ts(자동 발급)가 함께 쓴다.
// is_sandbox=false 전환 + 만료 재계산(여행 종료 + 30일) + payment_id 발급 + 발급 완료 메일.
import { Env } from './supa';
import type { SupabaseClient } from '@supabase/supabase-js';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

export interface IssuableTrip {
  id: string;
  trip_token: string;
  end_date?: string | null;
  meta?: any;
  is_sandbox?: boolean;
}

export type IssueResult =
  | { ok: true; setupUrl: string; issuedMail: 'sent' | 'failed' | 'no_email'; already?: boolean }
  | { ok: false; error: string };

// 발급 완료 메일 발송. 성공/실패만 알려주면 되므로 boolean 반환 — 실패해도 발급 자체는 이미 끝난 상태.
// ⚠️ Resend 도메인 미인증 상태에서는 본인(가입 이메일) 외 수신자에게 보내면 403이 돌아온다.
// 이 경우도 별도 분기 없이 그냥 catch에서 false로 떨어져 'failed'로 처리된다 — 관리자는 알림을 보고 링크를 수동 전달하면 된다.
async function sendIssuedMail(env: Env, email: string, setupUrl: string): Promise<boolean> {
  if (!env.RESEND_API_KEY) return false;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: 'InnerTrip <onboarding@resend.dev>', // 도메인 인증 후 noreply@도메인 으로 교체 예정
        reply_to: 'atangi@naver.com',
        to: [email],
        subject: '[InnerTrip] 여행 카드가 발급됐어요 🎉',
        html: `
          <p>신청하신 여행 카드가 발급됐어요!</p>
          <p style="margin: 24px 0;">
            <a href="${setupUrl}" style="display:inline-block; padding:12px 24px; background:#059669; color:#fff; text-decoration:none; border-radius:8px; font-weight:bold;">비밀번호 설정하고 시작하기</a>
          </p>
          <p>링크에서 동행자와 함께 쓸 비밀번호를 정한 뒤, 카드 주소와 비밀번호를 카톡으로 공유하세요.</p>
          <p style="color:#888; font-size:12px;">여행 종료 30일 후 카드는 자동 삭제됩니다. 문의: 이 메일에 회신</p>
        `,
      }),
    });
    return r.ok;
  } catch { return false; }
}

// trip을 유료(is_sandbox=false)로 전환하고 발급 완료 메일을 보낸다.
// 이미 발급된 trip(is_sandbox === false)이면 재실행 없이 { already: true }로 조기 반환한다 —
// admin 발급 버튼 중복 클릭, beta-apply 재시도 등에서 payment_id/expires_at이 덮어써지는 것을 막기 위함.
export async function issueTrip(
  env: Env,
  db: SupabaseClient,
  trip: IssuableTrip,
  contactEmail?: string,
): Promise<IssueResult> {
  const setupUrl = 'https://innertrip.pages.dev/setup.html?t=' + trip.trip_token;

  if (trip.is_sandbox === false) {
    return { ok: true, setupUrl, issuedMail: 'no_email', already: true };
  }

  // mock-pay와 동일 규칙: 여행 종료 + 30일. 종료일 없으면 오늘 + 37일 (7일 여행 가정)
  const end = trip.end_date ? new Date(trip.end_date) : new Date(Date.now() + 7 * 86400_000);
  const expiresAt = new Date(end.getTime() + 30 * 86400_000);

  const { error } = await db.from('trips').update({
    is_sandbox: false,
    paid_at: new Date().toISOString(),
    payment_id: 'beta-' + crypto.randomUUID().slice(0, 8),
    expires_at: expiresAt.toISOString(),
  }).eq('id', trip.id);
  if (error) return { ok: false, error: '발급 실패: ' + error.message };

  const contact = contactEmail || String(trip.meta?.beta_contact || '');
  const emailMatch = contact.match(EMAIL_RE);
  let issuedMail: 'sent' | 'failed' | 'no_email' = 'no_email';
  if (emailMatch) {
    issuedMail = (await sendIssuedMail(env, emailMatch[0], setupUrl)) ? 'sent' : 'failed';
  }

  return { ok: true, setupUrl, issuedMail };
}
