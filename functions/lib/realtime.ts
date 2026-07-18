// Supabase Realtime broadcast — 데이터 변경을 동행자 탭에 즉시 알려 폴링 간격을 늘릴 수 있게 한다.
// best-effort: 브로드캐스트가 실패해도 클라이언트 폴링(30초 구독 중 / 5초 미구독)이 안전망이라
// 절대 던지지 않고 조용히 무시한다. DB 저장 성공 여부와는 무관하게 호출부의 응답 지연을 최소화하려고
// 별도 await 외에 재시도·큐잉은 두지 않는다.
import { Env } from './supa';

export async function broadcastChange(env: Env, tripToken: string): Promise<void> {
  if (!env.SUPABASE_URL || !env.SERVICE_ROLE || !tripToken) return;
  try {
    await fetch(`${env.SUPABASE_URL}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: env.SERVICE_ROLE,
        Authorization: `Bearer ${env.SERVICE_ROLE}`,
      },
      body: JSON.stringify({
        messages: [{ topic: 'trip:' + tripToken, event: 'changed', payload: {} }],
      }),
    });
  } catch {
    // 브로드캐스트 실패는 무시 — 폴링이 안전망
  }
}
