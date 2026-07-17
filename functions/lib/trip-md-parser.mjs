// 런타임 trip md 파서 (S1 validate-trip-md.mjs와 같은 파싱 규칙. 배포 폴더 자족.)
const REQUIRED_FRONTMATTER = ["title", "destination", "start", "end"];
const PLACES_HEADER = ["Day", "순서", "장소", "종류", "시간", "메모"]; // 위도/경도는 선택(자동 지오코딩)

export function parseFrontmatter(text) {
  const m = text.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const obj = {};
  for (const raw of m[1].split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line) continue;
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const key = line.slice(0, i).trim(), val = line.slice(i + 1).trim();
    if (key) obj[key] = val;
  }
  return obj;
}

export function getSection(text, title) {
  const lines = text.split(/\r?\n/);
  const sections = {};
  let cur = null, body = [];
  for (const line of lines) {
    const h = line.match(/^##\s+(.+?)\s*$/);
    if (h) { if (cur !== null) sections[cur] = body.join("\n"); cur = h[1]; body = []; }
    else if (cur !== null) body.push(line);
  }
  if (cur !== null) sections[cur] = body.join("\n");
  return Object.prototype.hasOwnProperty.call(sections, title) ? sections[title] : null;
}

export function parseTable(body) {
  if (!body) return null;
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("|"));
  if (lines.length < 2) return null;
  const cells = (r) => r.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  const isSep = (r) => /^[\s|:-]+$/.test(r) && r.includes("-");
  return { header: cells(lines[0]), rows: lines.slice(1).filter((r) => !isSep(r)).map(cells) };
}

export function validateTripMd(text) {
  const errors = [], warnings = [];
  const fm = parseFrontmatter(text);
  if (!fm) errors.push("프론트매터(--- ---)가 없습니다");
  else {
    for (const k of REQUIRED_FRONTMATTER) if (!fm[k]) errors.push("필수 프론트매터 누락: " + k);
    for (const k of ["start", "end"]) if (fm[k] && !/^\d{4}-\d{2}-\d{2}$/.test(fm[k])) warnings.push(k + " 날짜 형식(YYYY-MM-DD) 아님");
  }
  const sec = getSection(text, "일정·장소");
  if (sec === null) errors.push("## 일정·장소 섹션이 없습니다");
  else {
    const t = parseTable(sec);
    if (!t) errors.push("## 일정·장소에 표가 없습니다");
    else {
      for (const col of PLACES_HEADER) if (!t.header.includes(col)) errors.push("일정·장소 표 열 누락: " + col);
      if (t.rows.length === 0) errors.push("일정·장소 표에 데이터 행이 없습니다");
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

function tableOf(text, title) { return parseTable(getSection(text, title)) || { header: [], rows: [] }; }
function listOf(text, title) {
  const body = getSection(text, title);
  if (!body) return [];
  return body.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("- "))
    .map((l) => l.replace(/^-\s*(\[.\]\s*)?/, "").trim()).filter(Boolean);
}

export function parseTripMd(text) {
  const fm = parseFrontmatter(text) || {};
  const TRIP_KEYS = ["title", "destination", "lat", "lng", "start", "end", "nights", "people", "hotel", "flights", "budget_total", "fx_note"];
  const trip = {};
  for (const k of TRIP_KEYS) if (fm[k] !== undefined) trip[k] = fm[k];
  const notes = listOf(text, "안전·메모");
  if (notes.length) trip.notes = notes.join("\n");

  const pt = tableOf(text, "일정·장소");
  const at = (name) => pt.header.indexOf(name);
  const di = at("Day"), si = at("순서"), ni = at("장소"), ki = at("종류"), ti = at("시간"), lai = at("위도"), lni = at("경도"), mi = at("메모");
  const cell = (r, i) => (i >= 0 && r[i] !== undefined ? r[i] : "");
  const places = pt.rows.map((r) => ({
    day: cell(r, di), seq: cell(r, si), name: cell(r, ni), kind: cell(r, ki),
    time: cell(r, ti), lat: cell(r, lai), lng: cell(r, lni), memo: cell(r, mi)
  })).filter((p) => String(p.name).trim() !== "");

  const bt = tableOf(text, "예산");
  const bI = bt.header.indexOf("항목"), aI = bt.header.indexOf("금액"), bmI = bt.header.indexOf("메모");
  const budget = bt.rows.map((r) => ({ item: cell(r, bI), amount: cell(r, aI), memo: cell(r, bmI) })).filter((b) => String(b.item).trim() !== "");

  const checklist = listOf(text, "준비물");
  return { trip, places, budget, checklist };
}
