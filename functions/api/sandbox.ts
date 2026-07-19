import { Env, admin, json } from '../lib/supa';
// @ts-ignore - 기존 ESM 파서 (타입 없음)
import { parseTripMd, validateTripMd } from '../lib/trip-md-parser.mjs';
import { isDomestic } from '../lib/gemini';
import { geocodeOne, geocodeArea, GeoBudget, isNonGeocodable, majorityDomestic } from '../lib/geocode';
import { isRateLimited, clientIp, RateRule } from '../lib/ratelimit';

// 비용 소진(DoS) 방어: sandbox 생성(뒤이은 지오코딩 fetch 다발 포함) 남발을 IP당으로 제한.
const SANDBOX_IP_RULE: RateRule = { key: 'sandbox_md', windowSec: 3600, max: 20 };

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  if (!body?.tripMd) return json({ error: 'tripMd 필요' }, 400);

  const v = validateTripMd(body.tripMd);
  if (!v.ok) return json({ error: '형식 오류', details: v.errors }, 422);
  const data = parseTripMd(body.tripMd);

  const db = admin(env);

  if (await isRateLimited(db, clientIp(request), SANDBOX_IP_RULE)) {
    return json({ error: '요청이 많아 잠시 후 다시 시도해주세요.' }, 429);
  }

  const { data: sb, error: sbErr } = await db.rpc('create_sandbox_trip');
  if (sbErr || !sb?.[0]) return json({ error: 'sandbox 생성 실패' }, 500);
  const { id: tripId, trip_token: token } = sb[0];

  const domestic = isDomestic(data.trip.destination || '');
  const { error: upErr } = await db.from('trips').update({
    title: data.trip.title || '',
    destination: data.trip.destination || '',
    is_domestic: domestic,
    start_date: /^\d{4}-\d{2}-\d{2}$/.test(data.trip.start || '') ? data.trip.start : null,
    end_date: /^\d{4}-\d{2}-\d{2}$/.test(data.trip.end || '') ? data.trip.end : null,
    meta: {
      hotel: data.trip.hotel || null, flights: data.trip.flights || null,
      nights: data.trip.nights || null, people: data.trip.people || null,
      fx_note: data.trip.fx_note || null, budget_total: data.trip.budget_total || null,
    },
  }).eq('id', tripId);
  if (upErr) return json({ error: 'trip 업데이트 실패: ' + upErr.message }, 500);

  // 파서는 빈 셀을 ""로 반환 → 숫자 컬럼엔 null로 변환
  const num = (v: any) => (v === '' || v == null || isNaN(Number(v)) ? null : Number(v));
  const KINDS = ['hotel', 'activity', 'food', 'sight', 'transport', 'etc'];
  const warnings: string[] = [];
  const places = (data.places || []).map((p: any) => ({
    trip_id: tripId, day: num(p.day), seq: num(p.seq),
    name: p.name, kind: KINDS.includes(p.kind) ? p.kind : 'etc', time: p.time || null,
    lat: num(p.lat), lng: num(p.lng), memo: p.memo || null,
  }));

  // 좌표 없는 곳 지오코딩. AI 챗 경로는 verifier가 이미 채웠으므로 대개 여기서 할 일이 없다.
  // md 직접 입력(B2B) 경로에선 여기가 유일한 지오코딩 지점 → 상한 8건.
  const dest = data.trip.destination || '';
  const needGeo = places.filter((p: any) => p.lat == null && !isNonGeocodable(p.name, p.kind)).slice(0, 8);
  if (needGeo.length) {
    // Cloudflare Workers 무료 플랜 subrequest 50개 제한 대비 — 지오코딩 fetch 예산 상한
    const budget: GeoBudget = { left: 20 };
    const center = await geocodeArea(dest, domestic, env.KAKAO_REST_KEY, budget, db);
    for (const p of needGeo) {
      const g = await geocodeOne(p.name, dest, domestic, env.KAKAO_REST_KEY, center, budget, db);
      if (g) { p.lat = g.lat; p.lng = g.lng; }
      else warnings.push(`좌표 미확인: ${p.name}`);
    }
  }

  // destination 문자열 휴리스틱(isDomestic)이 놓친 경우, 실제 지오코딩된 좌표의 다수결로 교정한다.
  const majority = majorityDomestic(places);
  if (majority !== null && majority !== domestic) {
    await db.from('trips').update({ is_domestic: majority }).eq('id', tripId);
  }

  if (places.length) {
    const { error: plErr } = await db.from('places').insert(places);
    if (plErr) return json({ error: 'places 삽입 실패: ' + plErr.message }, 500);
  }

  // md에 예산·체크리스트 섹션이 있으면 함께 저장 (B2B md 지원)
  const budget = (data.budget || []).map((b: any) => ({
    trip_id: tripId, item: b.item,
    amount: Number(String(b.amount).replace(/[^\d.-]/g, '')) || 0,  // "1,200,000원" 허용
    memo: b.memo || null,
  }));
  if (budget.length) await db.from('budget').insert(budget);
  const checklist = (data.checklist || []).map((c: any) => ({
    trip_id: tripId, text: typeof c === 'string' ? c : c.text, done: false,
  })).filter((c: any) => c.text);
  if (checklist.length) await db.from('checklist').insert(checklist);

  const { data: trip } = await db.from('trips').select('expires_at').eq('id', tripId).single();
  return json({ token, tripId, expiresAt: trip?.expires_at, warnings });
};
