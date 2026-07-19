// 순수 렌더 변환 (브라우저 ESM + node:test 공용)
function numOr(v, dflt) { const n = Number(v); return Number.isFinite(n) ? n : dflt; }

export function groupByDay(places) {
  const arr = Array.isArray(places) ? places.slice() : [];
  const hasDay = (p) => p.day !== null && p.day !== undefined && p.day !== "";
  const byDay = new Map();
  for (const p of arr.filter(hasDay)) {
    const d = Number(p.day);
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(p);
  }
  const groups = [...byDay.keys()].sort((a, b) => a - b).map((d) => ({
    day: d,
    items: byDay.get(d).slice().sort((x, y) => numOr(x.seq, 1e9) - numOr(y.seq, 1e9))
  }));
  const noDay = arr.filter((p) => !hasDay(p));
  if (noDay.length) groups.push({ day: null, items: noDay });
  return groups;
}

export function formatWon(n) {
  const v = Number(n);
  return Number.isFinite(v) ? v.toLocaleString("en-US") : "";
}

// a11y: 흰/연한 배경 위 텍스트·아이콘 색으로도 쓰이므로(day 헤더, seq 배지) 각 색은 흰색 대비
// WCAG AA 큰 텍스트 기준(3:1) 이상을 만족해야 한다 — 원래 팔레트의 #4FC3F7(2.0:1)·#EF6C00(3.08:1,
// 여유 없음)을 대비가 확보된 값으로 교체(#0288D1 3.86:1, #E65100 3.79:1), 나머지는 이미 통과.
const DAY_COLORS = ["#0288D1", "#1565C0", "#7C3AED", "#2E7D32", "#E65100", "#0097A7", "#C2185B"];
export function dayMeta(day) {
  if (day === null || day === undefined || day === "") return { color: "#64748b", label: "기타" };
  const d = Number(day);
  if (!Number.isFinite(d)) return { color: "#64748b", label: "기타" };
  return { color: DAY_COLORS[((d - 1) % DAY_COLORS.length + DAY_COLORS.length) % DAY_COLORS.length], label: "Day " + d };
}

export function budgetTotal(budget) {
  if (!Array.isArray(budget)) return 0;
  return budget.reduce((s, b) => s + (Number.isFinite(Number(b.amount)) ? Number(b.amount) : 0), 0);
}

export function foodPlaces(places) {
  return (Array.isArray(places) ? places : []).filter((p) => p.kind === "food");
}

export function placeHasCoords(p) {
  if (!p) return false;
  const { lat, lng } = p;
  if (lat === null || lat === undefined || lat === "" || lng === null || lng === undefined || lng === "") return false;
  return Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
}

export function mapsSearchUrl(name, destination) {
  const q = [name, destination].filter(Boolean).join(" ");
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
}

// 장소 외부 지도 링크: 국내=카카오맵(좌표 있으면 정확 핀), 해외=구글맵 검색
export function placeMapUrl(p, domestic, destination) {
  if (domestic) {
    if (placeHasCoords(p)) return "https://map.kakao.com/link/map/" + encodeURIComponent(p.name) + "," + Number(p.lat) + "," + Number(p.lng);
    return "https://map.kakao.com/link/search/" + encodeURIComponent(p.name);
  }
  return mapsSearchUrl(p.name, destination);
}

export function escapeHtml(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
