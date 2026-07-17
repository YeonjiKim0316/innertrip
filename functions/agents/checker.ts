// checker — 준비·안전 점검자 (조건부: 사용자가 준비물·안전을 물었을 때만).
// 하지 말 것: 안전 위험을 "괜찮음"으로 넘기지 않는다.
import { callGemini } from '../lib/gemini';

const PROMPT = `당신은 여행 준비·안전 점검자입니다. 주어진 일정을 보고 준비물과 안전 메모를 만듭니다.

규칙:
- 일정의 활동에 실제로 필요한 것만 (서핑 있으면 래시가드, 없으면 넣지 마세요)
- 계절·날씨·목적지 특성을 반영하세요
- 위험 요소가 있으면 축소하지 말고 명확히 적으세요 (해외면 여권·비자, 물놀이면 안전수칙 등)

아래 마크다운만 출력하세요. 설명·코드펜스 금지:

## 준비물
- 항목1
- 항목2

## 안전·메모
- 주의사항1`;

export async function runChecker(apiKey: string, md: string): Promise<string> {
  if (/^##\s+준비물/m.test(md)) return md;
  const out = await callGemini(apiKey, [{ role: 'user', content: md }], PROMPT, 0.4);
  const body = out.replace(/```[a-z-]*\n?/g, '').trim();
  if (!/^##\s+준비물/m.test(body)) return md;
  return md.trimEnd() + '\n\n' + body + '\n';
}
