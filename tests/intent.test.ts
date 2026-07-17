import assert from 'node:assert/strict';
import { detectIntents } from '../functions/lib/intent.ts';

const u = (...contents: string[]) => contents.map((c) => ({ role: 'user', content: c }));

// 기본 요청 — 아무 조건부 에이전트도 안 부름
let i = detectIntents(u('7/20-22 양양 커플 여행 일정 추천해줘'));
assert.equal(i.budget, false, '일반 요청에 budget 오탐');
assert.equal(i.checklist, false, '일반 요청에 checklist 오탐');

// 예산 요청
assert.equal(detectIntents(u('예산도 짜줘')).budget, true);
assert.equal(detectIntents(u('비용이 얼마나 들까?')).budget, true);
assert.equal(detectIntents(u('2박3일 견적 뽑아줘')).budget, true);

// 준비물 요청
assert.equal(detectIntents(u('준비물도 알려줘')).checklist, true);
assert.equal(detectIntents(u('뭐 챙겨가야 해?')).checklist, true);
assert.equal(detectIntents(u('안전 주의사항 있어?')).checklist, true);

// 이전 턴의 요청이 유지되는가 (누적 감지)
i = detectIntents([
  { role: 'user', content: '예산도 같이 계산해줘' },
  { role: 'assistant', content: '알겠습니다' },
  { role: 'user', content: 'Day 2를 바꿔줘' },
]);
assert.equal(i.budget, true, '이전 턴의 budget 요청이 유지되어야 함');

// assistant 메시지는 트리거하지 않음 (봇이 "예산"을 언급해도)
i = detectIntents([
  { role: 'user', content: '양양 여행' },
  { role: 'assistant', content: '예산은 얼마나 생각하세요? 준비물도 챙기셔야 해요' },
]);
assert.equal(i.budget, false, 'assistant 발화가 budget을 트리거하면 안 됨');
assert.equal(i.checklist, false, 'assistant 발화가 checklist를 트리거하면 안 됨');

// 둘 다
i = detectIntents(u('예산이랑 준비물까지 정리해줘'));
assert.equal(i.budget && i.checklist, true);

console.log('intent.test.ts 통과');
