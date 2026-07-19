// 통합 CRUD: POST /api/data/{places|budget|checklist}/{create|update|delete}
// body: { token, ...fields }  — trip_id는 절대 클라이언트에서 받지 않는다 (세션의 trip으로 강제)
import { admin, json } from '../../../lib/supa';
import { requireTripSession, SessEnv, canEdit } from '../../../lib/auth';
import { broadcastChange } from '../../../lib/realtime';
import { isReadonlyTrip } from '../../../lib/readonly';

// 테이블·필드 화이트리스트 — 이 외의 입력은 전부 버린다
const TABLES: Record<string, { fields: string[]; required: string[] }> = {
  places: { fields: ['day', 'seq', 'name', 'kind', 'time', 'lat', 'lng', 'memo', 'review'], required: ['name'] },
  budget: { fields: ['item', 'amount', 'spent', 'memo'], required: ['item'] },
  checklist: { fields: ['text', 'done', 'assignee'], required: ['text'] },
};
const NUM_FIELDS = new Set(['day', 'seq', 'lat', 'lng', 'amount', 'spent']);
const KINDS = ['hotel', 'activity', 'food', 'sight', 'transport', 'etc'];

function sanitize(table: string, body: any, partial: boolean): Record<string, any> | string {
  const def = TABLES[table];
  const out: Record<string, any> = {};
  for (const f of def.fields) {
    if (!(f in body)) continue;
    let v = body[f];
    if (v === '' || v === undefined) v = null;
    if (v !== null) {
      if (NUM_FIELDS.has(f)) {
        v = Number(String(v).replace(/[^\d.-]/g, ''));
        if (!Number.isFinite(v)) v = null;
      } else if (f === 'done') {
        v = Boolean(v);
      } else {
        v = String(v).slice(0, 500);
      }
    }
    if (f === 'kind' && v !== null && !KINDS.includes(v)) v = 'etc';
    out[f] = v;
  }
  if (!partial) {
    for (const r of def.required) {
      if (out[r] == null || out[r] === '') return `필수 항목: ${r}`;
    }
  }
  return out;
}

export const onRequestPost: PagesFunction<SessEnv> = async ({ params, request, env }) => {
  const table = String(params.table || '');
  const action = String(params.action || '');
  if (!TABLES[table]) return json({ error: '잘못된 테이블' }, 400);
  if (!['create', 'update', 'delete'].includes(action)) return json({ error: '잘못된 액션' }, 400);

  const body: any = await request.json().catch(() => null);
  if (!body) return json({ error: 'JSON 필요' }, 400);

  const trip = await requireTripSession(request, env, String(body.token || ''));
  if (trip instanceof Response) return trip;

  // 여행사 일정표 등 소유자가 잠근(meta.readonly) trip은 정상 세션이 있어도 편집 거부.
  // 공개 샘플(sample)은 세션 자체가 없어 위 requireTripSession에서 이미 막히므로 여기 도달하지 않는다.
  if (isReadonlyTrip(trip, false)) return json({ error: '읽기 전용 일정이에요' }, 403);

  // 편집 게이트 — 편집 세션(role 'o')만 편집 가능. 열람자는 편집 PIN으로 편집 모드를 켜야 한다.
  const role = trip._sessionRole === 'o' ? 'o' : 'v';
  if (!canEdit(trip, role)) {
    return json({ error: '열람 모드예요 — 편집 PIN으로 편집 모드를 켜주세요.' }, 403);
  }

  const db = admin(env);

  if (action === 'create') {
    const fields = sanitize(table, body, false);
    if (typeof fields === 'string') return json({ error: fields }, 400);
    const { data, error } = await db.from(table).insert({ ...fields, trip_id: trip.id }).select().single();
    if (error) return json({ error: error.message }, 500);
    await broadcastChange(env, trip.trip_token);
    return json({ ok: true, row: data });
  }

  const id = String(body.id || '');
  if (!id) return json({ error: 'id 필요' }, 400);

  if (action === 'delete') {
    const { error } = await db.from(table).delete().eq('id', id).eq('trip_id', trip.id);
    if (error) return json({ error: error.message }, 500);
    await broadcastChange(env, trip.trip_token);
    return json({ ok: true });
  }

  // update — last-write-wins
  const fields = sanitize(table, body, true);
  if (typeof fields === 'string') return json({ error: fields }, 400);
  if (!Object.keys(fields).length) return json({ error: '변경할 필드 없음' }, 400);
  const { data, error } = await db.from(table).update(fields).eq('id', id).eq('trip_id', trip.id).select().single();
  if (error) return json({ error: error.message }, 500);
  await broadcastChange(env, trip.trip_token);
  return json({ ok: true, row: data });
};
