// AI 가이드 — 결제된 trip의 대시보드 챗봇. 일정 데이터를 컨텍스트로 Q&A.
// planner(일정 생성)와 다른 역할: 이미 있는 일정을 안내한다.
import { admin, json } from '../lib/supa';
import { requireTripSession, SessEnv } from '../lib/auth';
import { callGemini } from '../lib/gemini';
import { maskPii } from '../lib/pii';

const DAILY_LIMIT = 30;

function guidePrompt(trip: any, places: any[], budget: any[]): string {
  const lines = places.map((p) =>
    `Day${p.day ?? '?'}-${p.seq ?? '?'} [${p.kind}] ${p.name}${p.time ? ' (' + p.time + ')' : ''}${p.memo ? ' — ' + p.memo : ''}`);
  const budgetLines = budget.map((b) => `${b.item}: ${Number(b.amount).toLocaleString()}원${b.memo ? ' (' + b.memo + ')' : ''}`);
  const total = budget.reduce((s, b) => s + Number(b.amount || 0), 0);
  return `당신은 이 여행의 AI 가이드입니다. 아래 확정된 일정 정보로 질문에 답하세요.

## 여행 정보
제목: ${trip.title} / 목적지: ${trip.destination} / 기간: ${trip.start_date} ~ ${trip.end_date}

## 일정
${lines.join('\n') || '(없음)'}

## 예산
${budgetLines.join('\n') || '(없음)'}
합계: ${total.toLocaleString()}원

규칙:
- 일정에 있는 정보를 우선으로, 간결한 한국어로 답하세요
- 일정에 없는 것(주변 추천 등)을 물으면 일반 지식으로 답하되 "일정 외 정보예요. 방문 전 확인하세요"를 붙이세요
- 운영시간·가격은 변동될 수 있음을 필요할 때 알리세요
- 예약·결제는 대신할 수 없습니다`;
}

export const onRequestPost: PagesFunction<SessEnv> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const question = String(body?.question || '').trim();
  if (!question || question.length > 1000) return json({ error: '질문은 1~1000자' }, 400);

  const trip = await requireTripSession(request, env, String(body?.token || ''));
  if (trip instanceof Response) return trip;

  const db = admin(env);

  // 하루 호출 제한 (이 trip의 오늘 guide user 로그 수)
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const { count } = await db.from('chat_logs')
    .select('*', { count: 'exact', head: true })
    .eq('trip_id', trip.id).eq('role', 'user').gte('created_at', today.toISOString());
  if ((count ?? 0) >= DAILY_LIMIT) {
    return json({ error: `AI 가이드는 하루 ${DAILY_LIMIT}회까지예요. 내일 다시 만나요!` }, 429);
  }

  const [{ data: places }, { data: budget }] = await Promise.all([
    db.from('places').select('*').eq('trip_id', trip.id).order('day').order('seq'),
    db.from('budget').select('*').eq('trip_id', trip.id),
  ]);

  let answer: string;
  try {
    answer = await callGemini(
      env.GEMINI_API_KEY,
      [{ role: 'user', content: question }],
      guidePrompt(trip, places || [], budget || []),
      0.5,
    );
  } catch (e: any) {
    return json({ error: 'AI 응답 실패: ' + e.message }, 502);
  }

  await db.from('chat_logs').insert([
    { trip_id: trip.id, role: 'user', content: maskPii(question) },
    { trip_id: trip.id, role: 'assistant', content: answer },
  ]);

  return json({ answer });
};
