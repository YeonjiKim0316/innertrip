import assert from 'node:assert/strict';
import { normalizeContact } from '../functions/api/beta-apply.ts';

// 대문자 섞인 입력도 소문자로 정규화되어야 저장·발송에 일관되게 쓰인다 (피드백 4)
assert.equal(normalizeContact('Foo.Bar@Example.COM'), 'foo.bar@example.com');

// 앞뒤 공백 제거 + 소문자화가 함께 적용돼야 함
assert.equal(normalizeContact('  MixedCase@Domain.Com  '), 'mixedcase@domain.com');

// 이미 소문자인 입력은 그대로
assert.equal(normalizeContact('already@lower.com'), 'already@lower.com');

console.log('beta-normalize.test.ts 통과');
