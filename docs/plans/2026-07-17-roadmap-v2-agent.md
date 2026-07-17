# 로드맵 v2 — 에이전트 기반 재설계

**작성일**: 2026-07-17
**계기**: SP2 배포 후 갭 5건 확인 + 에이전트 아키텍처 도입 결정
**상태**: 사용자 확인 대기

---

## 0. 현재 상태 (배포 실측)

`https://innertrip.pages.dev` — SP1·SP2 완료, `/api/health` 정상 (env 4개 + Supabase `ok`)

| 동작하는 것 | 없는 것 (이번에 채울 것) |
|---|---|
| LP 진입 2경로 (AI 챗 / md) | ① CRUD (편집 불가, 읽기 전용) |
| AI 일정 생성 → trip-md | ② 결제 (버튼이 alert 스텁) |
| 30분 sandbox + 만료 카운트다운 | ③ 비밀번호 게이트 (동행자 입장 없음) |
| 미리보기 (일정 카드·지도 핀) | ④ 지도 고도화 (폴리라인·Day 필터 없음) |
| 지오코딩 (카카오→Nominatim) | ⑤ 대시보드 내 AI 가이드 챗봇 |

---

## 1. 핵심 결정 2건

### 1.1 에이전트 파이프라인: 2단계 + 조건부 심화

`harness-practice/family-trip`의 하네스는 **Claude Code 개발 도구**다 (`TeamCreate`/`SendMessage`는 CC 런타임 기능). 프로덕션으로 옮기는 건 코드가 아니라 **역할 분리 개념**이다.

**채택 구조:**

```
[사용자 입력]
    ↓
┌─ planner ──────────────────────────┐   LLM 1회
│  역할: 일정 설계 (trip-md 생성)      │   ~10초
│  하지 말 것: 좌표 지어내기            │
└────────────────────────────────────┘
    ↓ trip-md
┌─ verifier ─────────────────────────┐   LLM 0~1회
│  역할: 실존·좌표·동선 검증           │   ~10초
│  1) 지오코딩으로 실존 확인 (LLM 0회) │
│  2) 실패한 장소만 LLM에 재질의       │
└────────────────────────────────────┘
    ↓ 검증된 trip-md
[조건부 — 사용자가 명시 요청할 때만]
┌─ budgeter ─┐  ┌─ checker ─┐        각 LLM 1회
│ 예산표 생성 │  │ 준비물·안전 │
└────────────┘  └───────────┘
```

**비용 설계:**

| 시나리오 | LLM 호출 | 원가 | 응답 |
|---|---|---|---|
| 기본 (모든 장소 지오코딩 성공) | 1회 | ~100원 | ~12초 |
| 일반 (일부 재질의) | 2회 | ~200원 | ~22초 |
| "예산도 짜줘" | 3회 | ~300원 | ~32초 |
| md 가져오기 (B2B) | 0회 | ~0원 | ~3초 |

verifier의 1차 검증은 **지오코딩 결과만 쓰므로 LLM 0회**. 좌표가 안 나온 장소가 있을 때만 LLM을 부른다 — 이게 "조건부"의 핵심이고, 원가 300원 상한을 지키는 장치다.

**하네스 대비 의도적 제외:**
- `researcher` — planner 프롬프트에 통합 (별도 호출은 비용 2배인데 품질 향상 미미)
- Task 의존 그래프·SendMessage — 순차 2단계엔 과잉
- Orchestrator 재실행 판단 — 서비스에선 사용자가 챗으로 직접 요청

### 1.2 결제·CRUD 개발 게이트

개발 기간 동안 결제 없이 전체 흐름을 테스트하려면 sandbox → paid 전환을 우회해야 한다. **위험한 기능이므로 환경변수로만 열린다.**

```
DEV_FREE_PAY=true  →  POST /api/mock-pay 활성화 (결제 없이 전환)
DEV_FREE_PAY 없음  →  404 (프로덕션 기본값)
```

⚠️ **`innertrip.pages.dev`는 이미 공개 URL이다.** 이 플래그가 켜진 동안 누구나 무료로 trip을 만들 수 있다. 개발 단계에선 의도된 것이지만, **실결제(SP7) 붙일 때 반드시 제거**한다. 플래그 제거는 SP7의 첫 task로 못박는다.

CRUD는 게이트 대상이 아니다 — paid trip의 정당한 기능이므로 mock-pay로 전환된 trip에서 그냥 동작한다.

---

## 2. 재배열된 로드맵

기존 SP3(결제)가 PG 심사 대기로 막혀 있으므로 **결제를 맨 뒤로 보내고 나머지를 앞당긴다.**

| # | Sub-project | 기간 | 상태 |
|---|---|---|---|
| 1 | 인프라 + 데이터 모델 | — | ✅ 완료 |
| 2 | LP + AI 챗/md + 30분 샘플 + 미리보기 | — | ✅ 완료 (배포됨) |
| **2.5** | **에이전트 파이프라인 (planner/verifier + 조건부)** | 1주 | 🚧 다음 |
| **3** | **전환 + 비밀번호 게이트** (mock 결제) | 1주 | |
| **4** | **대시보드: CRUD + 지도 + 챗봇 + Realtime + PWA** | 2주 | |
| 5 | 만료 cron + 익명 아카이브 + PII 마스킹 | 1주 | |
| 6 | /admin + PostHog | 2주 | |
| **7** | **실결제 (네이버페이) + DEV_FREE_PAY 제거** | 1.5주 | PG 심사 완료 후 |
| 8 | B2B 파일럿 | 1주 | |

**합계 잔여 ~9.5주.** SP7은 PG 심사(통신판매업 신고 → 가맹 심사, 2~4주)와 병렬로 진행 가능 — SP3~6 하는 동안 행정을 끝내두면 대기 시간 0.

**주요 마일스톤:**
- SP4 완료 시 → 🎯 **지인 알파**: 결제 없이 전체 흐름 사용 가능 (무료 링크 배포)
- SP7 완료 시 → 🎯 **유료 베타**: 990원 실결제

---

## 3. Sub-project 2.5 — 에이전트 파이프라인

**Goal:** 단일 Gemini 호출을 planner/verifier 2단계로 나누고, 지오코딩 기반 실존 검증을 붙여 환각을 줄인다.

**파일 구조:**
```
functions/
├── agents/
│   ├── planner.ts        # 일정 설계 프롬프트 + 호출
│   ├── verifier.ts       # 지오코딩 검증 + 실패분 LLM 재질의
│   ├── budgeter.ts       # (조건부) 예산표 생성
│   ├── checker.ts        # (조건부) 준비물·안전
│   └── pipeline.ts       # 오케스트레이션 (어느 에이전트를 부를지 판단)
├── lib/
│   ├── gemini.ts         # callGemini만 남김 (프롬프트는 agents/로 이동)
│   ├── intent.ts         # "예산도 짜줘" 같은 조건부 트리거 감지
│   └── ...
└── api/chat.ts           # pipeline.ts 호출로 교체
```

**Task 목록:**

| Task | 내용 | 검증 |
|---|---|---|
| 1 | `agents/planner.ts` — 현재 gemini.ts의 프롬프트 이동 + 역할 명확화 | 기존 테스트 통과 |
| 2 | `lib/intent.ts` — 예산/준비물 요청 감지 (키워드 + 짧은 LLM 없이 정규식) | 단위 테스트 (TDD) |
| 3 | `agents/verifier.ts` — trip-md 파싱 → 지오코딩 → 실패분만 LLM 재질의 → 보정된 md | 단위 테스트 + 실측 |
| 4 | `agents/pipeline.ts` — planner → verifier → (조건부) budgeter/checker | 통합 테스트 |
| 5 | `agents/budgeter.ts` — 일정 기반 예산표 (`## 예산` 섹션 추가) | 실측 |
| 6 | `agents/checker.ts` — 준비물·안전 (`## 준비물`, `## 안전·메모`) | 실측 |
| 7 | `api/chat.ts` 교체 + 진행 상태 응답 (`{ stage: 'verifying' }`) | E2E |
| 8 | LP에 파이프라인 진행 표시 ("일정 설계 중… → 장소 확인 중…") | 브라우저 |
| 9 | 배포 + 실측 (양양 커플 여행으로 before/after 비교) | 프로덕션 |

**verifier 상세 (핵심):**

```
입력: planner가 만든 trip-md
1. parseTripMd → places[]
2. 좌표 없는 곳 전부 지오코딩 (카카오/Nominatim, 병렬)
3. 성공 → 좌표 채움
4. 실패한 장소만 모아서 LLM 1회 재질의:
   "다음 장소들을 못 찾았습니다: [X, Y]. 이 지역에 실존하는
    비슷한 장소로 교체하거나, 확실하지 않으면 일반 표현으로 바꿔주세요."
5. 교체된 장소 재지오코딩
6. 여전히 실패 → memo에 "위치 미확인" 표시 (삭제하지 않음 — 사용자 판단)
출력: 검증된 trip-md + 검증 리포트 (몇 개 확인/교체/미확인)
```

**하네스에서 가져온 규칙** (agent 파일의 "하지 말아야 할 일" 패턴):
- planner: 좌표를 지어내지 않는다 (모르면 빈칸)
- verifier: 못 찾은 장소를 조용히 삭제하지 않는다 (사용자에게 표시)
- budgeter: 일정에 없는 항목을 만들지 않는다
- checker: 안전 위험을 "괜찮음"으로 넘기지 않는다

---

## 4. Sub-project 3 — 전환 + 비밀번호 게이트

**Goal:** 샘플 → 정식 trip 전환과 동행자 비밀번호 입장을 완성한다. 결제는 mock.

**흐름:**
```
[미리보기] → [990원 결제하기] 클릭
    ↓
POST /api/mock-pay { token }        ← DEV_FREE_PAY=true 일 때만
    ↓ (SP7에서 네이버페이 콜백으로 교체)
trip.is_sandbox = false
trip.expires_at = end_date + 30일
    ↓
[비밀번호 설정 화면]                 ← "대시보드 컨펌 후"
    ↓ POST /api/trip/set-password
[완료: URL + 비번 안내 + 복사 버튼]
    ↓
동행자가 /t/{token} 접속
    ↓
[비밀번호 입력 화면] ← 초기 접근
    ↓ POST /api/trip/enter { token, pw }
verify_family_pw (SP1의 bcrypt 함수)
    ↓ httpOnly 쿠키 발급 (trip_id + 만료)
[대시보드]
```

**Task 목록:**

| Task | 내용 |
|---|---|
| 1 | `POST /api/mock-pay` — DEV_FREE_PAY 게이트 + sandbox→paid 전환 |
| 2 | `POST /api/trip/set-password` — hash_family_pw RPC 호출 |
| 3 | `web/setup.html` — 비번 설정 + URL 안내 (카톡 공유 문구 복사) |
| 4 | `POST /api/trip/enter` — verify_family_pw + httpOnly 쿠키 |
| 5 | `lib/session.ts` — 쿠키 서명·검증 (HMAC, SECRET 환경변수) |
| 6 | `web/gate.html` — 비밀번호 입력 화면 (오입력 5회 제한) |
| 7 | `functions/t/[token].ts` — 쿠키 있으면 대시보드, 없으면 gate로 |
| 8 | 배포 + E2E (샘플 → mock결제 → 비번설정 → 다른 브라우저로 입장) |

**보안 주의:**
- 쿠키는 httpOnly + Secure + SameSite=Lax, 서명 필수 (변조 방지)
- 비번 오입력 제한 (trip당 5회 실패 시 10분 잠금 — `trip_sessions` 활용)
- 비번은 서버에만 (bcrypt 해시, SP1에 이미 구축됨)

---

## 5. Sub-project 4 — 대시보드 완성

**Goal:** 기존 `harness-practice/family-trip/templates/dashboard/index.html`을 이 서비스 구조로 이식 + Realtime.

**재활용 (검증된 코드):**

| 기존 자산 | 이식 방식 |
|---|---|
| `index.html` 대시보드 UI 전체 | `web/dashboard.html`로. amber/brown 팔레트·큰 글씨 유지 |
| `render-helpers.mjs` | 그대로 |
| `edit-helpers.mjs` | 그대로 (CRUD 폼 → payload) |
| 지도 (Day 색상 핀·번호·폴리라인·zoom14 중심) | 그대로 |
| 환율/날씨 탭 | 그대로 (국내 trip은 환율 탭 숨김) |
| Gemini 챗봇 위젯 | 프록시 URL만 `/api/guide`로 교체 |

**Task 목록:**

| Task | 내용 |
|---|---|
| 1 | `web/dashboard.html` — 기존 index.html 이식, API 경로 교체 |
| 2 | CRUD API 4종: `POST /api/places`, `/api/places/update`, `/api/places/delete`, budget/checklist 동일 |
| 3 | 쿠키 세션 검증 미들웨어 (`functions/_middleware.ts`) — 모든 CRUD API 보호 |
| 4 | `POST /api/guide` — 대시보드 AI 가이드 (trip 데이터 컨텍스트 주입) |
| 5 | Supabase Realtime 구독 — places/budget/checklist 변경 push |
| 6 | 지도: Day 필터 + 폴리라인 + 최적 중심 (기존 코드 이식) |
| 7 | 환율 탭 (계산기 + 3통화 + 30일 추이) — 국내면 숨김 |
| 8 | 날씨 탭 (3시간 단위 3일 + 일별 7일, Day별 지역) |
| 9 | PWA: manifest.json + service-worker (오프라인 읽기) |
| 10 | 배포 + E2E (2개 브라우저로 동시 편집 확인) |

**AI 가이드 챗봇 (⑤번 요청):**
- LP의 planner와 **다른 에이전트**: 일정을 만드는 게 아니라 이미 만들어진 일정을 안내
- 프롬프트: trip 데이터(장소·시간·예산) + 페이지 컨텍스트 주입
- "Day 2 동선 알려줘", "근처 편의점?", "예산 얼마 남았어?"
- 호출 제한: paid trip은 하루 30회 (sandbox와 별도)

---

## 6. 확인 필요 사항

1. **DEV_FREE_PAY 공개 노출 동의** — 개발 중 innertrip.pages.dev에서 누구나 무료로 trip 생성 가능해집니다. 괜찮으신가요? (대안: Cloudflare Access로 개발 중 IP/이메일 제한)
2. **SP2.5를 지금 할지, SP3(비번+CRUD)부터 할지** — 로드맵은 2.5 먼저지만, "동작하는 걸 먼저 보고 싶다"면 SP3→SP4→SP2.5 순서도 가능. 단 그러면 AI 품질 문제(폐업 식당 등)를 안은 채 알파를 돌리게 됩니다.
3. **통신판매업 신고 진행 상황** — SP7 시작 시점을 잡으려면 필요합니다.

---

## 부록: 하네스와의 대응 관계

| family-trip 하네스 | InnerTrip 서비스 | 비고 |
|---|---|---|
| `family-trip-orchestrator` SKILL | `agents/pipeline.ts` | 실행 모드 판단 → 조건부 호출로 축소 |
| `trip-researcher` agent | planner 프롬프트에 통합 | 비용 |
| `itinerary-planner` agent | `agents/planner.ts` | 1:1 대응 |
| `budget-planner` agent | `agents/budgeter.ts` (조건부) | 1:1 대응 |
| `prep-safety-checker` agent | `agents/checker.ts` (조건부) | 1:1 대응 |
| (없음) | `agents/verifier.ts` | **신규** — 하네스엔 없던 환각 방지 계층 |
| `trip-dashboard-builder` SKILL | `web/dashboard.html` (정적) | 매번 생성이 아니라 데이터 주입 |
| `trip-md-converter` SKILL | LP의 md 가져오기 경로 | 사용자가 직접 붙여넣기 |
| `artifacts/*.md` 파일 산출물 | Supabase 테이블 | 파일 → DB |
| Task 의존 그래프 | 순차 호출 | 2단계엔 과잉 |
