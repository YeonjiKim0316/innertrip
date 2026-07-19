// IP 레이트리밋 — 비용 소진(DoS) 방어. sandbox 생성처럼 Gemini/지도 쿼터를 태우는 경로 앞단에서 호출한다.
// Cloudflare Workers 무료 플랜엔 KV가 없어 Supabase rl_incr(0014 마이그레이션) 원자적 카운터를 쓴다.

export interface RateRule {
  key: string;       // 룰 이름. 최종 rl_key는 `${key}:${ip}` (전역 체크는 `${key}:global`)
  windowSec: number; // 윈도우 길이(초)
  max: number;       // 윈도우당 허용 횟수 — 이 값을 "초과"하면 차단
}

// 실패(DB 오류)는 열어준다 — fail-open. 레이트리밋 인프라 장애로 정상 사용자를 막지 않기 위함.
async function overLimit(db: any, rlKey: string, windowSec: number, max: number): Promise<boolean> {
  try {
    const bucket = Math.floor(Date.now() / 1000 / windowSec);
    const { data, error } = await db.rpc('rl_incr', { p_key: rlKey, p_bucket: bucket });
    if (error) return false; // fail-open
    return Number(data) > max;
  } catch {
    return false; // fail-open
  }
}

// 단일 룰(IP 기준)만 검사할 때.
export async function isRateLimited(db: any, ip: string, rule: RateRule): Promise<boolean> {
  return overLimit(db, `${rule.key}:${ip}`, rule.windowSec, rule.max);
}

// IP별 룰 + 전역(global) 룰을 함께 검사한다. 하나라도 초과하면 차단.
// rules는 [ip기준 룰, ...] 형태로 받되, key가 같은 룰을 IP/전역 양쪽에 적용하고 싶으면
// 호출부에서 두 RateRule을 배열로 넘기면 된다 (예: chat용 IP룰 + chat용 전역룰).
export async function checkLimits(
  db: any,
  ip: string,
  rules: { rule: RateRule; scope?: 'ip' | 'global' }[],
): Promise<boolean> {
  for (const { rule, scope } of rules) {
    const rlKey = scope === 'global' ? `${rule.key}:global` : `${rule.key}:${ip}`;
    if (await overLimit(db, rlKey, rule.windowSec, rule.max)) return true;
  }
  return false;
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}
