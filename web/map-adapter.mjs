// 지도 어댑터 — 국내: 카카오맵 JS / 해외: 구글맵. 통일 인터페이스.
//   const map = await createTripMap(el, { domestic, kakaoJsKey, googleKey, dayColor, onPinClick });
//   map.setData(places); map.fit('all' | day); map.panTo(lat, lng);
// null 반환 = 사용 가능한 키 없음 (호출부가 안내문 표시)
// onPinClick?: (place) => void — 핀 클릭 시(말풍선/인포윈도우 연 뒤) 호출

const HOTEL_COLOR = '#DC2626';
const ok = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const hasCoords = (p) => ok(p.lat) && ok(p.lng);
// 지도 핀 대상: 좌표가 있고 교통(출발·이동)이 아닌 장소. 출발지(예: 서울 양재역)를 울진 여행 지도에
// 찍으면 지도가 서울~울진을 다 담으려 확 줌아웃돼 방문지가 안 보인다 — 교통류는 일정 목록에만 두고 지도에선 뺀다.
const mapPin = (p) => hasCoords(p) && p.kind !== 'transport';

function pinColor(p, dayColor) {
  return p.kind === 'hotel' ? HOTEL_COLOR : dayColor(p.day);
}

// 줌 13 뷰포트(대략 위도 ±0.03°, 경도 ±0.08°)에 가장 많은 장소가 들어오는 중심점.
// 각 장소를 후보 중심으로 놓고 이웃 수를 세는 O(n²) — n은 수십 규모라 충분.
export function densestCenter(pts) {
  if (!pts.length) return null;
  const LAT_HALF = 0.03, LNG_HALF = 0.08;
  let best = null, bestCount = -1;
  for (const a of pts) {
    let c = 0;
    for (const b of pts) {
      if (Math.abs(Number(a.lat) - Number(b.lat)) <= LAT_HALF && Math.abs(Number(a.lng) - Number(b.lng)) <= LNG_HALF) c++;
    }
    if (c > bestCount) { bestCount = c; best = { lat: Number(a.lat), lng: Number(a.lng) }; }
  }
  return best;
}

function groupByDaySorted(places, day) {
  const byDay = {};
  for (const p of places) {
    const k = p.day == null ? 'none' : String(p.day);
    if (day !== 'all' && k !== String(day)) continue;
    (byDay[k] = byDay[k] || []).push(p);
  }
  for (const k of Object.keys(byDay)) {
    byDay[k].sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
  }
  return byDay;
}

// ── 카카오맵 ──────────────────────────────────────────────
let kakaoLoading = null;
function loadKakao(jsKey) {
  if (window.kakao?.maps?.Map) return Promise.resolve();
  if (kakaoLoading) return kakaoLoading;
  kakaoLoading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${jsKey}&autoload=false`;
    s.onload = () => window.kakao.maps.load(res);
    s.onerror = rej;
    document.head.appendChild(s);
  });
  return kakaoLoading;
}

async function createKakaoMap(el, opts) {
  try { await loadKakao(opts.kakaoJsKey); } catch { return null; }
  const km = window.kakao.maps;
  const map = new km.Map(el, { center: new km.LatLng(37.5, 127), level: 7 });
  let overlays = [];   // { ov, day }
  let lines = [];
  let bubble = null;
  let data = [];
  let lastDay = 'all';

  // 라벨 핀(후보 지도용): 작은 점 + 이름·카테고리 라벨을 상시 표시. 클릭 시 팝업 없이 onPinClick만 호출.
  function labelPinDiv(p) {
    const div = document.createElement('div');
    div.style.cssText = 'display:flex;flex-direction:column;align-items:center;cursor:pointer;';
    const dot = document.createElement('div');
    dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${pinColor(p, opts.dayColor)};` +
      'border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.3);';
    const label = document.createElement('div');
    label.style.cssText = 'margin-top:2px;background:#fff;border:1px solid #EEEEEE;border-radius:6px;padding:1px 6px;' +
      'font-size:11px;font-weight:600;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.15);color:#333;';
    label.textContent = opts.labelText ? opts.labelText(p) : p.name;
    div.appendChild(dot); div.appendChild(label);
    div.onclick = () => opts.onPinClick?.(p);
    return div;
  }

  function pinDiv(p) {
    if (opts.pinLabel) return labelPinDiv(p);
    const div = document.createElement('div');
    div.style.cssText =
      `width:28px;height:28px;border-radius:50%;background:${pinColor(p, opts.dayColor)};` +
      'color:#fff;font-weight:bold;font-size:13px;display:flex;align-items:center;justify-content:center;' +
      'border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.3);cursor:pointer;';
    div.textContent = p.seq != null && p.seq !== '' ? String(p.seq) : '·';
    div.onclick = () => {
      if (bubble) { bubble.setMap(null); bubble = null; return; }
      const b = document.createElement('div');
      b.style.cssText = 'background:#fff;padding:6px 10px;border:1px solid #d6d3d1;box-shadow:0 2px 6px rgba(0,0,0,.2);font-size:13px;max-width:220px;';
      b.innerHTML = '<b></b><br><span style="color:#78716c"></span>';
      b.querySelector('b').textContent = p.name;
      b.querySelector('span').textContent = p.memo || '';
      bubble = new km.CustomOverlay({ position: new km.LatLng(Number(p.lat), Number(p.lng)), content: b, yAnchor: 1.4 });
      bubble.setMap(map);
      opts.onPinClick?.(p);
    };
    return div;
  }

  function clear() {
    overlays.forEach((o) => o.ov.setMap(null));
    lines.forEach((l) => l.setMap(null));
    if (bubble) bubble.setMap(null);
    overlays = []; lines = []; bubble = null;
  }

  function fit(day) {
    lastDay = day;
    lines.forEach((l) => l.setMap(null)); lines = [];
    const b = new km.LatLngBounds();
    let count = 0, last = null;
    overlays.forEach((o) => {
      const vis = day === 'all' || o.day === String(day);
      o.ov.setMap(vis ? map : null);
      if (vis) { b.extend(o.ov.getPosition()); count++; last = o.ov.getPosition(); }
    });
    if (!opts.noRoute) {
      const byDay = groupByDaySorted(data.filter(mapPin), day);
      for (const [k, pl] of Object.entries(byDay)) {
        if (pl.length < 2) continue;
        lines.push(new km.Polyline({
          path: pl.map((p) => new km.LatLng(Number(p.lat), Number(p.lng))),
          strokeColor: opts.dayColor(k === 'none' ? null : Number(k)),
          strokeOpacity: 0.75, strokeWeight: 2.5,
        }));
        lines[lines.length - 1].setMap(map);
      }
    }
    if (day === 'all') {
      const visiblePts = data.filter(mapPin);
      const center = densestCenter(visiblePts);
      // 카카오 level 7 ≈ 구글 줌 13 근사
      if (center) { map.setCenter(new km.LatLng(center.lat, center.lng)); map.setLevel(7); }
    } else if (count === 1 && last) { map.setCenter(last); map.setLevel(5); }
    else if (count > 1) map.setBounds(b);
  }

  return {
    setData(places) {
      data = places || [];
      clear();
      for (const p of data.filter(mapPin)) {
        const ov = new km.CustomOverlay({
          position: new km.LatLng(Number(p.lat), Number(p.lng)),
          content: pinDiv(p), yAnchor: opts.pinLabel ? 0.1 : 0.5,
        });
        ov.setMap(map);
        overlays.push({ ov, day: p.day == null ? 'none' : String(p.day) });
      }
      fit(lastDay);
    },
    fit,
    // 카드 클릭 등 특정 좌표로 즉시 이동 — day 필터/핏과 무관하게 지도 중심만 옮긴다.
    panTo(lat, lng) { map.setCenter(new km.LatLng(Number(lat), Number(lng))); map.setLevel(4); },
    relayout() { map.relayout(); fit(lastDay); },
  };
}

// ── 구글맵 ──────────────────────────────────────────────
let googleLoading = null;
function loadGoogle(key) {
  if (window.google?.maps) return Promise.resolve();
  if (googleLoading) return googleLoading;
  googleLoading = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${key}&libraries=marker&v=weekly&loading=async&callback=__itGmCb`;
    window.__itGmCb = res;
    s.onerror = rej;
    document.head.appendChild(s);
  });
  return googleLoading;
}

async function createGoogleMap(el, opts) {
  try { await loadGoogle(opts.googleKey); } catch { return null; }
  if (!window.google?.maps) return null;
  const { Map } = await google.maps.importLibrary('maps');
  const { AdvancedMarkerElement, PinElement } = await google.maps.importLibrary('marker');
  const map = new Map(el, { center: { lat: 37.5, lng: 127 }, zoom: 11, mapTypeControl: false, mapId: 'DEMO_MAP_ID' });
  const info = new google.maps.InfoWindow();
  let markers = [];   // { mk, day }
  let lines = [];
  let data = [];
  let lastDay = 'all';

  function clear() {
    markers.forEach((o) => { o.mk.map = null; });
    lines.forEach((l) => l.setMap(null));
    markers = []; lines = [];
  }

  function fit(day) {
    lastDay = day;
    lines.forEach((l) => l.setMap(null)); lines = [];
    const b = new google.maps.LatLngBounds();
    let count = 0, last = null;
    markers.forEach((o) => {
      const vis = day === 'all' || o.day === String(day);
      o.mk.map = vis ? map : null;
      if (vis) { b.extend(o.mk.position); count++; last = o.mk.position; }
    });
    if (!opts.noRoute) {
      const byDay = groupByDaySorted(data.filter(mapPin), day);
      for (const [k, pl] of Object.entries(byDay)) {
        if (pl.length < 2) continue;
        lines.push(new google.maps.Polyline({
          path: pl.map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) })),
          geodesic: true, strokeColor: opts.dayColor(k === 'none' ? null : Number(k)),
          strokeOpacity: 0.75, strokeWeight: 2.5, map,
        }));
      }
    }
    if (day === 'all') {
      const visiblePts = data.filter(mapPin);
      const center = densestCenter(visiblePts);
      if (center) { map.setCenter(center); map.setZoom(13); }
    } else if (count === 1 && last) { map.setCenter(last); map.setZoom(14); }
    else if (count > 1) map.fitBounds(b);
  }

  return {
    setData(places) {
      data = places || [];
      clear();
      for (const p of data.filter(mapPin)) {
        let content;
        if (opts.pinLabel) {
          // 라벨 핀(후보 지도용): 상시 표시되는 이름+카테고리 라벨. AdvancedMarker의 기본 앵커(콘텐츠 하단 중앙)에
          // 맞춰 점을 아래, 라벨을 위에 둔다.
          const div = document.createElement('div');
          div.style.cssText = 'display:flex;flex-direction:column;align-items:center;';
          const label = document.createElement('div');
          label.style.cssText = 'background:#fff;border:1px solid #EEEEEE;border-radius:6px;padding:1px 6px;' +
            'font-size:11px;font-weight:600;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.15);color:#333;margin-bottom:2px;';
          label.textContent = opts.labelText ? opts.labelText(p) : p.name;
          const dot = document.createElement('div');
          dot.style.cssText = `width:8px;height:8px;border-radius:50%;background:${pinColor(p, opts.dayColor)};` +
            'border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,.3);';
          div.appendChild(label); div.appendChild(dot);
          content = div;
        } else {
          const pin = new PinElement({
            background: pinColor(p, opts.dayColor), borderColor: '#fff',
            glyphColor: '#fff', glyphText: p.seq != null ? String(p.seq) : '',
          });
          content = pin.element;
        }
        const mk = new AdvancedMarkerElement({
          map, position: { lat: Number(p.lat), lng: Number(p.lng) }, content,
        });
        mk.addListener('gmp-click', () => {
          if (opts.pinLabel) { opts.onPinClick?.(p); return; }
          const b = document.createElement('div');
          b.innerHTML = '<b></b><br><span></span>';
          b.querySelector('b').textContent = p.name;
          b.querySelector('span').textContent = p.memo || '';
          info.setContent(b);
          info.open(map, mk);
          opts.onPinClick?.(p);
        });
        markers.push({ mk, day: p.day == null ? 'none' : String(p.day) });
      }
      fit(lastDay);
    },
    fit,
    // 카드 클릭 등 특정 좌표로 즉시 이동 — day 필터/핏과 무관하게 지도 중심만 옮긴다.
    panTo(lat, lng) { map.setCenter({ lat: Number(lat), lng: Number(lng) }); map.setZoom(16); },
    relayout() { google.maps.event.trigger(map, 'resize'); fit(lastDay); },
  };
}

// ── 진입점 ──────────────────────────────────────────────
export async function createTripMap(el, opts) {
  if (opts.domestic && opts.kakaoJsKey) {
    const m = await createKakaoMap(el, opts);
    if (m) return m;
  }
  if (opts.googleKey) return createGoogleMap(el, opts);
  return null;
}
