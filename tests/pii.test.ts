import assert from 'node:assert/strict';
import { maskPii } from '../functions/lib/pii.ts';

// 휴대폰 번호
{
  const out = maskPii('연락처는 010-1234-5678이야');
  assert(out.includes('[전화번호]'), '휴대폰 번호가 마스킹되지 않음');
  assert(!out.includes('010'), '휴대폰 번호 일부가 남아있음');
}

// 이메일
{
  const out = maskPii('kim@example.com으로 보내줘');
  assert(out.includes('[이메일]'), '이메일이 마스킹되지 않음');
}

// 주민등록번호
{
  const out = maskPii('901231-1234567');
  assert(out.includes('[주민번호]'), '주민등록번호가 마스킹되지 않음');
}

// 금액·날짜는 마스킹되지 않아야 함 (쉼표 금액이 카드번호 패턴에 오검출되지 않는지 확인)
{
  const src = '예산은 1,200,000원이고 Day 3에 가자';
  const out = maskPii(src);
  assert.equal(out, src, '금액·날짜가 잘못 마스킹됨');
}

// 일반 전화 (지역번호)
{
  const out = maskPii('02-733-1234로 전화');
  assert(out.includes('[전화번호]'), '일반 전화번호가 마스킹되지 않음');
}

console.log('pii.test.ts 통과');
