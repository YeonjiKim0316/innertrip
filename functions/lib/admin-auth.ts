import { Env, admin, json } from './supa';

// Authorization: Bearer <supabase JWT> 검증 + role=admin 확인.
// 성공: user 객체 반환. 실패: Response.
export async function requireAdmin(request: Request, env: Env): Promise<any | Response> {
  const h = request.headers.get('Authorization') || '';
  const jwt = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!jwt) return json({ error: '로그인이 필요해요' }, 401);
  const { data, error } = await admin(env).auth.getUser(jwt);
  if (error || !data?.user) return json({ error: '세션이 유효하지 않아요' }, 401);
  if (data.user.app_metadata?.role !== 'admin') return json({ error: '권한이 없어요' }, 403);
  return data.user;
}
