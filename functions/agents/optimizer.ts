// optimizer — 동선 최적화 (조건부). verifier가 좌표를 채운 뒤에만 의미 있음.
// 기계적 재배열은 식사 시간·체크인 로직을 깨므로, 거리 정보를 주고 LLM이 재배열한다.
import { callGemini, extractTripMd } from '../lib/gemini';
import { parsePlacesTable } from './verifier';
import { findRouteIssues, tourKm, RoutePt, DayRouteIssue } from '../lib/route';

export interface OptimizeResult {
  md: string;
  optimized: boolean;
  issues: { day: string; currentKm: number; bestKm: number }[];
}

const idx = (header: string[], name: string) => header.indexOf(name);

function toPts(rows: string[][], di: number, si: number, ni: number, lai: number, lni: number): RoutePt[] {
  return rows.map((cells) => {
    const latStr = cells[lai], lngStr = cells[lni];
    return {
      day: cells[di],
      seq: cells[si],
      name: cells[ni],
      lat: latStr ? Number(latStr) : NaN,
      lng: lngStr ? Number(lngStr) : NaN,
    };
  });
}

// 주어진 day 집합에 한정해 day별 tourKm 합
function dayTourKmSum(pts: RoutePt[], days: Set<string>): number {
  const byDay = new Map<string, { lat: number; lng: number; seq: any }[]>();
  for (const p of pts) {
    if (p.day === null || p.day === undefined || p.day === '') continue;
    if (!days.has(String(p.day))) continue;
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const key = String(p.day);
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key)!.push({ lat: p.lat, lng: p.lng, seq: p.seq });
  }
  let total = 0;
  for (const [, list] of byDay) {
    const sorted = list.slice().sort((a, b) => Number(a.seq ?? 1e9) - Number(b.seq ?? 1e9));
    total += tourKm(sorted);
  }
  return total;
}

function buildPrompt(issues: DayRouteIssue[]): string {
  const summary = issues
    .map((i) => `Day ${i.day}: 현재 ${i.currentKm.toFixed(1)}km → 최적 시 ${i.bestKm.toFixed(1)}km`)
    .join('\n');
  return `당신은 여행 동선 최적화 전문가입니다. 아래 trip-md의 일부 Day는 이동 동선이 비효율적입니다.

문제 Day:
${summary}

규칙:
- 문제로 지정된 Day 안에서만 장소 순서(순서 열)와 시간을 조정하세요
- 식사(kind=food)는 상식적 식사 시간대(아침/점심/저녁)에 오도록 유지
- 숙소 체크인/체크아웃, 교통(transport)의 논리적 위치는 지키세요
- 장소를 추가·삭제·이름변경하지 마세요. 위도·경도 값은 그대로 복사하세요
- 전체 trip-md를 \`\`\`trip-md 펜스로 감싸 그대로 다시 출력하세요 (다른 텍스트 금지)`;
}

export async function runOptimizer(apiKey: string, md: string): Promise<OptimizeResult> {
  const t = parsePlacesTable(md);
  if (!t) return { md, optimized: false, issues: [] };

  const di = idx(t.header, 'Day'), si = idx(t.header, '순서'), ni = idx(t.header, '장소');
  const lai = idx(t.header, '위도'), lni = idx(t.header, '경도');
  if (di < 0 || si < 0 || ni < 0 || lai < 0 || lni < 0) return { md, optimized: false, issues: [] };

  const rows = t.rows.map((r) => r.cells);
  const pts = toPts(rows, di, si, ni, lai, lni);

  const issues = findRouteIssues(pts);
  if (!issues.length) return { md, optimized: false, issues: [] };

  let res: string;
  try {
    res = await callGemini(apiKey, [{ role: 'user', content: md }], buildPrompt(issues), 0.3);
  } catch {
    return { md, optimized: false, issues };
  }

  const newMd = extractTripMd(res);
  if (!newMd) return { md, optimized: false, issues };

  const newT = parsePlacesTable(newMd);
  if (!newT) return { md, optimized: false, issues };
  if (newT.rows.length !== t.rows.length) return { md, optimized: false, issues };

  const origNames = new Set(rows.map((c) => c[ni]));
  const newRows = newT.rows.map((r) => r.cells);
  const newNames = new Set(newRows.map((c) => c[ni]));
  if (origNames.size !== newNames.size || ![...origNames].every((n) => newNames.has(n))) {
    return { md, optimized: false, issues };
  }

  const newPts = toPts(newRows, di, si, ni, lai, lni);
  const days = new Set(issues.map((i) => i.day));
  const origTotal = dayTourKmSum(pts, days);
  const newTotal = dayTourKmSum(newPts, days);
  const newIssues = findRouteIssues(newPts);
  const improved = newIssues.length < issues.length || newTotal < origTotal - 1e-6;
  if (!improved) return { md, optimized: false, issues };

  return { md: newMd, optimized: true, issues };
}
