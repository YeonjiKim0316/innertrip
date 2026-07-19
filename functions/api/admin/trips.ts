// 관리자용 trip 목록/검색 + 연장·삭제·즉시정리
import { Env, admin, json } from '../../lib/supa';
import { requireAdmin } from '../../lib/admin-auth';
import { issueTrip } from '../../lib/issue';

const SAFE_COLUMNS = 'id, trip_token, title, destination, is_sandbox, is_domestic, paid_at, expires_at, created_at, meta';
const Q_RE = /^[^,()]{1,50}$/;
const TOKEN_RE = /^[a-z0-9]{8}$/;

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

  const trips = data || [];
  const ids = trips.map((t: any) => t.id);
  const lastAccessById = new Map<string, string>();
  if (ids.length) {
    const { data: sessions } = await db.from('trip_sessions')
      .select('trip_id,last_seen').in('trip_id', ids);
    for (const s of sessions || []) {
      const prev = lastAccessById.get(s.trip_id);
      if (!prev || s.last_seen > prev) lastAccessById.set(s.trip_id, s.last_seen);
    }
  }
  for (const t of trips as any[]) {
    t.last_access = lastAccessById.get(t.id) || null;
  }

  return json({ trips });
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
      .select('id, trip_token, end_date, meta, is_sandbox').eq('trip_token', token).single();
    if (findErr || !trip) return json({ error: '찾을 수 없어요' }, 404);

    const result = await issueTrip(env, db, trip);
    if (!result.ok) return json({ error: result.error }, 500);

    return json({ ok: true, token, setupUrl: result.setupUrl, issuedMail: result.issuedMail, already: result.already });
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
