// 여행 카드 정보 편집(현재는 제목만). 화이트리스트 구조 — 추후 destination·날짜 확장 시
// 여기 필드만 늘리면 되고, 클라이언트가 임의 컬럼을 update()에 흘려보낼 수 없게 막아둔다.
import { admin, json } from '../../lib/supa';
import { requireTripSession, SessEnv } from '../../lib/auth';

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  const title = String(body?.title ?? '').trim();

  const trip = await requireTripSession(request, env, token);
  if (trip instanceof Response) return trip;

  if (title.length < 1 || title.length > 80) return json({ error: '제목은 1~80자' }, 400);

  const db = admin(env);
  const { error } = await db.from('trips').update({ title }).eq('id', trip.id);
  if (error) return json({ error: '저장 실패: ' + error.message }, 500);

  return json({ ok: true, title });
};
