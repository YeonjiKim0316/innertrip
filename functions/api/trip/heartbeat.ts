// 하트비트: 5분마다 세션 last_seen 갱신 (동시 접속자 카운트용). enter.ts의 upsert 패턴 재사용.
import { admin, json } from '../../lib/supa';
import { requireTripSession, SessEnv } from '../../lib/auth';

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  const anonId = String(body?.anonId || '');
  if (!anonId) return json({ error: 'anonId 필요' }, 400);

  const trip = await requireTripSession(request, env, token);
  if (trip instanceof Response) return trip;

  const db = admin(env);
  const row: Record<string, any> = {
    trip_id: trip.id,
    anon_session_id: anonId,
    last_seen: new Date().toISOString(),
  };
  if (body?.nickname) row.nickname = String(body.nickname).slice(0, 20);
  await db.from('trip_sessions').upsert(row, { onConflict: 'trip_id,anon_session_id' });

  return json({ ok: true });
};
