import assert from 'node:assert/strict';
import { buildSystemPrompt, extractTripMd, isDomestic } from '../functions/lib/gemini.ts';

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

console.log('gemini.test.ts 통과');
