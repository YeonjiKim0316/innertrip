import assert from 'node:assert/strict';
import { buildSystemPrompt, callGeminiAgent, extractTripMd, isDomestic } from '../functions/lib/gemini.ts';

// isDomestic
assert.equal(isDomestic('양양'), true);
assert.equal(isDomestic('제주도'), true);
assert.equal(isDomestic('부산 해운대'), true);
assert.equal(isDomestic('교토, 일본'), false);
assert.equal(isDomestic('프라하'), false);

// buildSystemPrompt
const p = buildSystemPrompt();
assert(p.includes('## 일정·장소'), '표 형식 지시 누락');
assert(p.includes('destination'), 'frontmatter 지시 누락');
assert(p.includes('```trip-md'), '코드펜스 지시 누락');

// extractTripMd
const resp = '일정을 만들었어요!\n```trip-md\n---\ntitle: 양양 여행\n---\n## 일정·장소\n| Day |\n```\n더 수정할까요?';
const md = extractTripMd(resp);
assert(md !== null && md.startsWith('---') && md.includes('양양'), 'trip-md 추출 실패');
assert(!md!.includes('```'), '펜스 마커가 남음');
assert.equal(extractTripMd('그냥 텍스트 답변'), null);

// callGeminiAgent: functionCall 실행 후 빈 parts 턴이 와도 throw하지 않고 toolCalls를 유지한 채 폴백 텍스트를 반환해야 한다
{
  const realFetch = globalThis.fetch;
  const responses = [
    // 1턴: functionCall
    { candidates: [{ content: { parts: [{ functionCall: { name: 'update_place', args: { id: 'p1' } } }] } }] },
    // 2턴: 빈 parts (functionCall도 text도 없음) — flash-lite가 functionResponse 다음 턴에서 흔히 반환
    { candidates: [{ content: { parts: [] } }] },
  ];
  let call = 0;
  globalThis.fetch = (async () => {
    const body = responses[call++];
    return { ok: true, status: 200, json: async () => body } as any;
  }) as any;

  const result = await callGeminiAgent(
    'fake-key',
    [{ role: 'user', content: '장소 이름 바꿔줘' }],
    '시스템 프롬프트',
    [{ name: 'update_place', description: 'd', parameters: { type: 'object', properties: {} } }],
    async () => ({ ok: true }),
  );
  assert.equal(result.toolCalls.length, 1, '실행된 도구 호출이 유지되어야 함');
  assert.equal(result.toolCalls[0].name, 'update_place');
  assert.ok(result.text.length > 0, '폴백 텍스트가 있어야 함');
  globalThis.fetch = realFetch;
}

// callGeminiAgent: toolCalls 0개 + 빈 parts 2연속이면 throw해야 한다 (1회 재시도 후에도 비면 에러)
{
  const realFetch = globalThis.fetch;
  let call = 0;
  globalThis.fetch = (async () => {
    call++;
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [] } }] }) } as any;
  }) as any;

  await assert.rejects(
    () => callGeminiAgent(
      'fake-key',
      [{ role: 'user', content: '안녕' }],
      '시스템 프롬프트',
      [],
      async () => ({ ok: true }),
    ),
    /Gemini 빈 응답/,
    'toolCalls 없이 빈 parts가 반복되면 throw해야 함',
  );
  assert.equal(call, 2, '1회 재시도(총 2회 호출) 후 throw해야 함');
  globalThis.fetch = realFetch;
}

console.log('gemini.test.ts 통과');
