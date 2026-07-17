const MODELS = ['gemini-3.5-flash', 'gemini-2.0-flash', 'gemini-3.1-flash-lite']; // 무료 티어 쿼터 분리 — 429 시 다음 모델로 폴백

// 국내 판정: 해외 지명 키워드가 없고 한국 지명이거나 순한글 짧은 지명이면 국내로 본다.
// ponytail: 키워드 휴리스틱. 오판 시 사용자 편집(SP4)에서 수정 가능.
const KR_HINTS = ['서울','부산','제주','강원','양양','속초','강릉','경주','전주','여수','대구','인천','광주','대전','울산','가평','포항','통영','거제','남해','춘천','평창','단양','안동','목포','군산'];
const ABROAD_HINTS = ['일본','중국','미국','유럽','프랑스','이탈리아','스페인','영국','독일','태국','베트남','필리핀','대만','홍콩','싱가포르','발리','괌','사이판','하와이','도쿄','오사카','교토','후쿠오카','방콕','다낭','세부','타이베이','파리','런던','로마','프라하','부다페스트','빈','취리히','뉴욕','la'];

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
    if (res.status === 429) continue;
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
    const data: any = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') || '';
    if (!text) throw new Error('Gemini 빈 응답');
    return text;
  }
  throw new Error('Gemini 쿼터 소진: 잠시 후 다시 시도해주세요');
}
