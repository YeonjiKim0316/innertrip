// AI 가이드 — 결제된 trip의 대시보드 챗봇 겸 도구 호출 에이전트.
// planner(일정 생성)와 다른 역할: 이미 있는 일정을 안내하고, 요청 시 직접 수정한다.
import { admin, json, getLiveTrip } from '../lib/supa';
import { requireTripSession, SessEnv, canEdit } from '../lib/auth';
import { broadcastChange } from '../lib/realtime';
import { callGeminiAgent, callGeminiSearch, GeminiTool } from '../lib/gemini';
import { maskPii } from '../lib/pii';
import { searchPlaces } from './search-place';
import { isSampleToken, isReadonlyTrip } from '../lib/readonly';
import { isRateLimited, clientIp } from '../lib/ratelimit';

const DAILY_LIMIT = 70;
// 공개 샘플 데모는 트립당이 아니라 IP당 — 익명 방문자가 반복 호출해 Gemini 쿼터를 태우는 것을 막는다.
const SAMPLE_RATE_LIMIT = { key: 'guide:sample', windowSec: 3600, max: 3 };

// /api/data 의 화이트리스트 sanitize와 동일한 방식 — id가 아닌 필드만 이 화이트리스트를 통과시킨다.
const TABLE_FIELDS: Record<string, string[]> = {
  places: ['day', 'seq', 'name', 'kind', 'time', 'lat', 'lng', 'memo'],
  budget: ['item', 'amount', 'memo'],
  checklist: ['text', 'done'],
};
const NUM_FIELDS = new Set(['day', 'seq', 'lat', 'lng', 'amount']);
const KINDS = ['hotel', 'activity', 'food', 'sight', 'transport', 'etc'];

// 읽기전용(샘플/여행사 일정표)일 때 TOOLS에서 제외할 편집 도구 이름 — web_search·search_place만 남긴다.
const EDIT_TOOL_NAMES = new Set([
  'add_place', 'update_place', 'delete_place',
  'add_budget', 'update_budget', 'delete_budget',
  'add_checklist', 'toggle_checklist',
]);

function sanitizeArgs(table: string, args: any): Record<string, any> {
  const out: Record<string, any> = {};
  for (const f of TABLE_FIELDS[table]) {
    if (!(f in (args || {}))) continue;
    let v = args[f];
    if (v === '' || v === undefined || v === null) { out[f] = null; continue; }
    if (NUM_FIELDS.has(f)) {
      v = Number(String(v).replace(/[^\d.-]/g, ''));
      if (!Number.isFinite(v)) v = null;
    } else if (f === 'done') {
      v = Boolean(v);
    } else {
      v = String(v).slice(0, 500);
    }
    if (f === 'kind' && v !== null && !KINDS.includes(v)) v = 'etc';
    out[f] = v;
  }
  return out;
}

const TOOLS: GeminiTool[] = [
  {
    name: 'add_place',
    description: '일정에 새 장소를 추가한다.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '장소명 (필수)' },
        day: { type: 'number', description: "여행 몇 일차. 0이면 일정이 아닌 후보 목록('장소' 탭)에 추가된다." },
        seq: { type: 'number', description: '그날 안에서의 순서' },
        kind: { type: 'string', enum: KINDS },
        time: { type: 'string', description: 'HH:mm 형식' },
        memo: { type: 'string' },
        lat: { type: 'number', description: '위도 — 확실할 때만, 모르면 생략' },
        lng: { type: 'number', description: '경도 — 확실할 때만, 모르면 생략' },
        address: { type: 'string', description: '장소의 주소 — 알고 있으면 좌표를 더 정확히 찾는 데 사용' },
      },
      required: ['name'],
    },
  },
  {
    name: 'update_place',
    description: '기존 장소 정보를 수정한다. id는 일정 목록의 [id:...] 표기를 사용한다.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '수정할 장소 id (필수)' },
        name: { type: 'string' },
        day: { type: 'number' },
        seq: { type: 'number' },
        kind: { type: 'string', enum: KINDS },
        time: { type: 'string' },
        memo: { type: 'string' },
        lat: { type: 'number' },
        lng: { type: 'number' },
        address: { type: 'string', description: '장소의 주소 — 알고 있으면 좌표를 더 정확히 찾는 데 사용' },
      },
      required: ['id'],
    },
  },
  {
    name: 'delete_place',
    description: '장소를 일정에서 삭제한다.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'add_budget',
    description: '예산 항목을 추가한다.',
    parameters: {
      type: 'object',
      properties: { item: { type: 'string', description: '항목명 (필수)' }, amount: { type: 'number' }, memo: { type: 'string' } },
      required: ['item'],
    },
  },
  {
    name: 'update_budget',
    description: '예산 항목을 수정한다.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' }, item: { type: 'string' }, amount: { type: 'number' }, memo: { type: 'string' } },
      required: ['id'],
    },
  },
  {
    name: 'delete_budget',
    description: '예산 항목을 삭제한다.',
    parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
  },
  {
    name: 'add_checklist',
    description: '준비물 체크리스트 항목을 추가한다.',
    parameters: { type: 'object', properties: { text: { type: 'string', description: '항목 내용 (필수)' } }, required: ['text'] },
  },
  {
    name: 'toggle_checklist',
    description: '체크리스트 항목의 완료 여부를 바꾼다.',
    parameters: {
      type: 'object',
      properties: { id: { type: 'string' }, done: { type: 'boolean' } },
      required: ['id', 'done'],
    },
  },
  {
    name: 'web_search',
    description: '일정에 없는 정보(주변 맛집, 운영시간, 날씨 등)를 웹에서 검색한다.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: '검색어 (필수)' } }, required: ['query'] },
  },
  {
    name: 'search_place',
    description: '장소·숙소의 위치(좌표)를 지도에서 검색한다. 장소 추가·변경 시 좌표가 필요하면 이 도구를 쓴다.',
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: '검색할 장소명 (필수)' } },
      required: ['query'],
    },
  },
];

// 편집 도구를 못 쓰는 이유 — 'readonly': 샘플/여행사 일정표(meta.readonly)라 전면 차단.
// 'viewer': 열람자인데 소유자가 "함께 편집"을 안 켬. null: 편집 가능(도구 전부 제공).
type EditBlockReason = 'readonly' | 'viewer' | null;

function guidePrompt(
  trip: any, places: any[], budget: any[], checklist: any[], editBlockReason: EditBlockReason,
): string {
  // day===0은 일정이 아니라 '장소' 탭의 후보 목록 센티널 — 일정 줄과 섞이지 않도록 별도 섹션으로 분리
  const isCandidate = (p: any) => p.day !== null && p.day !== undefined && p.day !== '' && Number(p.day) === 0;
  const itinerary = places.filter((p) => !isCandidate(p));
  const candidates = places.filter(isCandidate);
  const lines = itinerary.map((p) =>
    `[id:${p.id}] Day${p.day ?? '?'}-${p.seq ?? '?'} [${p.kind}] ${p.name}${p.time ? ' (' + p.time + ')' : ''}${p.memo ? ' — ' + p.memo : ''}`);
  const candidateLines = candidates.map((p) =>
    `[id:${p.id}] [${p.kind}] ${p.name}${p.memo ? ' — ' + p.memo : ''}`);
  const budgetLines = budget.map((b) => `[id:${b.id}] ${b.item}: ${Number(b.amount).toLocaleString()}원${b.memo ? ' (' + b.memo + ')' : ''}`);
  const checklistLines = checklist.map((c) => `[id:${c.id}] ${c.done ? '[x]' : '[ ]'} ${c.text}`);
  const total = budget.reduce((s, b) => s + Number(b.amount || 0), 0);
  const blocked = editBlockReason !== null;
  const readonlyNotice = editBlockReason === 'readonly'
    ? '\n## 안내 (중요)\n이 대시보드는 읽기 전용(예시/여행사 일정표)이에요. 장소 검색·질문 답변은 되지만 일정 수정은 되지 않아요. '
      + '**대시보드 수정은 본인 대시보드에서만 할 수 있어요.** 사용자가 수정을 요청하면 이 점을 안내하세요. '
      + '(수정 도구 자체가 제공되지 않으니 절대 수정했다고 말하지 마세요.)\n'
    : editBlockReason === 'viewer'
    ? '\n## 안내 (중요)\n지금은 열람 모드예요(소유자가 함께 편집을 켜면 수정할 수 있어요). 장소 검색·질문 답변은 되지만 일정 수정은 되지 않아요. '
      + '**수정은 소유자에게 요청하세요.** 사용자가 수정을 요청하면 이 점을 안내하세요. '
      + '(수정 도구 자체가 제공되지 않으니 절대 수정했다고 말하지 마세요.)\n'
    : '';
  return `당신은 이 여행의 AI 가이드${blocked ? '' : ' 겸 편집 에이전트'}입니다. 아래 확정된 일정 정보로 질문에 답하${blocked ? '습니다' : '고, 요청 시 도구로 직접 일정을 수정합니다'}.

## 여행 정보
제목: ${trip.title} / 목적지: ${trip.destination} / 기간: ${trip.start_date} ~ ${trip.end_date}
${readonlyNotice}
## 일정 (각 줄 앞 [id:...]는 수정·삭제 시 사용할 id)
${lines.join('\n') || '(없음)'}

## 후보 장소 (일정에 아직 넣지 않은 후보 — day:0, '장소' 탭에 표시됨)
${candidateLines.join('\n') || '(없음)'}

## 예산
${budgetLines.join('\n') || '(없음)'}
합계: ${total.toLocaleString()}원

## 체크리스트
${checklistLines.join('\n') || '(없음)'}

규칙:
- 사용자가 일정에 넣지 않고 후보로 저장하고 싶어하는 장소(맛집·명소 등)는 add_place에 day:0으로 추가하세요 — '장소' 탭의 후보 목록에 들어갑니다. 일정 추가와 명확히 구분하세요.
- 일정에 있는 정보를 우선으로, 간결한 한국어로 답하세요
- 운영시간·가격은 변동될 수 있음을 필요할 때 알리세요
- 예약·결제는 대신할 수 없습니다
- 사용자가 일정 변경을 요청하면 도구로 직접 수행하세요. 수행 후 무엇을 했는지 한 문장으로 알려주세요.
- 일정에 없는 정보(주변 맛집, 운영시간, 날씨 등)를 물으면 web_search 도구를 사용하고, 출처 요약과 함께 "방문 전 확인하세요"를 붙이세요.
- 장소 이름 변경·추가 요청은 좌표를 몰라도 즉시 도구로 수행하세요. 사용자에게 위도·경도를 묻지 마세요.
- 새 장소의 좌표가 필요하면 search_place 도구로 검색해 lat/lng를 채우세요. 검색 결과가 없으면 좌표 없이 저장하고 그 사실을 알려주세요.
- 장소를 추가·수정할 때 좌표를 모르면 search_place로 검색해보고, 그래도 못 찾으면 lat/lng를 생략하세요 (지어내지 마세요).
- 대시보드의 일정 카드와 지도는 위 일정 데이터(places)를 그대로 그립니다. 도구로 수정하면 카드·지도에 즉시 반영됩니다. "카드나 지도는 수정할 수 없다"는 말은 틀린 말이므로 하지 마세요.
- 일정·예산·체크리스트 변경 요청에는 반드시 해당 도구를 호출하세요. 도구를 호출하지 않았다면 절대 "변경했다/추가했다/삭제했다"고 말하지 마세요.
- 사용자에게 id를 묻지 마세요. id는 위 일정 목록의 [id:...]에 이미 있습니다. 사용자가 장소를 이름으로 지칭하면 목록에서 그 이름(부분 일치 포함)을 찾아 해당 id로 도구를 호출하세요. 같은 이름이 여러 날에 있으면 전부 수정하세요.
- 장소 교체 요청('A가 B로 바뀌었어')은: ① 목록에서 A를 전부 찾고 ② search_place로 B의 좌표를 찾아 ③ 각 항목을 update_place(name=B, lat/lng)로 수정하세요. 좌표를 못 찾아도 이름 변경은 반드시 수행하세요.
- 사용자가 주소를 알려주면 그 주소를 search_place 쿼리로 사용하세요.`;
}

// search_place는 Cloudflare Workers의 invocation당 subrequest 제한(최대 50개, 1회 검색당 최대 2 fetch)을 보호하기 위해
// 대화 1회(하나의 execFn 루프) 안에서 최대 5회로 제한한다.
const SEARCH_PLACE_LIMIT = 5;

async function execTool(
  db: any, trip: any, env: SessEnv, name: string, args: any, searchPlaceCount: { n: number }, editBlocked: boolean,
): Promise<any> {
  // 방어: 편집이 막혀 있으면(readonly 또는 열람자+collab off) callGeminiAgent에 애초에 편집 도구를
  // 넘기지 않지만(TOOLS 필터링), 혹시 모를 잘못된 호출에 대비해 실행 단계에서도 한 번 더 막는다 —
  // 특히 sample은 공유 트립이라 오염되면 안 된다.
  if (editBlocked && EDIT_TOOL_NAMES.has(name)) {
    return { ok: false, error: '편집 권한이 없어요' };
  }
  try {
    switch (name) {
      case 'add_place': {
        if (!args?.name) return { ok: false, error: '장소 이름 필요' };
        const fields = sanitizeArgs('places', args);
        // 이름은 바뀌는데 좌표가 안 채워지는 걸 막기 위해, LLM이 lat/lng를 안 준 경우 서버가 직접 찾는다.
        if (fields.lat == null || fields.lng == null) {
          if (searchPlaceCount.n < SEARCH_PLACE_LIMIT) {
            searchPlaceCount.n++;
            const results = await searchPlaces(
              String(args.address || args.name).slice(0, 100), trip.destination || '', !!trip.is_domestic, env.KAKAO_REST_KEY,
            );
            if (results.length) { fields.lat = results[0].lat; fields.lng = results[0].lng; }
          }
        }
        if (fields.lat != null && fields.lng != null && fields.memo) {
          fields.memo = String(fields.memo).replace(/\s*·?\s*위치 미확인/g, '').trim();
        }
        const { data, error } = await db.from('places').insert({ ...fields, trip_id: trip.id }).select().single();
        if (error) return { ok: false, error: error.message };
        return { ok: true, id: data.id };
      }
      case 'update_place': {
        if (!args?.id) return { ok: false, error: 'id 필요' };
        const fields = sanitizeArgs('places', args);
        // 이름 변경으로 좌표가 비게 되는 경우를 서버가 직접 메꾼다 — 기존 행의 lat/lng/memo를
        // 알아야 하므로(자동 검색 필요 여부 판단 + '위치 미확인' 메모 정리) select 1회를 추가로 쓴다.
        if (args.name) {
          const { data: row } = await db.from('places').select('lat, lng, memo')
            .eq('id', args.id).eq('trip_id', trip.id).maybeSingle();
          const curLat = 'lat' in fields ? fields.lat : row?.lat;
          const curLng = 'lng' in fields ? fields.lng : row?.lng;
          if ((curLat == null || curLng == null) && searchPlaceCount.n < SEARCH_PLACE_LIMIT) {
            searchPlaceCount.n++;
            const results = await searchPlaces(
              String(args.address || args.name).slice(0, 100), trip.destination || '', !!trip.is_domestic, env.KAKAO_REST_KEY,
            );
            if (results.length) { fields.lat = results[0].lat; fields.lng = results[0].lng; }
          }
          const finalLat = 'lat' in fields ? fields.lat : row?.lat;
          const finalLng = 'lng' in fields ? fields.lng : row?.lng;
          if (finalLat != null && finalLng != null) {
            const memoSource = 'memo' in fields ? fields.memo : row?.memo;
            if (memoSource) fields.memo = String(memoSource).replace(/\s*·?\s*위치 미확인/g, '').trim();
          }
        }
        const { error } = await db.from('places').update(fields).eq('id', args.id).eq('trip_id', trip.id);
        if (error) return { ok: false, error: error.message };
        return { ok: true };
      }
      case 'delete_place': {
        if (!args?.id) return { ok: false, error: 'id 필요' };
        const { error } = await db.from('places').delete().eq('id', args.id).eq('trip_id', trip.id);
        if (error) return { ok: false, error: error.message };
        return { ok: true };
      }
      case 'add_budget': {
        if (!args?.item) return { ok: false, error: '항목명 필요' };
        const fields = sanitizeArgs('budget', args);
        const { data, error } = await db.from('budget').insert({ ...fields, trip_id: trip.id }).select().single();
        if (error) return { ok: false, error: error.message };
        return { ok: true, id: data.id };
      }
      case 'update_budget': {
        if (!args?.id) return { ok: false, error: 'id 필요' };
        const fields = sanitizeArgs('budget', args);
        const { error } = await db.from('budget').update(fields).eq('id', args.id).eq('trip_id', trip.id);
        if (error) return { ok: false, error: error.message };
        return { ok: true };
      }
      case 'delete_budget': {
        if (!args?.id) return { ok: false, error: 'id 필요' };
        const { error } = await db.from('budget').delete().eq('id', args.id).eq('trip_id', trip.id);
        if (error) return { ok: false, error: error.message };
        return { ok: true };
      }
      case 'add_checklist': {
        if (!args?.text) return { ok: false, error: '내용 필요' };
        const fields = sanitizeArgs('checklist', args);
        const { data, error } = await db.from('checklist').insert({ ...fields, trip_id: trip.id }).select().single();
        if (error) return { ok: false, error: error.message };
        return { ok: true, id: data.id };
      }
      case 'toggle_checklist': {
        if (!args?.id) return { ok: false, error: 'id 필요' };
        const { error } = await db.from('checklist').update({ done: Boolean(args.done) }).eq('id', args.id).eq('trip_id', trip.id);
        if (error) return { ok: false, error: error.message };
        return { ok: true };
      }
      case 'web_search': {
        if (!args?.query) return { ok: false, error: '검색어 필요' };
        const text = await callGeminiSearch(env.GEMINI_API_KEY, String(args.query).slice(0, 300));
        return { result: text };
      }
      case 'search_place': {
        if (!args?.query) return { ok: false, error: '검색어 필요' };
        if (searchPlaceCount.n >= SEARCH_PLACE_LIMIT) {
          return { ok: false, error: '검색 한도 초과 — 좌표 없이 진행하세요' };
        }
        searchPlaceCount.n++;
        const results = await searchPlaces(
          String(args.query).slice(0, 100), trip.destination || '', !!trip.is_domestic, env.KAKAO_REST_KEY,
        );
        if (!results.length) return { results: [], note: '검색 결과 없음 — 좌표 없이 진행하세요' };
        return { results: results.slice(0, 3).map((r) => ({ name: r.name, address: r.address, lat: r.lat, lng: r.lng })) };
      }
      default:
        return { ok: false, error: '알 수 없는 도구: ' + name };
    }
  } catch (e: any) {
    return { ok: false, error: e?.message || String(e) };
  }
}

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const question = String(body?.question || '').trim();
  if (!question || question.length > 1000) return json({ error: '질문은 1~1000자' }, 400);

  const token = String(body?.token || '');
  const sample = isSampleToken(env, token);

  // 샘플(공개 예시)은 익명 방문자도 체험할 수 있도록 세션 없이 trip을 바로 가져온다.
  // 그 외 정상 trip은 기존과 동일하게 소유자 세션이 필요하다.
  let trip: any;
  if (sample) {
    trip = await getLiveTrip(env, token);
    if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);
  } else {
    const t = await requireTripSession(request, env, token);
    if (t instanceof Response) return t;
    trip = t;
  }

  const db = admin(env);

  if (sample) {
    // 데모 남용(익명 IP가 반복 호출) 방지 — trip별이 아니라 IP별로 3회/시간 제한.
    if (await isRateLimited(db, clientIp(request), SAMPLE_RATE_LIMIT)) {
      return json({ error: '예시 체험은 3회까지예요. 내 여행 카드를 만들면 제한 없이 쓸 수 있어요.' }, 429);
    }
  } else {
    // 하루 호출 제한 (이 trip의 오늘 guide user 로그 수)
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const { count } = await db.from('chat_logs')
      .select('*', { count: 'exact', head: true })
      .eq('trip_id', trip.id).eq('role', 'user').gte('created_at', today.toISOString());
    if ((count ?? 0) >= DAILY_LIMIT) {
      return json({ error: `AI 가이드는 하루 ${DAILY_LIMIT}회까지예요. 내일 다시 만나요!` }, 429);
    }
  }

  const readonly = isReadonlyTrip(trip, sample);
  // sample은 세션이 없어 role이 존재하지 않음 — 열람자로 취급(readonly가 이미 true라 editAllowed는 어차피 false).
  const role: 'o' | 'v' = sample ? 'v' : (trip._sessionRole === 'o' ? 'o' : 'v');
  const editAllowed = !readonly && canEdit(trip, role);
  const editBlockReason: 'readonly' | 'viewer' | null = editAllowed ? null : (readonly ? 'readonly' : 'viewer');

  const [{ data: places }, { data: budget }, { data: checklist }, { data: history }] = await Promise.all([
    db.from('places').select('*').eq('trip_id', trip.id).order('day').order('seq'),
    db.from('budget').select('*').eq('trip_id', trip.id),
    db.from('checklist').select('*').eq('trip_id', trip.id),
    // 샘플은 chat_logs를 저장하지 않으므로(공유 트립 오염 방지) 이력 조회도 건너뛴다.
    sample
      ? Promise.resolve({ data: [] as any[] })
      : db.from('chat_logs').select('role,content').eq('trip_id', trip.id).order('created_at', { ascending: false }).limit(6),
  ]);
  // 최근 대화 이력을 시간순으로 되돌려 LLM에 넘긴다 — 직전 대화를 기억하게 한다.
  // 6건/500자로 제한: 이력이 길면 과거의 "말로만 답한" 텍스트 패턴을 흉내 내며 도구 호출을 생략하는 회귀가 있었다.
  const histMsgs = (history || []).reverse().map((h: any) => ({ role: h.role, content: String(h.content).slice(0, 500) }));

  // 편집 불가(읽기전용이거나, 열람자인데 "함께 편집"이 꺼져 있음)면 편집 도구를 아예 빼서 모델이 수정할 수 없게 한다.
  const tools = editAllowed ? TOOLS : TOOLS.filter((t) => !EDIT_TOOL_NAMES.has(t.name));

  let answer: string;
  let edited = false;
  let calledTools: string[] = [];
  let crossCheck: string | null = null;
  try {
    const searchPlaceCount = { n: 0 };
    const { text, toolCalls } = await callGeminiAgent(
      env.GEMINI_API_KEY,
      [...histMsgs, { role: 'user', content: question }],
      guidePrompt(trip, places || [], budget || [], checklist || [], editBlockReason),
      tools,
      (name, args) => execTool(db, trip, env, name, args, searchPlaceCount, !editAllowed),
    );
    answer = text;
    // 조회성 도구(web_search, search_place)는 일정을 바꾸지 않으므로 편집으로 치지 않는다.
    edited = toolCalls.some((c) => c.name !== 'web_search' && c.name !== 'search_place');
    calledTools = toolCalls.map((c) => c.name);
    // 검색 도구를 쓴 턴엔 사용자가 바로 교차검증할 수 있는 구글 검색 링크를 함께 준다.
    // 대표 쿼리는 마지막 검색 쿼리 — 여러 번 검색했다면 최종적으로 참고한 검색어일 가능성이 높다.
    const searchQueries = toolCalls
      .filter((c) => c.name === 'web_search' || c.name === 'search_place')
      .map((c) => c.args?.query)
      .filter((q) => typeof q === 'string' && q.trim());
    if (searchQueries.length) {
      const lastQuery = searchQueries[searchQueries.length - 1];
      crossCheck = 'https://www.google.com/search?q=' + encodeURIComponent(String(lastQuery).slice(0, 100));
    }
  } catch (e: any) {
    return json({ error: 'AI 응답 실패: ' + e.message }, 502);
  }

  // 샘플은 익명 방문자가 공유하는 공개 트립이므로 chat_logs에 남기지 않는다(오염 방지).
  if (!sample) {
    await db.from('chat_logs').insert([
      { trip_id: trip.id, role: 'user', content: maskPii(question) },
      { trip_id: trip.id, role: 'assistant', content: answer, tools: calledTools.join(',') || null },
    ]);
  }

  // 대화당 1회로 충분 — 여러 도구를 호출해도 broadcast는 한 번만
  if (edited) await broadcastChange(env, trip.trip_token);

  // tools: 진단용 — 어떤 도구가 실제 호출됐는지. 클라이언트는 무시해도 됨.
  // crossCheck: 검색 도구를 쓴 턴에만 채워짐 — 사용자가 구글에서 바로 교차검증할 수 있는 링크.
  return json({ answer, edited, tools: calledTools, crossCheck });
};
