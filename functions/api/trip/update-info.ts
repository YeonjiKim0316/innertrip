// 여행 카드 정보 편집(제목 / 추억 모드 전체 후기). 화이트리스트 구조 — 추후 destination·날짜 확장 시
// 여기 필드만 늘리면 되고, 클라이언트가 임의 컬럼을 update()에 흘려보낼 수 없게 막아둔다.
import { admin, json } from '../../lib/supa';
import { requireTripSession, SessEnv, canEdit } from '../../lib/auth';
import { broadcastChange } from '../../lib/realtime';

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  const hasTitle = !!body && 'title' in body;
  const hasReview = !!body && 'review' in body;
  const hasReadonly = !!body && 'readonly' in body;
  const hasCollab = !!body && 'collab' in body;

  const trip = await requireTripSession(request, env, token);
  if (trip instanceof Response) return trip;
  const role: 'o' | 'v' = trip._sessionRole === 'o' ? 'o' : 'v';

  // readonly·collab 토글은 소유자만 — "함께 편집"을 켜고 끄는 권한 자체가 소유자 전용이다.
  if ((hasReadonly || hasCollab) && role !== 'o') {
    return json({ error: '소유자만 설정할 수 있어요' }, 403);
  }
  // title·review는 편집 권한(canEdit) 기준 — 열람자는 소유자가 "함께 편집"을 켜야 수정 가능.
  if ((hasTitle || hasReview) && !canEdit(trip, role)) {
    return json({ error: '함께 편집이 꺼져 있어요. 소유자만 편집할 수 있어요.' }, 403);
  }

  const patch: Record<string, any> = {};
  const result: Record<string, any> = { ok: true };

  if (hasTitle) {
    const title = String(body.title ?? '').trim();
    if (title.length < 1 || title.length > 80) return json({ error: '제목은 1~80자' }, 400);
    patch.title = title;
    result.title = title;
  }

  // review·readonly·collab은 모두 meta 컬럼에 들어가므로, 함께 오더라도 서로를 덮어쓰지 않도록
  // 기존 meta에서 시작해 하나의 patch.meta로 병합한다.
  if (hasReview || hasReadonly || hasCollab) {
    const meta: Record<string, any> = { ...(trip.meta || {}) };

    if (hasReview) {
      const review = String(body.review ?? '').trim();
      if (review.length > 2000) return json({ error: '후기는 2000자 이하로 입력하세요' }, 400);
      meta.review = review || null;
      result.review = review;
    }

    if (hasReadonly) {
      // 여행사 일정표 등을 소유자가 읽기 전용으로 잠그는 토글. 위에서 소유자 role임을 이미 확인함.
      const readonly = Boolean(body.readonly);
      meta.readonly = readonly;
      result.readonly = readonly;
    }

    if (hasCollab) {
      // "함께 편집" 토글 — 켜면 열람자(동행자)도 편집 가능. 위에서 소유자 role임을 이미 확인함.
      const collab = Boolean(body.collab);
      meta.collab = collab;
      result.collab = collab;
    }

    patch.meta = meta;
  }

  if (!Object.keys(patch).length) return json({ error: '변경할 내용이 없어요' }, 400);

  const db = admin(env);
  const { error } = await db.from('trips').update(patch).eq('id', trip.id);
  if (error) return json({ error: '저장 실패: ' + error.message }, 500);

  await broadcastChange(env, trip.trip_token);
  return json(result);
};
