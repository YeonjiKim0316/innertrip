// 좌표 없는 장소가 많은 md(수십 행)를 한 invocation의 subrequest 상한 안에서
// 나눠 처리하는 페이지네이션 엔드포인트. 클라이언트가 page를 늘려가며 pages만큼 반복 호출한다.
import { Env, admin, json, getLiveTrip } from '../lib/supa';
import { verifySession, getCookie, sessionCookieName } from '../lib/session';
import { geocodeOne, geocodeArea, GeoBudget, isNonGeocodable, majorityDomestic } from '../lib/geocode';
import { callGemini, isDomestic } from '../lib/gemini';
import { broadcastChange } from '../lib/realtime';
import { isRateLimited, clientIp, RateRule } from '../lib/ratelimit';

interface SessEnv extends Env { SESSION_SECRET: string; }

const PAGE_SIZE = 10;
// 비용 소진(DoS) 방어: 좌표 보완 스윕은 fetch를 많이 유발하므로 IP당으로 제한.
const GEOCODE_MORE_IP_RULE: RateRule = { key: 'geocode_more', windowSec: 3600, max: 60 };
const TRANSLATE_SYSTEM_PROMPT =
  '여행지 명칭 번역가입니다. 각 한국어 장소명을 지도(OpenStreetMap)에서 검색 가능한 현지어 또는 영어 정식 명칭으로 바꾸세요. ' +
  '도시명이 포함되면 유지하세요. 출력은 JSON 배열만: [{"old":"...","new":"..."}]';

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);
  const page = Number.isFinite(body?.page) ? Math.max(0, Math.floor(Number(body.page))) : 0;
  const translate = !!body?.translate;

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);

  // sandbox(미리보기)는 공개 정책과 동일하게 세션 불필요, paid는 세션 쿠키 필수
  if (!trip.is_sandbox) {
    const sess = getCookie(request, sessionCookieName(token));
    const valid = await verifySession(env.SESSION_SECRET, sess);
    if (valid !== token) return json({ error: '입장이 필요해요', needAuth: true }, 401);
  }

  const db = admin(env);

  if (await isRateLimited(db, clientIp(request), GEOCODE_MORE_IP_RULE)) {
    return json({ error: '요청이 많아 잠시 후 다시 시도해주세요.' }, 429);
  }

  const dest = trip.destination || '';

  // day/seq 순으로 안정 정렬 — 페이지가 매번 같은 순서를 가리키게 해서 앞 10곳만 무한 재시도되는 걸 막는다.
  const { data: places, error } = await db.from('places').select('id, name, kind, lat, lng, memo')
    .eq('trip_id', trip.id).order('day').order('seq');
  if (error) return json({ error: '조회 실패: ' + error.message }, 500);

  const allPlaces = places || [];
  const missing = allPlaces.filter((p: any) => p.lat == null);
  // 이동 경로·자유시간 같은 항목은 애초에 좌표가 없는 게 정상 — 처리 대상에서 제외
  const candidates = missing.filter((p: any) => !isNonGeocodable(p.name, p.kind));

  // 검색 전략용 domestic 산출: 저장된 trips.is_domestic은 과거 오판(예: EU 다국가 여행이 국내로
  // 잘못 저장)일 수 있으므로 그대로 신뢰하지 않는다. 좌표가 이미 채워진 곳이 2곳 이상이면 그 다수결을,
  // 아니면 목적지 문자열을 다시 판정해서 쓴다.
  const coorded = allPlaces.filter((p: any) => p.lat != null);
  const mv = majorityDomestic(coorded);
  const domestic = mv !== null ? mv : isDomestic(dest);

  if (translate) {
    return handleTranslate(env, db, trip, dest, domestic, candidates);
  }

  const pages = Math.max(1, Math.ceil(candidates.length / PAGE_SIZE));
  const batch = candidates.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  // Cloudflare Workers 무료 플랜 subrequest 50개 제한 대비 — 한 번에 최대 30 fetch만 소비
  const budget: GeoBudget = { left: 30 };
  const center = await geocodeArea(dest, domestic, env.KAKAO_REST_KEY, budget, db);

  let resolved = 0;
  for (const p of batch) {
    const g = await geocodeOne(p.name, dest, domestic, env.KAKAO_REST_KEY, center, budget, db);
    if (!g) continue;
    const payload: any = { lat: g.lat, lng: g.lng };
    // 좌표가 채워졌으니 카드에 남아있던 '위치 미확인' 메모 문구를 정리한다 — 이미 가진 행 데이터라 추가 조회 없음.
    if (p.memo) payload.memo = String(p.memo).replace(/\s*·?\s*위치 미확인/g, '').trim();
    const { error: upErr } = await db.from('places').update(payload).eq('id', p.id);
    if (!upErr) resolved++;
  }

  const domesticCorrected = await correctDomesticIfNeeded(db, trip);
  if (resolved > 0) await broadcastChange(env, trip.trip_token);

  // db 재조회 없이 이번 호출 기준으로 계산 — candidates는 이번 호출 시작 시점의 미해결 후보 전체.
  const remaining = Math.max(0, candidates.length - resolved);
  return json({ processed: batch.length, resolved, remaining, page, pages, domesticCorrected });
};

// 좌표 있는 장소 전체의 다수결로 국내/해외를 재판정해 trips.is_domestic을 교정한다.
async function correctDomesticIfNeeded(db: any, trip: any): Promise<boolean> {
  const { data: freshAll } = await db.from('places').select('lat, lng').eq('trip_id', trip.id).not('lat', 'is', null);
  const majority = majorityDomestic(freshAll || []);
  if (majority === null || majority === trip.is_domestic) return false;
  const { error: corrErr } = await db.from('trips').update({ is_domestic: majority }).eq('id', trip.id);
  return !corrErr;
}

// 이름 기반 지오코딩이 계속 실패하는 장소(주로 해외 지명의 한글 표기)를 위한 번역 패스.
// Gemini로 현지어/영어 정식 명칭으로 바꿔 다시 검색만 하고, 화면에 보이는 place.name은 건드리지 않는다.
async function handleTranslate(
  env: SessEnv, db: any, trip: any, dest: string, domestic: boolean, candidates: any[],
): Promise<Response> {
  const fail = () => json({ processed: 0, resolved: 0, translated: false });
  if (!env.GEMINI_API_KEY) return fail();

  const targets = candidates.slice(0, 15);
  if (!targets.length) return fail();

  let pairs: { old: string; new: string }[] = [];
  try {
    const names = targets.map((p: any) => p.name);
    const text = await callGemini(
      env.GEMINI_API_KEY,
      [{ role: 'user', content: JSON.stringify(names) + ' (여행지: ' + dest + ')' }],
      TRANSLATE_SYSTEM_PROMPT,
      0.2,
    );
    const m = text.match(/\[[\s\S]*\]/);
    pairs = m ? JSON.parse(m[0]) : [];
  } catch {
    return fail();
  }
  if (!Array.isArray(pairs) || !pairs.length) return fail();

  const byOld = new Map(pairs.filter((p) => p && p.old && p.new).map((p) => [p.old, p.new]));
  const budget: GeoBudget = { left: 35 };
  let resolved = 0;
  for (const p of targets) {
    const newName = byOld.get(p.name);
    if (!newName) continue;
    const g = await geocodeOne(newName, dest, domestic, env.KAKAO_REST_KEY, null, budget, db);
    if (!g) continue;
    const payload: any = { lat: g.lat, lng: g.lng };
    if (p.memo) payload.memo = String(p.memo).replace(/\s*·?\s*위치 미확인/g, '').trim();
    const { error: upErr } = await db.from('places').update(payload).eq('id', p.id);
    if (!upErr) resolved++;
  }

  const domesticCorrected = await correctDomesticIfNeeded(db, trip);
  if (resolved > 0) await broadcastChange(env, trip.trip_token);
  return json({ processed: targets.length, resolved, translated: true, domesticCorrected });
}
