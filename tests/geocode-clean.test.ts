import assert from 'node:assert/strict';
import { cleanPlaceName, cacheKey } from '../functions/lib/geocode.ts';

// 괄호 부연설명 제거
assert.equal(cleanPlaceName('낙산사 (일출 명소)'), '낙산사');

// 슬래시 나열 → 첫 항목만 (뒤에 붙은 서술형까지 함께 제거됨)
assert.equal(cleanPlaceName('죽도/인구해변 인근 숙소'), '죽도');

// 서술형 "인근 숙소" 제거 (슬래시 없는 단독 케이스)
assert.equal(cleanPlaceName('죽도해변 인근 숙소'), '죽도해변');

// "또는" 나열 → 첫 항목만
assert.equal(cleanPlaceName('양양 전통시장 또는 집으로 출발'), '양양 전통시장');

// 변화 없어야 하는 정상 케이스
assert.equal(cleanPlaceName('서피비치'), '서피비치');

// 빈 문자열
assert.equal(cleanPlaceName(''), '');

// cacheKey 정규화: 앞뒤 공백 차이는 같은 키가 되어야 함
assert.equal(cacheKey('  낙산사 ', '양양'), cacheKey('낙산사', '양양'));

console.log('geocode-clean.test.ts 통과');
