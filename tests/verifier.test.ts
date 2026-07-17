import assert from 'node:assert/strict';
import { parsePlacesTable, replaceTable, serializeRow, runVerifier } from '../functions/agents/verifier.ts';

const MD = `---
title: 양양 여행
destination: 양양
---

## 일정·장소
| Day | 순서 | 장소 | 종류 | 시간 | 위도 | 경도 | 메모 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 낙산사 | sight | 10:00 |  |  |  |
| 1 | 2 | 하조대 | sight | 14:00 | 38.0 | 128.7 | 이미 있음 |

## 예산
| 항목 | 금액 | 메모 |
| --- | --- | --- |
| 숙소 | 100000 |  |
`;

// ── parsePlacesTable
const t = parsePlacesTable(MD);
assert(t, '표 파싱 실패');
assert.deepEqual(t!.header, ['Day', '순서', '장소', '종류', '시간', '위도', '경도', '메모']);
assert.equal(t!.rows.length, 2, '데이터 행 2개여야 함 (구분선 제외)');
assert.equal(t!.rows[0].cells[2], '낙산사');
assert.equal(t!.rows[1].cells[5], '38.0');

// 일정·장소 표만 잡고 예산 표는 건드리지 않는가
assert.equal(t!.rows.every((r) => r.cells[2] !== '숙소'), true, '예산 표를 잘못 포함');

// 표 없는 md
assert.equal(parsePlacesTable('## 일정·장소\n표가 없어요'), null);
assert.equal(parsePlacesTable('아무것도 없음'), null);

// ── serializeRow / replaceTable
assert.equal(serializeRow(['a', 'b']), '| a | b |');

const rebuilt = replaceTable(MD, t!.tableStart, t!.tableEnd, t!.header, [
  ['1', '1', '낙산사', 'sight', '10:00', '38.12', '128.62', ''],
  ['1', '2', '하조대', 'sight', '14:00', '38.0', '128.7', '이미 있음'],
]);
assert(rebuilt.includes('38.12'), '좌표가 되써지지 않음');
assert(rebuilt.includes('## 예산'), '예산 섹션이 사라짐');
assert(rebuilt.includes('title: 양양 여행'), '프론트매터가 사라짐');
// 재파싱 가능해야 함
const t2 = parsePlacesTable(rebuilt);
assert(t2 && t2.rows.length === 2, '재파싱 실패');
assert.equal(t2!.rows[0].cells[5], '38.12');

// ── runVerifier: 실제 지오코딩 (네트워크). 카카오 키 없으면 Nominatim 폴백.
const kakao = process.env.KAKAO_REST_KEY || '';
const { md: verified, report } = await runVerifier(MD, '양양', true, kakao, 'dummy-key-no-llm');
assert.equal(report.total, 2);
assert.equal(report.alreadyHad, 1, '이미 좌표 있던 하조대는 재조회 안 해야 함');
assert.equal(report.geocoded, 1, '낙산사 좌표를 채워야 함');
assert.equal(report.llmCalls, 0, '모두 지오코딩 성공하면 LLM 0회여야 함');
assert(verified.includes('38.1'), '낙산사 좌표(38.1x)가 md에 반영되어야 함');

console.log('verifier.test.ts 통과', JSON.stringify(report));
