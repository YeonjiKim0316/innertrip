// route — 순수 동선 계산 유틸. 외부 API 호출 없음 (LLM 0회).
// optimizer가 이 함수들로 "동선이 비효율적인 Day"만 골라내고, 재배열 자체는 LLM에 맡긴다.

export interface RoutePt { day: any; seq: any; name: string; lat: number; lng: number; }

// 표준 하버사인 (km)
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const la1 = a.lat * Math.PI / 180;
  const la2 = b.lat * Math.PI / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

// 순서대로 인접 거리 합
export function tourKm(pts: { lat: number; lng: number }[]): number {
  if (pts.length < 2) return 0;
  let sum = 0;
  for (let i = 1; i < pts.length; i++) sum += haversineKm(pts[i - 1], pts[i]);
  return sum;
}

// index 0 고정 시작, 그리디 최근접 순회의 총 거리
export function nearestNeighborKm(pts: { lat: number; lng: number }[]): number {
  if (pts.length < 2) return 0;
  const visited = new Array(pts.length).fill(false);
  visited[0] = true;
  let cur = 0;
  let sum = 0;
  for (let step = 1; step < pts.length; step++) {
    let best = -1;
    let bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      if (visited[i]) continue;
      const d = haversineKm(pts[cur], pts[i]);
      if (d < bestD) { bestD = d; best = i; }
    }
    sum += bestD;
    visited[best] = true;
    cur = best;
  }
  return sum;
}

export interface DayRouteIssue { day: string; currentKm: number; bestKm: number; }

// day별(좌표 있는 것만, seq 오름차순)로 tourKm vs nearestNeighborKm 비교.
// currentKm - bestKm > 2 (km) 이고 bestKm < currentKm * 0.75 인 day만 반환.
// 좌표 있는 장소가 3개 미만인 day는 스킵.
export function findRouteIssues(places: RoutePt[]): DayRouteIssue[] {
  const byDay = new Map<string, RoutePt[]>();
  for (const p of places) {
    if (p.day === null || p.day === undefined || p.day === '') continue;
    if (!Number.isFinite(Number(p.lat)) || !Number.isFinite(Number(p.lng))) continue;
    const key = String(p.day);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push(p);
  }

  const issues: DayRouteIssue[] = [];
  for (const [day, pts] of byDay) {
    if (pts.length < 3) continue;
    const sorted = pts.slice().sort((a, b) => Number(a.seq ?? 1e9) - Number(b.seq ?? 1e9));
    const coords = sorted.map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }));
    const currentKm = tourKm(coords);
    const bestKm = nearestNeighborKm(coords);
    if (currentKm - bestKm > 2 && bestKm < currentKm * 0.75) {
      issues.push({ day, currentKm, bestKm });
    }
  }
  return issues;
}
