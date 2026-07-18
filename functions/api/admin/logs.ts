// 관리자용 trip별 최근 대화 로그 열람 — 가이드 품질 모니터링(도구 미호출, 오답)용
import { Env, admin, json } from '../../lib/supa';
import { requireAdmin } from '../../lib/admin-auth';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOG_LIMIT = 40;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const user = await requireAdmin(request, env);
  if (user instanceof Response) return user;

  const url = new URL(request.url);
  const tripId = (url.searchParams.get('trip_id') || '').trim();
  if (!UUID_RE.test(tripId)) return json({ error: '잘못된 trip_id' }, 400);

  const db = admin(env);
  const { data, error } = await db.from('chat_logs')
    .select('role, content, tools, created_at')
    .eq('trip_id', tripId)
    .order('created_at', { ascending: false })
    .limit(LOG_LIMIT);
  if (error) return json({ error: '조회 실패: ' + error.message }, 500);

  const logs = (data || [])
    .slice()
    .reverse()
    .map((r: any) => ({
      role: r.role,
      content: String(r.content || '').slice(0, 500),
      tools: r.tools || null,
      created_at: r.created_at,
    }));

  return json({ logs });
};
