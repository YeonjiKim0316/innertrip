// 전송 직전 정리 (브라우저 ESM + node:test 공용). 서버 normalize가 최종 방어선.

export function nominatimUrl(query, destination) {
  const q = [query, destination].filter(Boolean).join(" ");
  return "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=ko&q=" + encodeURIComponent(q);
}

export function parseNominatim(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const r of arr) {
    const lat = Number(r.lat), lng = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const display = String(r.display_name || "").split(",").slice(0, 3).map((s) => s.trim()).filter(Boolean).join(", ");
    out.push({ display, lat, lng });
  }
  return out;
}

function pick(form, keys) {
  const o = {};
  for (const k of keys) {
    const v = form[k];
    if (v === undefined || v === null || String(v).trim() === "") continue;
    o[k] = String(v).trim();
  }
  return o;
}

export function placeFormToPayload(form) {
  const f = form || {};
  const name = String(f.name == null ? "" : f.name).trim();
  if (!name) return null;
  const p = Object.assign({ name }, pick(f, ["day", "seq", "kind", "time", "lat", "lng", "memo"]));
  if (f.id !== undefined && f.id !== null && String(f.id) !== "") p.id = f.id;
  return p;
}

export function budgetFormToPayload(form) {
  const f = form || {};
  const item = String(f.item == null ? "" : f.item).trim();
  if (!item) return null;
  const b = Object.assign({ item }, pick(f, ["amount", "memo"]));
  if (f.id !== undefined && f.id !== null && String(f.id) !== "") b.id = f.id;
  return b;
}

const TRIP_KEYS = ["title", "destination", "start", "end", "nights", "people", "hotel", "flights", "budget_total", "lat", "lng", "fx_note", "notes"];
export function tripFormToPayload(form) {
  return pick(form || {}, TRIP_KEYS);
}
