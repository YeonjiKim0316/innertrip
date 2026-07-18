// 관리자용 trip 목록/검색 + 연장·삭제·즉시정리
import { Env, admin, json } from '../../lib/supa';
import { requireAdmin } from '../../lib/admin-auth';

const SAFE_COLUMNS = 'id, trip_token, title, destination, is_sandbox, is_domestic, paid_at, expires_at, created_at, meta';
const Q_RE = /^[^,()]{1,50}$/;
const TOKEN_RE = /^[a-z0-9]{8}$/;
const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;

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

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const user = await requireAdmin(request, env);
  if (user instanceof Response) return user;

  const url = new URL(request.url);
  const q = (url.searchParams.get('q') || '').trim();

  const db = admin(env);
  let query = db.from('trips').select(SAFE_COLUMNS).order('created_at', { ascending: false }).limit(50);

  if (q && Q_RE.test(q)) {
    if (TOKEN_RE.test(q)) {
      query = query.eq('trip_token', q);
    } else {
      query = query.or(`title.ilike.%${q}%,destination.ilike.%${q}%`);
    }
  }

  const { data, error } = await query;
  if (error) return json({ error: '조회 실패: ' + error.message }, 500);
  return json({ trips: data || [] });
};

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const user = await requireAdmin(request, env);
  if (user instanceof Response) return user;

  const body: any = await request.json().catch(() => null);
  const action = String(body?.action || '');
  const token = String(body?.token || '');

  const db = admin(env);

  if (action === 'purge_now') {
    const { data, error } = await db.rpc('purge_expired_trips');
    if (error) return json({ error: '정리 실패: ' + error.message }, 500);
    return json({ ok: true, purged: data });
  }

  if (!TOKEN_RE.test(token)) return json({ error: '잘못된 토큰' }, 400);

  if (action === 'issue') {
    // 만료 검사 없이 trip_token으로 직접 조회 — 만료 직후에도 관리자가 발급할 수 있어야 함
    const { data: trip, error: findErr } = await db.from('trips')
      .select('id, end_date, meta').eq('trip_token', token).single();
    if (findErr || !trip) return json({ error: '찾을 수 없어요' }, 404);

    // mock-pay와 동일 규칙: 여행 종료 + 30일. 종료일 없으면 오늘 + 37일 (7일 여행 가정)
    const end = trip.end_date ? new Date(trip.end_date) : new Date(Date.now() + 7 * 86400_000);
    const expiresAt = new Date(end.getTime() + 30 * 86400_000);

    const { error } = await db.from('trips').update({
      is_sandbox: false,
      paid_at: new Date().toISOString(),
      payment_id: 'beta-' + crypto.randomUUID().slice(0, 8),
      expires_at: expiresAt.toISOString(),
    }).eq('id', trip.id);
    if (error) return json({ error: '발급 실패: ' + error.message }, 500);

    const setupUrl = 'https://innertrip.pages.dev/setup.html?t=' + token;

    const contact = String(trip.meta?.beta_contact || '');
    const emailMatch = contact.match(EMAIL_RE);
    let issuedMail: 'sent' | 'failed' | 'no_email' = 'no_email';
    if (emailMatch) {
      issuedMail = (await sendIssuedMail(env, emailMatch[0], setupUrl)) ? 'sent' : 'failed';
    }

    return json({ ok: true, token, setupUrl, issuedMail });
  }

  if (action === 'extend') {
    const { data: trip, error: findErr } = await db.from('trips')
      .select('id, expires_at').eq('trip_token', token).single();
    if (findErr || !trip) return json({ error: '찾을 수 없어요' }, 404);

    const newExpires = new Date(new Date(trip.expires_at).getTime() + 30 * 86400_000).toISOString();
    const { error } = await db.from('trips').update({ expires_at: newExpires }).eq('id', trip.id);
    if (error) return json({ error: '연장 실패: ' + error.message }, 500);
    return json({ ok: true, expiresAt: newExpires });
  }

  if (action === 'delete') {
    const { error } = await db.from('trips').delete().eq('trip_token', token);
    if (error) return json({ error: '삭제 실패: ' + error.message }, 500);
    return json({ ok: true });
  }

  return json({ error: '알 수 없는 action' }, 400);
};
