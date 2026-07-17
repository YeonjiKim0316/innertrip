// budgeter — 예산 담당 (조건부: 사용자가 예산을 물었을 때만).
// 하지 말 것: 일정에 없는 항목을 만들지 않는다.
import { callGemini } from '../lib/gemini';

const PROMPT = `당신은 여행 예산 담당자입니다. 주어진 여행 일정을 보고 예산표를 만듭니다.

규칙:
- 일정에 실제로 있는 항목만 예산에 넣으세요 (없는 활동을 지어내지 마세요)
- 한국 기준 원화(KRW) 정수로. 1인 기준이 아니라 인원 전체 합계
- 항목: 교통·숙소·식사·액티비티·기타 정도로 묶으세요
- 금액은 대략적인 시세 기준이며 정확할 필요는 없습니다

아래 마크다운 표만 출력하세요. 설명·코드펜스 금지:

## 예산
| 항목 | 금액 | 메모 |
| --- | --- | --- |
| 숙소 (2박) | 400000 | 4인 기준 |`;

// trip-md에 "## 예산" 섹션을 덧붙인 md를 반환
export async function runBudgeter(apiKey: string, md: string): Promise<string> {
  if (/^##\s+예산/m.test(md)) return md; // 이미 있으면 건드리지 않음
  const out = await callGemini(apiKey, [{ role: 'user', content: md }], PROMPT, 0.4);
  const table = out.replace(/```[a-z-]*\n?/g, '').trim();
  if (!/^##\s+예산/m.test(table)) return md; // 형식 이탈 시 원본 유지
  return md.trimEnd() + '\n\n' + table + '\n';
}
