// regionOutlierFlags: 밀집 중심에서 벗어난 타지역/북한 좌표를 이상치로 표시하는지 검증.
import { regionOutlierFlags } from '../functions/lib/geocode';
import assert from 'node:assert';

// 울진 4곳 + 서울 1 + 북한(평양) 1 → 서울·평양만 이상치, 울진은 정상
{
  const places = [
    { name: '후포해수욕장', lat: 36.6759, lng: 129.4441 },
    { name: '망양정', lat: 36.9672, lng: 129.4123 },
    { name: '성류굴', lat: 36.9559, lng: 129.3794 },
    { name: '죽변해안스카이레일', lat: 37.0642, lng: 129.4259 },
    { name: '죽변항', lat: 37.5476, lng: 127.0487 },  // 서울 오매칭
    { name: '어딘가', lat: 39.0392, lng: 125.7625 },   // 평양(북한)
  ];
  const flags = regionOutlierFlags(places);
  assert.deepStrictEqual(flags, [false, false, false, false, true, true], '서울·평양만 이상치');
  console.log('outlier: 서울·북한 좌표 제거 통과');
}

// 출발지(양재역)는 멀어도 이상치가 아니다(교통 예외) — 울진 3곳 + 양재역
{
  const places = [
    { name: '후포해수욕장', lat: 36.6759, lng: 129.4441 },
    { name: '망양정', lat: 36.9672, lng: 129.4123 },
    { name: '성류굴', lat: 36.9559, lng: 129.3794 },
    { name: '양재역', lat: 37.4838, lng: 127.0346 },   // 서울이지만 출발지 → 예외
  ];
  const flags = regionOutlierFlags(places);
  assert.strictEqual(flags[3], false, '양재역(출발지)은 이상치 아님');
  console.log('outlier: 출발지 교통 예외 통과');
}

// 표본 3곳 미만이면 기준을 못 세우니 아무것도 걸러내지 않는다
{
  const places = [
    { name: 'A', lat: 36.9, lng: 129.4 },
    { name: 'B', lat: 37.5, lng: 127.0 },
  ];
  const flags = regionOutlierFlags(places);
  assert.deepStrictEqual(flags, [false, false], '표본 부족이면 무판정');
  console.log('outlier: 표본 부족 무판정 통과');
}

console.log('geocode-outlier.test.ts 통과');
