// 1순위 3.1-flash-lite: 저가이면서 2.5-lite보다 도구 호출·추론 품질 우수 (사용자 결정 2026-07-18).
// 429/503 시 다음 모델로 폴백.
const MODELS = ['gemini-3.1-flash-lite', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];

// 국내 판정: 해외 지명 키워드가 없고 한국 지명이거나 순한글 짧은 지명이면 국내로 본다.
// ponytail: 키워드 휴리스틱. 오판 시 사용자 편집(SP4)에서 수정 가능.
const KR_HINTS = ['서울','부산','제주','강원','양양','속초','강릉','경주','전주','여수','대구','인천','광주','대전','울산','가평','포항','통영','거제','남해','춘천','평창','단양','안동','목포','군산'];
const ABROAD_HINTS = ['일본','중국','미국','유럽','프랑스','이탈리아','스페인','영국','독일','태국','베트남','필리핀','대만','홍콩','싱가포르','발리','괌','사이판','하와이','도쿄','오사카','교토','후쿠오카','방콕','다낭','세부','타이베이','파리','런던','로마','프라하','부다페스트','빈','취리히','뉴욕','la','오스트리아','헝가리','체코','스위스','포르투갈','그리스','네덜란드','벨기에','크로아티아','튀르키예','터키','폴란드','노르웨이','스웨덴','핀란드','덴마크','아이슬란드','이집트','모로코','호주','뉴질랜드','캐나다','브라질','멕시코','아르헨티나','페루','인도','인도네시아','말레이시아','라오스','캄보디아','미얀마','몽골','러시아','우즈베키스탄','카자흐스탄','스리랑카','네팔','비엔나','잘츠부르크'];

export function isDomestic(destination: string): boolean {
  const d = destination.toLowerCase();
  if (ABROAD_HINTS.some((h) => d.includes(h.toLowerCase()))) return false;
  if (KR_HINTS.some((h) => d.includes(h))) return true;
  return /^[가-힣\s\d·,]+$/.test(destination);
}

export function buildSystemPrompt(): string {
  const today = new Date().toISOString().slice(0, 10);
  return `당신은 한국인 여행자를 위한 여행 일정 기획자입니다. 오늘은 ${today}입니다.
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
notes: 안전·준비 메모 (선택)
---

## 일정·장소
| Day | 순서 | 장소 | 종류 | 시간 | 위도 | 경도 | 메모 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 장소명 | hotel | 15:00 |  |  | 체크인 |
\`\`\`

규칙:
- 종류는 hotel/activity/food/sight/transport/etc 중 하나
- 위도·경도는 확실한 곳만 채우고 모르면 비워두세요 (지어내지 마세요)
- 실존하는 장소만 추천하세요. 확실하지 않으면 "OO 지역의 현지 식당" 같은 일반 표현을 쓰세요
- 하루 4~7개 장소, 이동 동선이 자연스럽게
- trip-md 앞뒤로 짧은 한국어 설명을 붙이세요`;
}

// 응답 텍스트에서 ```trip-md ... ``` 내용 추출. 없으면 null.
export function extractTripMd(text: string): string | null {
  const m = text.match(/```trip-md\s*\n([\s\S]*?)```/);
  return m ? m[1].trim() : null;
}

// 가이드(callGeminiAgent)도 동일 우선순위 (사용자 결정: 3.5-flash 대신 3.5-flash-lite).
const AGENT_MODELS = MODELS;

// Gemini REST 호출. systemPrompt를 주면 그것을, 없으면 기본 프롬프트를 쓴다.
export async function callGemini(
  apiKey: string,
  messages: { role: string; content: string }[],
  systemPrompt?: string,
  temperature = 0.7,
): Promise<string> {
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  for (const model of MODELS) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt || buildSystemPrompt() }] },
          contents,
          generationConfig: { temperature, maxOutputTokens: 4096 },
        }),
      },
    );
    // 404: 모델명 오기/지원 종료 — 오타 하나가 전면 장애가 되지 않도록 다음 모델로 폴백
    if (res.status === 429 || res.status === 503 || res.status === 404) continue;
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
    const data: any = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') || '';
    if (!text) throw new Error('Gemini 빈 응답');
    return text;
  }
  throw new Error('Gemini 쿼터/부하 초과: 잠시 후 다시 시도해주세요');
}

// ── 도구 호출(function calling) 지원 ──────────────────────────────────────

export interface GeminiTool { name: string; description: string; parameters: any; } // parameters는 JSON Schema

// generateContent 1회 호출을 MODELS 순회하며 보낸다 (429 폴백 공용 로직 — callGemini와 동일 패턴)
async function sendOnce(
  apiKey: string,
  contents: any[],
  systemPrompt: string,
  extra?: Record<string, any>,
  models: string[] = MODELS,
): Promise<any> {
  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { temperature: 0.5, maxOutputTokens: 4096 },
          ...extra,
        }),
      },
    );
    // 404: 모델명 오기/지원 종료 — 오타 하나가 전면 장애가 되지 않도록 다음 모델로 폴백
    if (res.status === 429 || res.status === 503 || res.status === 404) continue;
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
    return res.json();
  }
  throw new Error('Gemini 쿼터/부하 초과: 잠시 후 다시 시도해주세요');
}

// function calling 루프. execFn(name, args) => Promise<any>(JSON 직렬화 가능한 결과).
// 최대 maxTurns 루프 후에도 functionCall만 반환하면 마지막 텍스트 or '작업을 완료했어요' 반환.
export async function callGeminiAgent(
  apiKey: string,
  messages: { role: string; content: string }[],
  systemPrompt: string,
  tools: GeminiTool[],
  execFn: (name: string, args: any) => Promise<any>,
  maxTurns = 6,
): Promise<{ text: string; toolCalls: { name: string; args: any }[] }> {
  const contents: any[] = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const toolsPayload = {
    tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })) }],
  };

  const toolCalls: { name: string; args: any }[] = [];
  let lastText = '';
  let emptyRetried = false;

  for (let turn = 0; turn < maxTurns; turn++) {
    const data = await sendOnce(apiKey, contents, systemPrompt, toolsPayload, AGENT_MODELS);
    const parts: any[] = data?.candidates?.[0]?.content?.parts || [];
    const fnCallParts = parts.filter((p) => p.functionCall);
    const text = parts.filter((p) => p.text).map((p) => p.text).join('');
    if (text) lastText = text;

    if (!fnCallParts.length) {
      if (!text) {
        // 도구가 이미 실행된 뒤라면(toolCalls.length > 0) DB 변경이 이미 일어났으므로
        // 빈 응답을 에러로 던지지 않고 폴백 텍스트로 마무리한다.
        if (toolCalls.length > 0) {
          return { text: lastText || '요청하신 작업을 처리했어요. 일정에서 확인해주세요.', toolCalls };
        }
        // 도구 호출이 아직 없다면 flash-lite 계열이 종종 빈 candidates를 반환하는 것으로 보고
        // 한 턴만 재시도한다. 재시도 후에도 비면 기존대로 throw.
        if (!emptyRetried) {
          emptyRetried = true;
          continue;
        }
        throw new Error('Gemini 빈 응답');
      }
      return { text, toolCalls };
    }

    // model 턴(functionCall 포함)을 그대로 히스토리에 기록
    contents.push({ role: 'model', parts });

    // 각 functionCall 실행 → functionResponse로 응답
    const responseParts: any[] = [];
    for (const p of fnCallParts) {
      const name = p.functionCall.name;
      const args = p.functionCall.args || {};
      toolCalls.push({ name, args });
      let result: any;
      try {
        result = await execFn(name, args);
      } catch (e: any) {
        result = { ok: false, error: e?.message || String(e) };
      }
      responseParts.push({ functionResponse: { name, response: { result } } });
    }
    contents.push({ role: 'user', parts: responseParts });
  }

  return { text: lastText || '작업을 완료했어요', toolCalls };
}

// 그라운딩(웹 검색) 1회 호출. functionDeclarations 도구와 혼용 불가하므로 별도 함수로 분리.
export async function callGeminiSearch(apiKey: string, query: string): Promise<string> {
  const data = await sendOnce(
    apiKey,
    [{ role: 'user', parts: [{ text: query }] }],
    '간결한 한국어로 검색 결과를 요약하고 핵심 출처 도메인을 괄호로 표기하세요.',
    { tools: [{ google_search: {} }] },
  );
  const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') || '';
  if (!text) throw new Error('Gemini 빈 응답');
  return text;
}
