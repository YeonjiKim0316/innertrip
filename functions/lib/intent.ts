// 사용자 메시지에서 조건부 에이전트 트리거를 감지한다.
// ponytail: 정규식 휴리스틱. LLM 분류기는 호출 1회를 더 쓰는데, 이 정도 판단엔 과잉.
//           오탐이 나면 에이전트가 한 번 더 도는 정도라 손해가 작다.

// 한국어 활용형 때문에 어간으로 매칭한다 (챙길/챙겨야/챙기세요 → "챙")
const BUDGET_RE = /예산|비용|얼마|경비|가격|견적/;
const CHECK_RE = /준비물|챙기|챙겨|챙길|가져가|체크리스트|짐\s|안전|주의사항|필요한\s*것/;

export interface Intents {
  budget: boolean;
  checklist: boolean;
}

// 대화 전체(user 메시지만)에서 감지. 한 번 요청하면 이후 턴에도 유지된다.
export function detectIntents(messages: { role: string; content: string }[]): Intents {
  const userText = messages
    .filter((m) => m.role === 'user')
    .map((m) => m.content)
    .join('\n');
  return {
    budget: BUDGET_RE.test(userText),
    checklist: CHECK_RE.test(userText),
  };
}
