import { Env, admin, json } from '../lib/supa';
// @ts-ignore - 기존 ESM 파서 (타입 없음)
import { parseTripMd, validateTripMd } from '../lib/trip-md-parser.mjs';
import { isDomestic } from '../lib/gemini';
import { geocodeOne } from '../lib/geocode';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  if (!body?.tripMd) return json({ error: 'tripMd 필요' }, 400);

  const v = validateTripMd(body.tripMd);
  if (!v.ok) return json({ error: '형식 오류', details: v.errors }, 422);
  const data = parseTripMd(body.tripMd);

  const db = admin(env);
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

  // 좌표 없는 곳 최대 5건만 지오코딩 (응답 시간 보호). 나머지는 SP4 배치에서.
  let geocoded = 0;
  for (const p of places) {
    if (p.lat != null || geocoded >= 5) continue;
    const g = await geocodeOne(p.name, data.trip.destination || '', domestic, env.KAKAO_REST_KEY);
    if (g) { p.lat = g.lat; p.lng = g.lng; geocoded++; }
    else warnings.push(`좌표 미확인: ${p.name}`);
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
