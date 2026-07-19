// verifier — 실존·좌표 검증자.
// planner가 만든 trip-md의 장소를 지오코딩으로 검증한다.
// 1차: 지오코딩만 사용 (LLM 0회) — 대부분 여기서 끝난다
// 2차: 못 찾은 장소만 모아 LLM 1회 재질의
// 하지 말 것: 못 찾은 장소를 조용히 삭제하지 않는다 (사용자에게 표시)
import { callGemini } from '../lib/gemini';
import {
  geocodeOne, geocodeArea, Coord, GeoBudget, isNonGeocodable,
  cachePreload, cacheFlush, cacheKey, cleanPlaceName, regionOutlierFlags,
} from '../lib/geocode';

export interface VerifyReport {
  total: number;
  alreadyHad: number;   // md에 좌표가 이미 있던 곳
  geocoded: number;     // 지오코딩으로 채운 곳
  replaced: number;     // LLM이 교체한 곳
  unresolved: string[]; // 끝내 못 찾은 장소명
  llmCalls: number;
  budgetExhausted: boolean; // fetch 예산을 다 써서 일부 장소를 건너뛴 경우
  llmError?: string;    // 2차 LLM 재질의가 실패한 경우 원인(진단용, 80자 이내)
}

interface PlaceRow {
  cells: string[];
  raw: string;
}

// trip-md의 "## 일정·장소" 표를 행 단위로 다룬다.
// 파서(trip-md-parser)는 읽기 전용이라, 좌표를 되써넣으려면 원문 표를 직접 편집해야 한다.
export function parsePlacesTable(md: string): { header: string[]; rows: PlaceRow[]; tableStart: number; tableEnd: number } | null {
  const lines = md.split(/\r?\n/);
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    if (/^##\s+일정[·・.]?\s*장소/.test(lines[i])) { start = i; break; }
  }
  if (start < 0) return null;

  let headerIdx = -1;
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].trim().startsWith('|')) { headerIdx = i; break; }
    if (/^##\s/.test(lines[i])) return null; // 표 없이 다음 섹션
  }
  if (headerIdx < 0) return null;

  const cells = (l: string) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim());
  const header = cells(lines[headerIdx]);

  const rows: PlaceRow[] = [];
  let end = headerIdx;
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim().startsWith('|')) break;
    end = i;
    if (/^\s*\|[\s|:-]+\|\s*$/.test(l)) continue; // 구분선
    rows.push({ cells: cells(l), raw: l });
  }
  return { header, rows, tableStart: headerIdx, tableEnd: end };
}

export function serializeRow(cells: string[]): string {
  return '| ' + cells.join(' | ') + ' |';
}

// 표를 새 행들로 교체한 md를 반환
export function replaceTable(md: string, tableStart: number, tableEnd: number, header: string[], rows: string[][]): string {
  const lines = md.split(/\r?\n/);
  const sep = '| ' + header.map(() => '---').join(' | ') + ' |';
  const newLines = [serializeRow(header), sep, ...rows.map(serializeRow)];
  return [...lines.slice(0, tableStart), ...newLines, ...lines.slice(tableEnd + 1)].join('\n');
}

const idx = (header: string[], name: string) => header.indexOf(name);

export async function runVerifier(
  md: string,
  destination: string,
  domestic: boolean,
  kakaoKey: string,
  geminiKey: string,
  db?: any,
): Promise<{ md: string; report: VerifyReport }> {
  const report: VerifyReport = { total: 0, alreadyHad: 0, geocoded: 0, replaced: 0, unresolved: [], llmCalls: 0, budgetExhausted: false };
  const t = parsePlacesTable(md);
  if (!t) return { md, report };

  const ni = idx(t.header, '장소'), lai = idx(t.header, '위도'), lni = idx(t.header, '경도'), mi = idx(t.header, '메모'), ki = idx(t.header, '종류');
  if (ni < 0 || lai < 0 || lni < 0) return { md, report };

  const rows = t.rows.map((r) => [...r.cells]);
  report.total = rows.length;

  // Cloudflare Workers 무료 플랜의 invocation당 subrequest 50개 제한에 걸리지 않도록
  // 지오코딩 fetch 전체(1차 루프 + LLM 재질의 재지오코딩)에 예산을 공유한다.
  // deadline: Safari는 fetch를 60초에 끊는다 — planner LLM 몫을 남기기 위한 지오코딩 벽시계 상한.
  const budget: GeoBudget = { left: 30, deadline: Date.now() + 22_000 };

  // 배치 캐시 프리로드: 개별 cacheGet/cacheSet(장소당 DB fetch 2회)는 20곳이면 그것만으로
  // 40 subrequest를 먹어 verifier 2차 LLM 재질의를 실행할 여유가 없어진다.
  // 처리 대상 장소명(정제·중복 제거) + 지역 중심 키를 모아 DB fetch 1회로 미리 읽어둔다.
  const nameKeys = new Set<string>();
  for (const r of rows) {
    const nm = r[ni];
    if (!nm) continue;
    if (r[lai] && r[lni]) continue; // 이미 좌표 있음 — 조회 불필요
    if (isNonGeocodable(nm, ki >= 0 ? r[ki] : undefined)) continue;
    nameKeys.add(cacheKey(cleanPlaceName(nm), destination));
  }
  nameKeys.add(cacheKey('__area__', destination));
  const cache = await cachePreload(db, [...nameKeys]);

  // 목적지 중심을 먼저 잡는다 — 각 장소를 이 반경에서 찾으면 적중률이 크게 오른다
  const center: Coord | null = await geocodeArea(destination, domestic, kakaoKey, budget, db, cache);

  // 이름 메모이제이션: 같은 정제 이름이 여러 행에 반복되는 경우(예: "하조대 원 모텔" ×5)
  // 첫 결과를 재사용해 fetch를 1회로 줄인다.
  const nameCoord = new Map<string, Coord | null>();

  // ── 1차: 지오코딩 (LLM 0회). 순차 — Nominatim은 1rps 제한이 있다.
  const missing: number[] = [];
  for (let i = 0; i < rows.length; i++) {
    const name = rows[i][ni];
    if (!name) continue;
    if (rows[i][lai] && rows[i][lni]) { report.alreadyHad++; continue; }
    if (isNonGeocodable(name, ki >= 0 ? rows[i][ki] : undefined)) continue;

    const memoKey = cleanPlaceName(name);
    let g: Coord | null;
    if (nameCoord.has(memoKey)) {
      g = nameCoord.get(memoKey)!;
    } else {
      if (budget.left <= 0 || (budget.deadline && Date.now() > budget.deadline)) { report.budgetExhausted = true; break; }
      g = await geocodeOne(name, destination, domestic, kakaoKey, center, budget, db, cache);
      nameCoord.set(memoKey, g);
    }
    if (g) {
      rows[i][lai] = String(g.lat);
      rows[i][lni] = String(g.lng);
      report.geocoded++;
    } else {
      missing.push(i);
    }
  }

  // ── 2차: 못 찾은 장소만 LLM에 재질의 (동일 이름은 유니크하게 묶어 1회만 질의)
  if (missing.length) {
    const uniqueNames = [...new Set(missing.map((i) => rows[i][ni]))];
    try {
      const prompt = `당신은 여행지 장소 검증자입니다. 지도에서 찾지 못한 장소를 처리합니다.

각 장소에 대해 둘 중 하나를 하세요:
1. 이름이 실존 장소인데 표기 때문에 검색이 안 되는 경우 → searchName에 지도(OpenStreetMap/카카오맵)에서 검색되는 정식 명칭을 쓰세요 (해외면 현지어/영어, 국내면 정식 상호). old와 new는 같게 두세요.
2. 실존이 불확실한 경우 → new에 "${destination}" 지역의 실존 대체 장소를 쓰고 searchName에도 그 정식 명칭을 쓰세요.

확실한 답이 없으면 항목을 생략하세요 (지어내지 마세요).
출력은 JSON 배열만: [{"old":"원래이름","new":"표시할이름","searchName":"검색용명칭"}]`;
      const res = await callGemini(
        geminiKey,
        [{ role: 'user', content: `못 찾은 장소: ${JSON.stringify(uniqueNames)}` }],
        prompt,
        0.3,
      );
      report.llmCalls++;
      const m = res.match(/\[[\s\S]*\]/);
      const pairs: { old: string; new: string; searchName?: string }[] = m ? JSON.parse(m[0]) : [];

      // 유니크 이름별로 한 번만 재지오코딩하고, 결과를 같은 이름의 모든 행에 적용한다.
      const resolved = new Map<string, { g: Coord; renamed: boolean; newName?: string }>();
      for (const orig of uniqueNames) {
        const hit = pairs.find((p) => p.old === orig);
        if (!hit) continue;
        const query = hit.searchName || hit.new || orig;
        const g = await geocodeOne(query, destination, domestic, kakaoKey, center, budget, db, cache);
        if (g) {
          resolved.set(orig, { g, renamed: !!(hit.new && hit.new !== orig), newName: hit.new });
        }
      }

      for (const i of missing) {
        const orig = rows[i][ni];
        const r = resolved.get(orig);
        if (!r) continue;
        rows[i][ni] = r.renamed ? r.newName! : orig;
        rows[i][lai] = String(r.g.lat);
        rows[i][lni] = String(r.g.lng);
        if (r.renamed) {
          if (mi >= 0) rows[i][mi] = (rows[i][mi] ? rows[i][mi] + ' · ' : '') + `${orig} 대신 추천`;
          report.replaced++;
        } else {
          report.geocoded++;
        }
      }
    } catch (e: any) {
      // LLM 실패는 치명적이지 않다 — 좌표 없는 채로 진행. 원인은 진단용으로 남긴다.
      report.llmError = String(e?.message ?? e).slice(0, 80);
    }

    // 여전히 좌표 없는 곳: 삭제하지 않고 표시만
    for (const i of missing) {
      if (rows[i][lai]) continue;
      report.unresolved.push(rows[i][ni]);
      if (mi >= 0 && !/위치 미확인/.test(rows[i][mi] || '')) {
        rows[i][mi] = (rows[i][mi] ? rows[i][mi] + ' · ' : '') + '위치 미확인';
      }
    }
  }

  // ── 지역 이상치 제거(후처리): 잡힌 좌표들의 밀집 중심에서 크게 벗어난 곳(타 지역·북한 동명 오매칭)을
  // 좌표만 지우고 '위치 미확인'으로 돌린다. geocodeArea center가 없거나 틀려도 다수 좌표가 기준을 만든다.
  const flags = regionOutlierFlags(rows.map((r) => ({ name: r[ni], lat: r[lai], lng: r[lni] })));
  for (let i = 0; i < rows.length; i++) {
    if (!flags[i]) continue;
    rows[i][lai] = ''; rows[i][lni] = '';
    if (!report.unresolved.includes(rows[i][ni])) report.unresolved.push(rows[i][ni]);
    if (mi >= 0 && !/위치 미확인/.test(rows[i][mi] || '')) {
      rows[i][mi] = (rows[i][mi] ? rows[i][mi] + ' · ' : '') + '위치 미확인';
    }
  }

  // 배치 캐시 flush: 이번 invocation에서 새로 찾은 결과를 한 번에 upsert한다.
  await cacheFlush(db, cache);

  return { md: replaceTable(md, t.tableStart, t.tableEnd, t.header, rows), report };
}
