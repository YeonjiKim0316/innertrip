# Sub-project 2: 입력 경로 2개 + 샘플 trip + 30분 만료 + LP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 방문자가 회원가입 없이 ① AI 챗 대화 또는 ② trip-md 붙여넣기로 30분짜리 샘플 trip을 만들고, 읽기 전용 미리보기 대시보드에서 확인한 뒤 결제 CTA(스텁)까지 도달하는 흐름을 Cloudflare Pages에 배포한다.

**Architecture:** 정적 페이지(web/)는 Cloudflare Pages가 서빙하고, 서버 로직은 Pages Functions(functions/)로 처리한다. sandbox trip은 owner가 없어 RLS로 클라이언트가 직접 읽고 쓸 수 없으므로, **sandbox의 모든 읽기/쓰기는 service_role을 가진 Pages Function이 대리 수행**한다(만료·호출 제한 검사 포함). Gemini 키·service_role 키는 Pages 환경변수(secret)로만 존재한다.

**Tech Stack:**
- Cloudflare Pages + Pages Functions (TypeScript)
- Supabase (SP1에서 구축된 스키마 + `create_sandbox_trip` RPC)
- Gemini 2.5 Flash (REST `generateContent`)
- 지오코딩: 카카오 로컬 REST(국내) → Nominatim(해외/폴백)
- 기존 재활용: `trip-md-parser.mjs` (harness-practice에서 복사)
- 테스트: tsx + node assert (scripts/와 동일 패턴)

**Scope 결정 (spec 대비):**
- 샘플 미리보기는 **읽기 전용** — CRUD 편집은 결제 후(SP3~4). "결제하면 편집·공유 가능" 라벨로 대체.
- 결제 버튼은 **스텁** (`alert` + PostHog 이벤트 자리) — 실제 결제는 SP3.
- 어뷰징 방지는 trip당 챗 15회 제한만 — IP 단위 제한·Turnstile은 SP3에서.

---

## File Structure

```
innertrip/
├── wrangler.toml                     # Pages 설정 (pages_build_output_dir = web)
├── web/                              # 정적 루트
│   ├── index.html                    # LP: 진입 버튼 2개 + AI 챗 UI + md 붙여넣기
│   ├── preview.html                  # 샘플 미리보기 (읽기 전용) + 카운트다운 + 결제 CTA 스텁
│   └── config.example.js             # window.ENV = { MAPS_KEY } (클라이언트 공개키만)
├── functions/                        # Pages Functions (파일 = 라우트)
│   ├── api/
│   │   ├── chat.ts                   # POST: Gemini 프록시 + 호출제한 + chat_logs
│   │   ├── sandbox.ts                # POST: sandbox 생성 + trip-md import (+지오코딩)
│   │   └── trip/[token].ts           # GET: trip 데이터 (만료 검사)
│   └── lib/
│       ├── supa.ts                   # service_role Supabase 클라이언트
│       ├── gemini.ts                 # 프롬프트 빌더 + 응답에서 trip-md 추출 (순수 함수)
│       ├── geocode.ts                # 카카오(국내) → Nominatim(해외) 지오코딩
│       └── trip-md-parser.mjs        # 기존 파서 복사 (parseTripMd, validateTripMd)
└── tests/
    └── gemini.test.ts                # 순수 함수 단위 테스트 (tsx 실행)
```

**책임 분리:** functions/lib은 순수 로직(테스트 대상), functions/api는 HTTP 배관만. web/은 정적 UI.

---

## Task 1: 프로젝트 뼈대 + 파서 복사 + 로컬 dev 기동

**Files:**
- Create: `innertrip/wrangler.toml`
- Create: `innertrip/web/config.example.js`
- Copy: `harness-practice/family-trip/templates/dashboard/trip-md-parser.mjs` → `innertrip/functions/lib/trip-md-parser.mjs`

- [ ] **Step 1: wrangler.toml 작성**

```toml
name = "innertrip"
compatibility_date = "2026-07-01"
pages_build_output_dir = "web"
```

- [ ] **Step 2: config.example.js 작성**

```js
// 클라이언트 공개 키만. 실제 값은 web/config.js (gitignore됨)
window.ENV = {
  MAPS_KEY: "구글맵 JS API 키",
};
```

- [ ] **Step 3: 파서 복사**

Run (repo 루트 hermes-agent-test에서):
```bash
cp harness-practice/family-trip/templates/dashboard/trip-md-parser.mjs innertrip/functions/lib/trip-md-parser.mjs
```

- [ ] **Step 4: wrangler 설치 + 로컬 기동 확인**

Run (innertrip/에서):
```bash
npm create cloudflare@latest -- --help >/dev/null 2>&1 || true
npx wrangler --version
echo '<h1>innertrip</h1>' > web/index.html
npx wrangler pages dev web
```
Expected: `http://localhost:8788` 에서 `innertrip` 표시. (index.html은 Task 6에서 교체)

- [ ] **Step 5: Commit**

```bash
git add wrangler.toml web/config.example.js functions/lib/trip-md-parser.mjs web/index.html
git commit -m "chore(web): Cloudflare Pages 뼈대 + trip-md 파서 복사"
```

---

## Task 2: functions/lib/supa.ts — service_role 클라이언트

**Files:**
- Create: `innertrip/functions/lib/supa.ts`

- [ ] **Step 1: 구현**

```ts
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export interface Env {
  SUPABASE_URL: string;
  SERVICE_ROLE: string;
  GEMINI_API_KEY: string;
  KAKAO_REST_KEY: string;
}

export function admin(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SERVICE_ROLE, {
    auth: { persistSession: false },
  });
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

// trip 조회 + 만료 검사. 만료·부재 시 null.
export async function getLiveTrip(env: Env, token: string) {
  const { data, error } = await admin(env)
    .from('trips').select('*').eq('trip_token', token).single();
  if (error || !data) return null;
  if (new Date(data.expires_at).getTime() < Date.now()) return null;
  return data;
}
```

- [ ] **Step 2: 의존성 설치 (repo 루트 package.json 생성)**

Run (innertrip/에서):
```bash
npm init -y
npm install @supabase/supabase-js
npm install -D wrangler typescript @cloudflare/workers-types tsx
```

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json functions/lib/supa.ts
git commit -m "feat(functions): supa.ts service_role 헬퍼 + 만료 검사"
```

---

## Task 3: functions/lib/gemini.ts — 프롬프트 빌더 + trip-md 추출 (TDD)

**Files:**
- Create: `innertrip/functions/lib/gemini.ts`
- Test: `innertrip/tests/gemini.test.ts`

- [ ] **Step 1: 실패하는 테스트 작성**

`innertrip/tests/gemini.test.ts`:
```ts
import assert from 'node:assert/strict';
import { buildSystemPrompt, extractTripMd, isDomestic } from '../functions/lib/gemini.ts';

// isDomestic: 목적지 문자열로 국내 판정
assert.equal(isDomestic('양양'), true);
assert.equal(isDomestic('제주도'), true);
assert.equal(isDomestic('부산 해운대'), true);
assert.equal(isDomestic('교토, 일본'), false);
assert.equal(isDomestic('프라하'), false);

// buildSystemPrompt: trip-md 형식 지시 포함
const p = buildSystemPrompt();
assert(p.includes('## 일정·장소'), '표 형식 지시 누락');
assert(p.includes('destination'), 'frontmatter 지시 누락');
assert(p.includes('```trip-md'), '코드펜스 지시 누락');

// extractTripMd: 응답에서 ```trip-md 펜스 내용만 추출
const resp = '일정을 만들었어요!\n```trip-md\n---\ntitle: 양양 여행\n---\n## 일정·장소\n| Day |\n```\n더 수정할까요?';
const md = extractTripMd(resp);
assert(md !== null && md.startsWith('---') && md.includes('양양'), 'trip-md 추출 실패');
assert(!md.includes('```'), '펜스 마커가 남음');

// 펜스 없으면 null
assert.equal(extractTripMd('그냥 텍스트 답변'), null);

console.log('gemini.test.ts 통과');
```

- [ ] **Step 2: 실행해서 실패 확인**

Run: `npx tsx tests/gemini.test.ts`
Expected: FAIL — `Cannot find module '../functions/lib/gemini.ts'`

- [ ] **Step 3: 구현**

`innertrip/functions/lib/gemini.ts`:
```ts
// 국내 판정: 해외 지명 키워드가 없고 한국 지명이거나 순한글 짧은 지명이면 국내로 본다.
// ponytail: 키워드 휴리스틱. 오판 시 AI 응답의 frontmatter(is_domestic)로 서버에서 최종 결정.
const KR_HINTS = ['서울','부산','제주','강원','양양','속초','강릉','경주','전주','여수','대구','인천','광주','대전','울산','가평','포항','통영','거제','남해','춘천','평창','단양','안동','목포','군산'];
const ABROAD_HINTS = ['일본','중국','미국','유럽','프랑스','이탈리아','스페인','영국','독일','태국','베트남','필리핀','대만','홍콩','싱가포르','발리','괌','사이판','하와이','도쿄','오사카','교토','후쿠오카','방콕','다낭','세부','타이베이','파리','런던','로마','프라하','부다페스트','빈','취리히','뉴욕','LA'];

export function isDomestic(destination: string): boolean {
  const d = destination.toLowerCase();
  if (ABROAD_HINTS.some((h) => d.includes(h.toLowerCase()))) return false;
  if (KR_HINTS.some((h) => d.includes(h))) return true;
  // 힌트 없으면 한글로만 구성된 짧은 지명은 국내로 추정
  return /^[가-힣\s\d·,]+$/.test(destination);
}

export function buildSystemPrompt(): string {
  return `당신은 한국인 여행자를 위한 여행 일정 기획자입니다.
사용자와 대화하며 여행 일정을 만듭니다. 목적지·기간·인원·취향을 파악하면 일정을 제안하세요.

일정이 확정 가능해지면 반드시 아래 형식의 trip-md를 \`\`\`trip-md 코드펜스로 감싸 출력하세요:

\`\`\`trip-md
---
title: 여행 제목
destination: 목적지 (도시, 국가)
start: YYYY-MM-DD
end: YYYY-MM-DD
people: 인원 설명
notes: 안전·준비 메모 (선택)
---

## 일정·장소
| Day | 순서 | 장소 | 종류 | 시간 | 위도 | 경도 | 메모 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 장소명 | hotel | 15:00 |  |  | 체크인 |
\`\`\`

규칙:
- 종류는 hotel/activity/food/sight/transport/etc 중 하나
- 위도·경도는 확실한 곳만 채우고 모르면 비워두세요 (지어내지 마세요)
- 실존하는 장소만 추천하세요. 확실하지 않으면 "OO 지역의 현지 식당" 같은 일반 표현을 쓰세요
- 하루 4~7개 장소, 이동 동선이 자연스럽게
- trip-md 앞뒤로 짧은 한국어 설명을 붙이세요`;
}

// 응답 텍스트에서 ```trip-md ... ``` 내용 추출. 없으면 null.
export function extractTripMd(text: string): string | null {
  const m = text.match(/```trip-md\s*\n([\s\S]*?)```/);
  return m ? m[1].trim() : null;
}

// Gemini REST 호출
export async function callGemini(apiKey: string, messages: { role: string; content: string }[]): Promise<string> {
  const contents = messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
        contents,
        generationConfig: { temperature: 0.7, maxOutputTokens: 4096 },
      }),
    },
  );
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${await res.text()}`);
  const data: any = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map((p: any) => p.text).join('') || '';
  if (!text) throw new Error('Gemini 빈 응답');
  return text;
}
```

- [ ] **Step 4: 테스트 통과 확인**

Run: `npx tsx tests/gemini.test.ts`
Expected: `gemini.test.ts 통과`

- [ ] **Step 5: Commit**

```bash
git add functions/lib/gemini.ts tests/gemini.test.ts
git commit -m "feat(functions): gemini 프롬프트 빌더 + trip-md 추출 + 국내 판정 (테스트 포함)"
```

---

## Task 4: functions/lib/geocode.ts — 카카오 → Nominatim

**Files:**
- Create: `innertrip/functions/lib/geocode.ts`

- [ ] **Step 1: 구현**

```ts
// 장소명 → 좌표. 국내는 카카오 로컬(키워드 검색), 해외/실패는 Nominatim.
// ponytail: 순차 단건 호출 + Nominatim 1rps 준수. 대량 배치는 SP4에서 캐시와 함께.
export async function geocodeOne(
  name: string, destination: string, domestic: boolean, kakaoKey: string,
): Promise<{ lat: number; lng: number } | null> {
  if (domestic && kakaoKey) {
    try {
      const r = await fetch(
        `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(name + ' ' + destination)}&size=1`,
        { headers: { Authorization: `KakaoAK ${kakaoKey}` } },
      );
      if (r.ok) {
        const d: any = await r.json();
        const doc = d.documents?.[0];
        if (doc) return { lat: Number(doc.y), lng: Number(doc.x) };
      }
    } catch { /* fall through */ }
  }
  try {
    const r = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(name + ', ' + destination)}&format=json&limit=1`,
      { headers: { 'User-Agent': 'innertrip/0.1 (contact: admin)' } },
    );
    if (r.ok) {
      const arr: any = await r.json();
      if (arr[0]) return { lat: Number(arr[0].lat), lng: Number(arr[0].lon) };
    }
  } catch { /* null */ }
  return null;
}
```

- [ ] **Step 2: 단독 스모크 (로컬 node)**

Run:
```bash
npx tsx -e "import('./functions/lib/geocode.ts').then(async m => console.log(await m.geocodeOne('낙산사','양양',true, process.env.KAKAO_REST_KEY||'')))"
```
Expected: KAKAO_REST_KEY 없으면 Nominatim 폴백으로 `{ lat: 38.1..., lng: 128.6... }` 비슷한 좌표 (없어도 null이면 네트워크 확인).

- [ ] **Step 3: Commit**

```bash
git add functions/lib/geocode.ts
git commit -m "feat(functions): 지오코딩 카카오(국내)→Nominatim 폴백"
```

---

## Task 5: POST /api/sandbox — sandbox 생성 + trip-md import

**Files:**
- Create: `innertrip/functions/api/sandbox.ts`

요청: `{ tripMd: string }` → 응답: `{ token, tripId, expiresAt, warnings[] }`
동작: md 검증 → `create_sandbox_trip` RPC → trips 업데이트(제목 등) → places/budget 삽입 → 좌표 없는 곳 최대 5건 지오코딩.

- [ ] **Step 1: 구현**

```ts
import { Env, admin, json } from '../lib/supa';
// @ts-ignore - 기존 ESM 파서 (타입 없음)
import { parseTripMd, validateTripMd } from '../lib/trip-md-parser.mjs';
import { isDomestic } from '../lib/gemini';
import { geocodeOne } from '../lib/geocode';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  if (!body?.tripMd) return json({ error: 'tripMd 필요' }, 400);

  const v = validateTripMd(body.tripMd);
  if (!v.ok) return json({ error: '형식 오류', details: v.errors }, 422);
  const data = parseTripMd(body.tripMd);

  const db = admin(env);
  const { data: sb, error: sbErr } = await db.rpc('create_sandbox_trip');
  if (sbErr || !sb?.[0]) return json({ error: 'sandbox 생성 실패' }, 500);
  const { id: tripId, trip_token: token } = sb[0];

  const domestic = isDomestic(data.trip.destination || '');
  const { error: upErr } = await db.from('trips').update({
    title: data.trip.title || '',
    destination: data.trip.destination || '',
    is_domestic: domestic,
    start_date: data.trip.start || null,
    end_date: data.trip.end || null,
  }).eq('id', tripId);
  if (upErr) return json({ error: 'trip 업데이트 실패: ' + upErr.message }, 500);

  const warnings: string[] = [];
  const places = (data.places || []).map((p: any) => ({
    trip_id: tripId, day: p.day ?? null, seq: p.seq ?? null,
    name: p.name, kind: p.kind || 'etc', time: p.time || null,
    lat: p.lat ?? null, lng: p.lng ?? null, memo: p.memo || null,
  }));

  // 좌표 없는 곳 최대 5건만 지오코딩 (응답 시간 보호). 나머지는 결제 후 배치(SP4).
  let geocoded = 0;
  for (const p of places) {
    if (p.lat != null || geocoded >= 5) continue;
    const g = await geocodeOne(p.name, data.trip.destination || '', domestic, env.KAKAO_REST_KEY);
    if (g) { p.lat = g.lat; p.lng = g.lng; geocoded++; }
    else warnings.push(`좌표 미확인: ${p.name}`);
  }

  if (places.length) {
    const { error: plErr } = await db.from('places').insert(places);
    if (plErr) return json({ error: 'places 삽입 실패: ' + plErr.message }, 500);
  }

  const { data: trip } = await db.from('trips').select('expires_at').eq('id', tripId).single();
  return json({ token, tripId, expiresAt: trip?.expires_at, warnings });
};
```

- [ ] **Step 2: 로컬 검증 (dev 서버 + curl)**

Run (innertrip/에서, `.dev.vars` 파일에 SUPABASE_URL·SERVICE_ROLE·KAKAO_REST_KEY 넣은 뒤):
```bash
npx wrangler pages dev web &
sleep 3
curl -s -X POST localhost:8788/api/sandbox -H 'Content-Type: application/json' -d '{"tripMd":"---\ntitle: 테스트\ndestination: 양양\nstart: 2026-07-20\nend: 2026-07-22\n---\n\n## 일정·장소\n| Day | 순서 | 장소 | 종류 | 시간 | 위도 | 경도 | 메모 |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n| 1 | 1 | 낙산사 | sight | 10:00 |  |  |  |"}'
```
Expected: `{"token":"xxxxxxxx","tripId":"...","expiresAt":"...","warnings":[...]}`

`.dev.vars`는 `.gitignore`에 추가:
```bash
echo ".dev.vars" >> .gitignore
```

- [ ] **Step 3: Commit**

```bash
git add functions/api/sandbox.ts .gitignore
git commit -m "feat(api): POST /api/sandbox — md 검증·sandbox 생성·places 삽입·지오코딩 5건"
```

---

## Task 6: GET /api/trip/[token] — 미리보기 데이터

**Files:**
- Create: `innertrip/functions/api/trip/[token].ts`

- [ ] **Step 1: 구현**

```ts
import { Env, admin, json, getLiveTrip } from '../../lib/supa';

export const onRequestGet: PagesFunction<Env> = async ({ params, env }) => {
  const token = String(params.token || '');
  if (!/^[a-z0-9]{8}$/.test(token)) return json({ error: '잘못된 토큰' }, 400);

  const trip = await getLiveTrip(env, token);
  if (!trip) return json({ error: '만료되었거나 없는 trip' }, 404);

  const db = admin(env);
  const [{ data: places }, { data: budget }, { data: checklist }] = await Promise.all([
    db.from('places').select('*').eq('trip_id', trip.id).order('day').order('seq'),
    db.from('budget').select('*').eq('trip_id', trip.id),
    db.from('checklist').select('*').eq('trip_id', trip.id),
  ]);

  // family_pw_hash·payment_id 등 민감 필드 제외
  const { family_pw_hash, payment_id, owner_id, ...safeTrip } = trip;
  return json({ trip: safeTrip, places: places || [], budget: budget || [], checklist: checklist || [] });
};
```

- [ ] **Step 2: 로컬 검증**

Task 5에서 받은 token으로:
```bash
curl -s localhost:8788/api/trip/<token>
```
Expected: trip + places 배열. `family_pw_hash` 필드 없어야 함. 임의 토큰(`aaaaaaaa`)은 404.

- [ ] **Step 3: Commit**

```bash
git add functions/api/trip/
git commit -m "feat(api): GET /api/trip/[token] — 만료 검사 + 민감 필드 제외"
```

---

## Task 7: POST /api/chat — Gemini 프록시 + 호출 제한

**Files:**
- Create: `innertrip/functions/api/chat.ts`

요청: `{ token?: string, messages: [{role, content}] }` → 응답: `{ reply, tripMd|null, token }`
첫 호출(token 없음)은 sandbox를 먼저 만들어 chat_logs를 묶는다. trip당 user 메시지 15회 제한.

- [ ] **Step 1: 구현**

```ts
import { Env, admin, json, getLiveTrip } from '../lib/supa';
import { callGemini, extractTripMd } from '../lib/gemini';

const MAX_USER_MSGS = 15;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const body: any = await request.json().catch(() => null);
  const messages = body?.messages;
  if (!Array.isArray(messages) || !messages.length) return json({ error: 'messages 필요' }, 400);
  const last = messages[messages.length - 1];
  if (last.role !== 'user' || typeof last.content !== 'string' || last.content.length > 2000) {
    return json({ error: '마지막 메시지는 2000자 이하 user 여야 함' }, 400);
  }

  const db = admin(env);

  // token 확보 (없으면 sandbox 생성)
  let token: string = body.token || '';
  let tripId: string;
  if (token) {
    const trip = await getLiveTrip(env, token);
    if (!trip) return json({ error: '샘플이 만료되었습니다. 새로 시작해주세요.' }, 410);
    tripId = trip.id;
  } else {
    const { data: sb, error } = await db.rpc('create_sandbox_trip');
    if (error || !sb?.[0]) return json({ error: 'sandbox 생성 실패' }, 500);
    tripId = sb[0].id; token = sb[0].trip_token;
  }

  // 호출 제한: 이 trip의 user 로그 수
  const { count } = await db.from('chat_logs')
    .select('*', { count: 'exact', head: true })
    .eq('trip_id', tripId).eq('role', 'user');
  if ((count ?? 0) >= MAX_USER_MSGS) {
    return json({ error: `무료 대화는 ${MAX_USER_MSGS}회까지입니다. 결제 후 계속 이용하세요.`, token }, 429);
  }

  const reply = await callGemini(env.GEMINI_API_KEY, messages);
  const tripMd = extractTripMd(reply);

  // 로그 저장 (마지막 user 메시지 + assistant 응답)
  await db.from('chat_logs').insert([
    { trip_id: tripId, role: 'user', content: last.content },
    { trip_id: tripId, role: 'assistant', content: reply },
  ]);

  return json({ reply, tripMd, token });
};
```

⚠️ PII 마스킹(spec 4.3)은 SP2에선 생략하고 SP5(아카이브) 전에 함께 구현 — chat_logs는 trip 만료 시 cascade 삭제되므로 보존 위험이 30분~30일로 제한됨. plan 노트로 남김.

- [ ] **Step 2: 로컬 검증**

`.dev.vars`에 GEMINI_API_KEY 추가 후:
```bash
curl -s -X POST localhost:8788/api/chat -H 'Content-Type: application/json' \
  -d '{"messages":[{"role":"user","content":"7/20-22 양양 커플 여행 일정 추천해줘"}]}'
```
Expected: `{ reply: "...", tripMd: "---\ntitle..." 또는 null, token: "xxxxxxxx" }` — 첫 응답에서 AI가 질문을 되물으면 tripMd는 null이 정상.

- [ ] **Step 3: Commit**

```bash
git add functions/api/chat.ts
git commit -m "feat(api): POST /api/chat — Gemini 프록시 + trip당 15회 제한 + chat_logs"
```

---

## Task 8: LP (web/index.html)

**Files:**
- Rewrite: `innertrip/web/index.html`

구성: 히어로("AI와 만드는 우리끼리 여행 카드") → 진입 버튼 2개 → AI 챗 패널 / md 붙여넣기 패널 → trip-md 생성되면 "미리보기 만들기" → `/api/sandbox` POST → `preview.html?t=<token>` 이동. 팔레트는 기존 대시보드와 동일한 amber/brown 계열. AI 기본법 고지 문구 고정 노출.

- [ ] **Step 1: 구현** (전체 파일 — Tailwind CDN, 인라인 스크립트)

```html
<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>InnerTrip — AI 여행 카드</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <style>
    body{font-family:'Apple SD Gothic Neo','Pretendard','Malgun Gothic',sans-serif;color:#451a03}
  </style>
</head>
<body class="bg-amber-50/30">
  <main class="max-w-2xl mx-auto p-4 sm:p-8">
    <header class="bg-amber-500 text-white p-6 shadow-lg text-center">
      <h1 class="text-3xl font-black">InnerTrip</h1>
      <p class="mt-2 text-amber-50">AI와 대화로 만드는 우리끼리 여행 카드 · 990원</p>
      <p class="mt-1 text-xs text-amber-100/80">동행자는 회원가입 없이 비밀번호만으로 함께 봐요</p>
    </header>

    <div id="entry" class="mt-6 grid grid-cols-1 sm:grid-cols-2">
      <button id="btn-ai" class="bg-amber-950 hover:bg-amber-900 text-white font-bold text-lg px-6 py-5 border-r border-amber-800">💬 AI로 일정 만들기</button>
      <button id="btn-md" class="bg-amber-700 hover:bg-amber-600 text-white font-bold text-lg px-6 py-5">📋 일정표 가져오기</button>
    </div>

    <!-- AI 챗 패널 -->
    <section id="chat-panel" class="hidden mt-4 bg-white shadow flex flex-col" style="height:32rem">
      <div id="chat-msgs" class="flex-1 overflow-y-auto p-4 space-y-3 text-[15px]">
        <div class="bg-amber-50 px-3 py-2 inline-block">어디로 떠나세요? 예: "7/20-22 양양 커플 여행 일정 추천"</div>
      </div>
      <div id="chat-preview-bar" class="hidden border-t bg-emerald-50 p-3 flex items-center justify-between">
        <span class="text-sm font-bold text-emerald-800">✅ 일정이 준비됐어요!</span>
        <button id="btn-preview" class="bg-emerald-700 hover:bg-emerald-600 text-white font-bold px-4 py-2">미리보기 만들기 →</button>
      </div>
      <div class="border-t p-2 flex">
        <input id="chat-input" class="flex-1 min-w-0 border-2 border-amber-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-amber-700" placeholder="메시지 입력…">
        <button id="chat-send" class="bg-amber-950 hover:bg-amber-900 text-white font-bold px-5 py-2">전송</button>
      </div>
    </section>

    <!-- md 패널 -->
    <section id="md-panel" class="hidden mt-4 bg-white shadow p-4">
      <p class="text-sm mb-2 font-bold">표준 trip-md를 붙여넣으세요 (가이드·기존 일정용)</p>
      <textarea id="md-input" rows="12" class="w-full border-2 border-amber-200 p-3 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-amber-700" placeholder="---&#10;title: 여행 제목&#10;destination: 목적지&#10;start: 2026-07-20&#10;end: 2026-07-22&#10;---&#10;&#10;## 일정·장소&#10;| Day | 순서 | 장소 | 종류 | 시간 | 위도 | 경도 | 메모 |"></textarea>
      <button id="md-submit" class="mt-2 w-full bg-amber-950 hover:bg-amber-900 text-white font-bold py-3">미리보기 만들기 →</button>
      <p id="md-error" class="hidden mt-2 text-sm text-red-600"></p>
    </section>

    <p class="mt-6 text-xs text-amber-900/50 text-center">
      ⚠️ AI가 생성한 일정입니다. 운영시간·가격 등은 변동될 수 있으니 확인하세요.<br>
      샘플은 30분 뒤 자동 삭제됩니다. 990원 결제 시 여행 종료 후 30일까지 보관됩니다.
    </p>
  </main>

  <script>
    const $ = (id) => document.getElementById(id);
    let TOKEN = null, HISTORY = [], LAST_MD = null;

    $('btn-ai').onclick = () => { $('chat-panel').classList.remove('hidden'); $('md-panel').classList.add('hidden'); $('chat-input').focus(); };
    $('btn-md').onclick = () => { $('md-panel').classList.remove('hidden'); $('chat-panel').classList.add('hidden'); $('md-input').focus(); };

    function addMsg(text, who) {
      const div = document.createElement('div');
      div.className = who === 'user' ? 'text-right' : '';
      const b = document.createElement('div');
      b.className = who === 'user'
        ? 'inline-block bg-amber-950 text-white px-3 py-2 max-w-[85%] text-left whitespace-pre-wrap'
        : 'inline-block bg-amber-50 px-3 py-2 max-w-[85%] whitespace-pre-wrap';
      b.textContent = text;
      div.appendChild(b);
      $('chat-msgs').appendChild(div);
      $('chat-msgs').scrollTop = $('chat-msgs').scrollHeight;
    }

    async function send() {
      const q = $('chat-input').value.trim();
      if (!q) return;
      $('chat-input').value = '';
      addMsg(q, 'user');
      HISTORY.push({ role: 'user', content: q });
      addMsg('…', 'bot');
      const thinking = $('chat-msgs').lastChild;
      try {
        const r = await fetch('/api/chat', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: TOKEN, messages: HISTORY }),
        });
        const d = await r.json();
        thinking.remove();
        if (!r.ok) { addMsg('❌ ' + (d.error || 'HTTP ' + r.status), 'bot'); return; }
        TOKEN = d.token;
        HISTORY.push({ role: 'assistant', content: d.reply });
        addMsg(d.reply.replace(/```trip-md[\s\S]*?```/g, '📋 (일정표 생성됨)'), 'bot');
        if (d.tripMd) { LAST_MD = d.tripMd; $('chat-preview-bar').classList.remove('hidden'); }
      } catch (e) { thinking.remove(); addMsg('❌ 오류: ' + e.message, 'bot'); }
    }
    $('chat-send').onclick = send;
    $('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });

    async function createPreview(tripMd, errEl) {
      const r = await fetch('/api/sandbox', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tripMd }),
      });
      const d = await r.json();
      if (!r.ok) {
        const msg = d.details ? d.details.join(' / ') : (d.error || '실패');
        if (errEl) { errEl.textContent = '❌ ' + msg; errEl.classList.remove('hidden'); }
        else alert('❌ ' + msg);
        return;
      }
      location.href = '/preview.html?t=' + d.token;
    }
    $('btn-preview').onclick = () => createPreview(LAST_MD, null);
    $('md-submit').onclick = () => createPreview($('md-input').value, $('md-error'));
  </script>
</body>
</html>
```

- [ ] **Step 2: 로컬 확인**

`npx wrangler pages dev web` → http://localhost:8788
- 버튼 2개 표시, AI 챗에 "7/20-22 양양 커플 여행" 입력 → 응답 수신
- trip-md 생성 시 초록 바 + "미리보기 만들기" 표시
- md 패널에 Task 5의 예시 md 붙여넣기 → preview.html로 이동 (404여도 다음 Task에서 해결)

- [ ] **Step 3: Commit**

```bash
git add web/index.html
git commit -m "feat(web): LP — 진입 2경로(AI 챗/md), 30분·AI 고지 문구"
```

---

## Task 9: 미리보기 (web/preview.html)

**Files:**
- Create: `innertrip/web/preview.html`

구성: 헤더(제목·기간·**30분 카운트다운**) → 결제 CTA(스텁) → Day별 일정 카드(번호·색) → 지도(Google, 좌표 있는 곳만) → 예산 합계 → 체크리스트. 읽기 전용. 국내면 환율 관련 표시 없음(SP2엔 환율 UI 자체가 없음 — SP4에서 탭 추가).

- [ ] **Step 1: 구현** (전체 파일)

```html
<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>미리보기 · InnerTrip</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <script src="config.js"></script>
  <style>body{font-family:'Apple SD Gothic Neo','Pretendard','Malgun Gothic',sans-serif;color:#451a03}</style>
</head>
<body class="bg-amber-50/30">
  <main class="max-w-3xl mx-auto p-4 sm:p-6">
    <header class="bg-amber-500 text-white p-5 shadow-lg">
      <div class="flex justify-between items-start gap-3">
        <div>
          <p class="text-xs text-amber-100/90">InnerTrip 미리보기</p>
          <h1 id="h-title" class="text-2xl sm:text-3xl font-black">불러오는 중…</h1>
          <p id="h-sub" class="mt-1 text-amber-50 text-sm"></p>
        </div>
        <div class="text-right shrink-0">
          <p class="text-xs text-amber-100/80">샘플 만료까지</p>
          <p id="countdown" class="text-2xl font-black tabular-nums">--:--</p>
        </div>
      </div>
    </header>

    <div class="bg-emerald-700 text-white p-4 flex flex-col sm:flex-row items-center justify-between gap-2">
      <p class="text-sm font-bold">이 일정이 마음에 드나요? 990원으로 저장하고 동행자와 함께 편집하세요.</p>
      <button id="btn-pay" class="bg-white text-emerald-800 font-black px-6 py-2 whitespace-nowrap">990원 결제하기</button>
    </div>

    <section id="itinerary" class="mt-4 space-y-4"></section>

    <section class="mt-4 bg-white p-4 shadow">
      <h2 class="font-black text-lg mb-2">🗺 지도</h2>
      <div id="map" class="w-full border" style="height:340px"></div>
      <p id="map-note" class="text-xs text-amber-900/50 mt-1"></p>
    </section>

    <section id="budget-sec" class="hidden mt-4 bg-white p-4 shadow">
      <h2 class="font-black text-lg mb-2">💰 예산</h2>
      <div id="budget"></div>
    </section>

    <section id="ck-sec" class="hidden mt-4 bg-white p-4 shadow">
      <h2 class="font-black text-lg mb-2">🧳 준비 체크리스트 <span class="text-xs font-normal text-amber-900/50">(결제 후 편집 가능)</span></h2>
      <ul id="checklist" class="text-sm space-y-1"></ul>
    </section>

    <p class="my-6 text-xs text-amber-900/50 text-center">⚠️ AI가 생성한 일정입니다. 운영시간·가격 등은 변동될 수 있으니 확인하세요.</p>
  </main>

  <script>
    const DAY_COLORS = ['#d97706','#0891b2','#7c3aed','#dc2626','#059669','#db2777','#2563eb'];
    const KIND_ICON = { hotel:'🏨', activity:'🎢', food:'🍽', sight:'📷', transport:'🚐', etc:'📍' };
    const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    const token = new URLSearchParams(location.search).get('t');

    async function boot() {
      if (!token) { document.getElementById('h-title').textContent = '토큰이 없습니다'; return; }
      const r = await fetch('/api/trip/' + token);
      if (!r.ok) {
        document.getElementById('h-title').textContent = r.status === 404 ? '샘플이 만료되었습니다' : '오류';
        document.getElementById('h-sub').innerHTML = '<a class="underline" href="/">← 처음부터 다시 만들기</a>';
        return;
      }
      const { trip, places, budget, checklist } = await r.json();
      render(trip, places, budget, checklist);
      startCountdown(trip.expires_at);
      initMap(places);
    }

    function render(trip, places, budget, checklist) {
      document.getElementById('h-title').textContent = trip.title || trip.destination || '여행';
      document.title = (trip.title || '미리보기') + ' · InnerTrip';
      const sub = [];
      if (trip.start_date) sub.push(trip.start_date + (trip.end_date ? ' ~ ' + trip.end_date : ''));
      if (trip.destination) sub.push('📍 ' + trip.destination);
      document.getElementById('h-sub').textContent = sub.join(' · ');

      // 일정
      const byDay = {};
      places.forEach((p) => { const d = p.day ?? 0; (byDay[d] ||= []).push(p); });
      document.getElementById('itinerary').innerHTML = Object.entries(byDay).map(([d, items]) => {
        const color = DAY_COLORS[(Number(d) - 1) % DAY_COLORS.length] || '#d97706';
        return '<div><p class="font-black text-xl mb-2" style="color:' + color + '">DAY ' + d + '</p>' +
          items.map((p) =>
            '<div class="bg-white shadow border-l-4 flex mb-2" style="border-color:' + color + '">' +
            '<div class="text-white text-2xl font-black w-12 flex items-center justify-center shrink-0" style="background:' + color + '">' + esc(p.seq ?? '·') + '</div>' +
            '<div class="p-3 min-w-0"><p class="font-bold">' + (KIND_ICON[p.kind] || '📍') + ' ' + esc(p.name) +
            (p.lat == null ? ' <span class="text-xs bg-amber-100 text-amber-900 px-1 font-bold">📍위치 미확인</span>' : '') + '</p>' +
            '<p class="text-sm text-amber-900/60 mt-0.5">' + esc(p.time || '') + (p.memo ? ' · ' + esc(p.memo) : '') + '</p></div></div>'
          ).join('') + '</div>';
      }).join('');

      // 예산
      if (budget.length) {
        document.getElementById('budget-sec').classList.remove('hidden');
        const total = budget.reduce((s, b) => s + Number(b.amount || 0), 0);
        document.getElementById('budget').innerHTML =
          budget.map((b) => '<div class="flex justify-between text-sm py-1 border-b"><span>' + esc(b.item) + '</span><span class="font-bold">' + Number(b.amount).toLocaleString() + '원</span></div>').join('') +
          '<div class="flex justify-between font-black pt-2"><span>합계</span><span class="text-emerald-700">' + total.toLocaleString() + '원</span></div>';
      }
      // 체크리스트
      if (checklist.length) {
        document.getElementById('ck-sec').classList.remove('hidden');
        document.getElementById('checklist').innerHTML = checklist.map((c) => '<li>' + (c.done ? '✅' : '⬜') + ' ' + esc(c.text) + '</li>').join('');
      }
    }

    function startCountdown(expiresAt) {
      const el = document.getElementById('countdown');
      const t = new Date(expiresAt).getTime();
      const tick = () => {
        const left = Math.max(0, t - Date.now());
        const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
        el.textContent = String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
        if (!left) { el.textContent = '만료됨'; clearInterval(iv); }
      };
      tick();
      const iv = setInterval(tick, 1000);
    }

    async function initMap(places) {
      const pts = places.filter((p) => p.lat != null);
      const note = document.getElementById('map-note');
      if (!window.ENV || !window.ENV.MAPS_KEY) { note.textContent = '지도 키 미설정 (config.js)'; return; }
      if (!pts.length) { note.textContent = '좌표가 확인된 장소가 없습니다'; return; }
      await new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = 'https://maps.googleapis.com/maps/api/js?key=' + window.ENV.MAPS_KEY + '&libraries=marker&v=weekly&loading=async&callback=__gmcb';
        window.__gmcb = res; s.onerror = rej; document.head.appendChild(s);
      }).catch(() => { note.textContent = '지도 로드 실패'; });
      if (!window.google) return;
      const { Map } = await google.maps.importLibrary('maps');
      const { AdvancedMarkerElement, PinElement } = await google.maps.importLibrary('marker');
      const map = new Map(document.getElementById('map'), {
        center: { lat: Number(pts[0].lat), lng: Number(pts[0].lng) }, zoom: 12,
        mapTypeControl: false, mapId: 'DEMO_MAP_ID',
      });
      const b = new google.maps.LatLngBounds();
      pts.forEach((p) => {
        const color = DAY_COLORS[((p.day || 1) - 1) % DAY_COLORS.length];
        const pin = new PinElement({ background: color, borderColor: '#fff', glyphColor: '#fff', glyphText: String(p.seq || '') });
        new AdvancedMarkerElement({ map, position: { lat: Number(p.lat), lng: Number(p.lng) }, content: pin.element });
        b.extend({ lat: Number(p.lat), lng: Number(p.lng) });
      });
      if (pts.length > 1) map.fitBounds(b);
    }

    document.getElementById('btn-pay').onclick = () => {
      alert('결제는 곧 오픈됩니다! (SP3)'); // ponytail: SP3에서 네이버페이로 교체
    };

    boot();
  </script>
</body>
</html>
```

- [ ] **Step 2: 로컬 E2E 확인**

1. `web/config.js` 생성 (gitignore됨): `window.ENV = { MAPS_KEY: "실제키" };`
2. LP에서 md 붙여넣기 → preview 이동 → 제목·카운트다운(29:xx)·일정 카드·지도 표시 확인
3. 만료 토큰(`/preview.html?t=aaaaaaaa`) → "샘플이 만료되었습니다" + 홈 링크 확인

- [ ] **Step 3: Commit**

```bash
git add web/preview.html
git commit -m "feat(web): 미리보기 — 카운트다운·일정 카드·지도·결제 CTA 스텁"
```

---

## Task 10: Cloudflare Pages 배포 (사용자 수동 + 검증)

**Files:** 없음 (배포 설정)

- [ ] **Step 1: Pages 프로젝트 연결 (수동)**

Cloudflare 대시보드 → Workers & Pages → Create → Pages → Connect to Git → `YeonjiKim0316/innertrip` 선택
- Build command: (없음)
- Build output directory: `web`
- 프로젝트명: `innertrip` (기존 `innertrip.pages.dev`와 충돌하면 `innertrip-app` 등으로)

- [ ] **Step 2: 환경변수(secret) 등록 (수동)**

Pages 프로젝트 → Settings → Environment variables (Production):
- `SUPABASE_URL`, `SERVICE_ROLE`, `GEMINI_API_KEY`, `KAKAO_REST_KEY`

- [ ] **Step 3: config.js 업로드 경로 결정**

`web/config.js`는 gitignore라 배포에 포함 안 됨. MAPS_KEY는 리퍼러 제한된 공개키이므로 커밋으로 전환:
```bash
# config.example.js를 복사해 실제 MAPS_KEY만 넣고 커밋 (리퍼러 제한 필수)
git add -f web/config.js
git commit -m "chore(web): config.js — 리퍼러 제한된 MAPS_KEY (공개키)"
```
⚠️ 커밋 전 Google Cloud Console에서 해당 키의 HTTP 리퍼러 제한에 배포 도메인 추가.

- [ ] **Step 4: 배포 후 스모크**

```bash
git push   # Pages 자동 배포
```
배포 URL에서:
1. LP 로드 + AI 챗 1회 응답
2. md 붙여넣기 → preview 생성 → 카운트다운 동작
3. 30분 뒤(또는 Supabase에서 expires_at 과거로 수정 후) 같은 URL → 만료 화면

- [ ] **Step 5: Commit (배포 문서화)**

README의 Setup에 배포 섹션 추가 후:
```bash
git add README.md
git commit -m "docs: Pages 배포 절차 (env secrets, config.js)"
git push
```

---

## Task 11: README 갱신 + SP2 완료 표시

**Files:**
- Modify: `innertrip/README.md`

- [ ] **Step 1: 현재 단계 갱신**

`## 현재 단계` 섹션을:
```markdown
## 현재 단계

- ✅ **Sub-project 1**: 인프라 + 데이터 모델 (2026-07-17)
- ✅ **Sub-project 2**: LP + AI 챗/md 입력 + 30분 샘플 + 미리보기 (배포 URL: https://<project>.pages.dev)
- 🚧 **Sub-project 3**: 소셜 로그인 + 네이버페이 결제 (다음 — SP0 행정 완료 필요)
- ⏳ Sub-project 4~7
```

- [ ] **Step 2: Commit + push**

```bash
git add README.md
git commit -m "docs: SP2 완료 표시"
git push
```

---

## Self-Review

**1. Spec 커버리지 (SP2 범위)**

| Spec 요구 | Task |
|---|---|
| LP 진입 경로 2개 (AI/md 동급) | 8 |
| AI 챗 → trip-md 생성 (Gemini) | 3, 7 |
| md 가져오기 (LLM 0원) | 5, 8 |
| 30분 sandbox + 만료 검사 | 5, 6, 9 (SP1의 `create_sandbox_trip` 사용) |
| 미리보기 대시보드 | 9 |
| 국내/국외 분기 (is_domestic, 카카오 지오코딩) | 3(isDomestic), 4, 5 |
| AI 기본법 고지 | 8, 9 |
| LLM 호출 제한 | 7 (trip당 15회) |
| 결제 CTA | 9 (스텁 — 실결제는 SP3) |

**의도적 제외 (spec 대비):** PII 마스킹(SP5로 이연, Task 7에 노트), 샘플 편집 CRUD(SP3~4), PostHog(SP6), IP 단위 제한(SP3).

**2. Placeholder 스캔** — "TBD/TODO/추후 구현" 없음. 모든 코드 완결. 스텁은 `btn-pay` alert 하나로 명시적.

**3. 타입·이름 일관성**
- `Env` 인터페이스(supa.ts) ← chat.ts/sandbox.ts/trip/[token].ts 모두 동일 import
- `create_sandbox_trip` RPC 반환 `[{ id, trip_token }]` — SP1 실측과 일치 (test-rls에서 확인됨)
- `parseTripMd`/`validateTripMd` API — 기존 대시보드 사용 방식과 동일 (`v.ok`, `v.errors`, `data.trip`, `data.places`)
- preview.html의 필드명(`start_date`, `expires_at`) — 0001 마이그레이션 컬럼명과 일치

---

## Execution Handoff

Plan 저장 위치: `innertrip/docs/plans/2026-07-17-sub-project-2-sample-lp.md`

**사용자 준비물 (개발 전·중):**
1. **Gemini API 키** — https://aistudio.google.com → Get API key (무료)
2. **카카오 REST 키** — https://developers.kakao.com → 앱 생성 → REST API 키 (무료, 즉시)
3. Task 10에서 Cloudflare Pages 프로젝트 연결 + secrets 등록 (수동 5분)

두 실행 옵션:
1. **Subagent-Driven (권장)** — task별 fresh subagent + 리뷰
2. **Inline Execution** — 이 세션에서 순차 실행, 체크포인트 리뷰
