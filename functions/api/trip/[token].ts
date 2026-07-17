import { Env, admin, json, getLiveTrip } from '../../lib/supa';

export const onRequestGet: PagesFunction<Env> = async ({ params, env }) => {
  const token = String(params.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);

  const db = admin(env);
  const [{ data: places }, { data: budget }, { data: checklist }] = await Promise.all([
    db.from('places').select('*').eq('trip_id', trip.id).order('day').order('seq'),
    db.from('budget').select('*').eq('trip_id', trip.id),
    db.from('checklist').select('*').eq('trip_id', trip.id),
  ]);

  // 민감 필드 제외
  const { family_pw_hash, payment_id, owner_id, ...safeTrip } = trip;
  return json({ trip: safeTrip, places: places || [], budget: budget || [], checklist: checklist || [] });
};
