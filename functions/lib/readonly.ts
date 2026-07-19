// 공개 샘플(sample01/sample02) 판정 + 읽기전용 판정 — [token].ts, data/[action].ts, guide.ts 공용.
// "읽기전용" trip = ① 공개 샘플 또는 ② meta.readonly===true(여행사 일정표 등 소유자가 잠근 경우).

export function sampleTokens(env: any): string[] {
  return String((env && env.SAMPLE_TRIP_TOKENS) || 'sample01,sample02').split(',');
}

export function isSampleToken(env: any, token: string): boolean {
  return sampleTokens(env).includes(token);
}

export function isReadonlyTrip(trip: any, sample: boolean): boolean {
  return sample || trip?.meta?.readonly === true;
}
