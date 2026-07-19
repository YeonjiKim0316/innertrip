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

// 카카오톡 등 인앱 브라우저(WebView) 감지 — beforeinstallprompt가 안 뜨고 홈 화면 추가 메뉴가
// 없어 A2HS 안내를 바꿔야 하는 대상. ua 인자는 테스트용(node엔 navigator가 없음), 브라우저에선 생략.
export function isInAppBrowser(ua) {
  const s = String(ua ?? (typeof navigator !== "undefined" ? navigator.userAgent : "") ?? "");
  return /kakaotalk|instagram|line|fban|fbav|naver/i.test(s);
}

// 공유 버튼 공용 로직: navigator.share → Clipboard API → execCommand('copy') → 수동 노출 순으로
// 폴백한다. 인앱 WebView는 navigator.share가 없고 clipboard.writeText도 보안컨텍스트/권한 문제로
// throw하거나 조용히 실패할 수 있어(공유가 핵심 루프이므로) 3중 폴백이 필요하다.
// onCopied('copied')  — 복사 성공, 토스트 등으로 알리면 됨
// onCopied('manual', text) — 자동 복사 전부 실패, 호출부가 text를 선택 가능한 UI로 노출해야 함
export async function shareOrCopy(text, onCopied) {
  if (typeof navigator !== "undefined" && navigator.share) {
    try { await navigator.share({ text }); return; } catch (e) { /* 취소/실패 시 복사로 폴백 */ }
  }
  // 1) Clipboard API 시도
  try {
    await navigator.clipboard.writeText(text);
    onCopied && onCopied("copied");
    return;
  } catch { /* 다음 폴백으로 */ }
  // 2) execCommand 폴백 (구형/제한된 인앱 WebView)
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    if (ok) { onCopied && onCopied("copied"); return; }
  } catch { /* 다음 폴백으로 */ }
  // 3) 최후: 호출부가 텍스트를 선택/길게 눌러 복사 가능한 형태로 화면에 노출
  onCopied && onCopied("manual", text);
}
