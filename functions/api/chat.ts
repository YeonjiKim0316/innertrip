import { Env, admin, json, getLiveTrip } from '../lib/supa';
import { runPipeline } from '../agents/pipeline';
import { maskPii } from '../lib/pii';
import { naverKeysFrom } from '../lib/geocode';

const MAX_USER_MSGS = 15;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const messages = body?.messages;
  if (!Array.isArray(messages) || !messages.length) return json({ error: 'messages 필요' }, 400);
  const last = messages[messages.length - 1];
  if (last.role !== 'user' || typeof last.content !== 'string' || last.content.length > 2000) {
    return json({ error: '마지막 메시지는 2000자 이하 user 여야 함' }, 400);
  }

  const db = admin(env);

  // token 확보 (없으면 sandbox 생성해 대화를 묶는다)
  let token: string = body.token || '';
  let tripId: string;
  if (token) {
    const trip = await getLiveTrip(env, token);
    if (!trip) return json({ error: '샘플이 만료되었습니다. 새로 시작해주세요.' }, 410);
    tripId = trip.id;
  } else {
    const { data: sb, error } = await db.rpc('create_sandbox_trip');
    if (error || !sb?.[0]) return json({ error: 'sandbox 생성 실패' }, 500);
    tripId = sb[0].id; token = sb[0].trip_token;
  }

  // 호출 제한: 이 trip의 user 로그 수
  const { count } = await db.from('chat_logs')
    .select('*', { count: 'exact', head: true })
    .eq('trip_id', tripId).eq('role', 'user');
  if ((count ?? 0) >= MAX_USER_MSGS) {
    return json({ error: `무료 대화는 ${MAX_USER_MSGS}회까지입니다. 결제 후 계속 이용하세요.`, token }, 429);
  }

  let result;
  try {
    result = await runPipeline(env.GEMINI_API_KEY, env.KAKAO_REST_KEY, messages, db, naverKeysFrom(env));
  } catch (e: any) {
    return json({ error: 'AI 응답 실패: ' + e.message, token }, 502);
  }

  // 로그 저장 (마지막 user 메시지 + assistant 응답)
  await db.from('chat_logs').insert([
    { trip_id: tripId, role: 'user', content: maskPii(last.content) },
    { trip_id: tripId, role: 'assistant', content: result.reply },
  ]);

  return json({
    reply: result.reply,
    tripMd: result.tripMd,
    token,
    agents: result.agents,
    verify: result.report,
  });
};
