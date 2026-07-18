// 좌표 없는 장소가 많은 md(수십 행)를 한 invocation의 subrequest 상한 안에서
// 나눠 처리하는 페이지네이션 엔드포인트. 클라이언트가 remaining > 0인 동안 반복 호출한다.
import { Env, admin, json, getLiveTrip } from '../lib/supa';
import { verifySession, getCookie, sessionCookieName } from '../lib/session';
import { geocodeOne, geocodeArea, GeoBudget, isNonGeocodable, majorityDomestic } from '../lib/geocode';

interface SessEnv extends Env { SESSION_SECRET: string; }

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const token = String(body?.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);

  // sandbox(미리보기)는 공개 정책과 동일하게 세션 불필요, paid는 세션 쿠키 필수
  if (!trip.is_sandbox) {
    const sess = getCookie(request, sessionCookieName(token));
    const valid = await verifySession(env.SESSION_SECRET, sess);
    if (valid !== token) return json({ error: '입장이 필요해요', needAuth: true }, 401);
  }

  const db = admin(env);
  const { data: places, error } = await db.from('places').select('id, name, kind')
    .eq('trip_id', trip.id).is('lat', null);
  if (error) return json({ error: '조회 실패: ' + error.message }, 500);

  // 이동 경로·자유시간 같은 항목은 애초에 좌표가 없는 게 정상 — 처리 대상에서 제외
  const candidates = (places || []).filter((p: any) => !isNonGeocodable(p.name, p.kind));

  // Cloudflare Workers 무료 플랜 subrequest 50개 제한 대비 — 한 번에 최대 10건만 처리
  const budget: GeoBudget = { left: 30 };
  const dest = trip.destination || '';
  const center = await geocodeArea(dest, trip.is_domestic, env.KAKAO_REST_KEY, budget, db);

  const batch = candidates.slice(0, 10);
  let resolved = 0;
  for (const p of batch) {
    const g = await geocodeOne(p.name, dest, trip.is_domestic, env.KAKAO_REST_KEY, center, budget, db);
    if (!g) continue;
    const { error: upErr } = await db.from('places').update({ lat: g.lat, lng: g.lng }).eq('id', p.id);
    if (!upErr) resolved++;
  }

  // destination 문자열 휴리스틱이 놓친 경우, 지금까지 채워진 좌표 전체의 다수결로 국내/해외를 재판정한다.
  let domesticCorrected = false;
  const { data: allPlaces } = await db.from('places').select('lat, lng').eq('trip_id', trip.id).not('lat', 'is', null);
  const majority = majorityDomestic(allPlaces || []);
  if (majority !== null && majority !== trip.is_domestic) {
    const { error: corrErr } = await db.from('trips').update({ is_domestic: majority }).eq('id', trip.id);
    if (!corrErr) domesticCorrected = true;
  }

  return json({ processed: batch.length, resolved, remaining: candidates.length - resolved, domesticCorrected });
};
