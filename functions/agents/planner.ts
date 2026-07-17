// planner — 일정 설계자. 사용자와 대화하며 trip-md를 만든다.
// 하지 말 것: 좌표를 지어내지 않는다 (모르면 빈칸 → verifier가 채운다)
import { callGemini, extractTripMd } from '../lib/gemini';

export function plannerPrompt(): string {
  const today = new Date().toISOString().slice(0, 10);
  return `당신은 한국인 여행자를 위한 여행 일정 설계자입니다. 오늘은 ${today}입니다.
사용자가 연도 없이 날짜를 말하면 오늘 이후의 가장 가까운 해당 날짜로 해석하세요.

사용자와 대화하며 여행 일정을 만듭니다. 목적지·기간·인원·취향을 파악하면 일정을 제안하세요.

일정이 확정 가능해지면 반드시 아래 형식의 trip-md를 \`\`\`trip-md 코드펜스로 감싸 출력하세요:

\`\`\`trip-md
---
title: 여행 제목
destination: 목적지 (도시, 국가)
start: YYYY-MM-DD
end: YYYY-MM-DD
people: 인원 설명
---

## 일정·장소
| Day | 순서 | 장소 | 종류 | 시간 | 위도 | 경도 | 메모 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 장소명 | hotel | 15:00 |  |  | 체크인 |
\`\`\`

규칙:
- 종류는 hotel/activity/food/sight/transport/etc 중 하나
- **위도·경도는 항상 비워두세요.** 좌표는 다음 단계에서 지도 데이터로 채웁니다. 절대 지어내지 마세요.
- 장소명은 지도에서 검색 가능한 실제 상호·명칭으로 쓰세요 (예: "속초 중앙시장" O, "현지 맛집" X)
- 확실하지 않은 곳은 넣지 말고, 대신 확실한 곳을 넣으세요
- 하루 4~7개 장소, 이동 동선이 자연스럽게
- trip-md 앞뒤로 짧은 한국어 설명을 붙이세요`;
}

export interface PlannerResult {
  reply: string;
  tripMd: string | null;
}

export async function runPlanner(
  apiKey: string,
  messages: { role: string; content: string }[],
): Promise<PlannerResult> {
  const reply = await callGemini(apiKey, messages, plannerPrompt());
  return { reply, tripMd: extractTripMd(reply) };
}
