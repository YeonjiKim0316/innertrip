// 관리자 대시보드 요약 지표
import { Env, admin, json } from '../../lib/supa';
import { requireAdmin } from '../../lib/admin-auth';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const user = await requireAdmin(request, env);
  if (user instanceof Response) return user;

  const db = admin(env);
  const now = new Date().toISOString();
  const todayStart = new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString();

  const [
    activePaid,
    activeSandbox,
    createdToday,
    paidTotal,
    logsToday,
    sessions7d,
    archiveTotal,
  ] = await Promise.all([
    db.from('trips').select('*', { count: 'exact', head: true })
      .eq('is_sandbox', false).gt('expires_at', now),
    db.from('trips').select('*', { count: 'exact', head: true })
      .eq('is_sandbox', true).gt('expires_at', now),
    db.from('trips').select('*', { count: 'exact', head: true })
      .gte('created_at', todayStart),
    db.from('trips').select('*', { count: 'exact', head: true })
      .not('paid_at', 'is', null),
    db.from('chat_logs').select('*', { count: 'exact', head: true })
      .gte('created_at', todayStart),
    // neq는 SQL NULL 비교 특성상 nickname이 null인 정상 세션을 걸러버리므로 or로 null 허용
    db.from('trip_sessions').select('*', { count: 'exact', head: true })
      .gt('last_seen', sevenDaysAgo).or('nickname.is.null,nickname.neq.pw_fail'),
    db.from('archive_trips').select('*', { count: 'exact', head: true }),
  ]);

  return json({
    trips: {
      active_paid: activePaid.count ?? 0,
      active_sandbox: activeSandbox.count ?? 0,
      created_today: createdToday.count ?? 0,
      paid_total: paidTotal.count ?? 0,
    },
    chat: { logs_today: logsToday.count ?? 0 },
    sessions: { active_7d: sessions7d.count ?? 0 },
    archive: { trips_total: archiveTotal.count ?? 0 },
  });
};
