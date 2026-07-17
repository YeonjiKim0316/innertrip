# Trip Card MVP — Design Spec

**Date**: 2026-06-24
**Status**: Draft (브레인스토밍 통과, 사용자 검토 대기)
**Author**: Yeonjikim0316 (with Claude)

---

## 0. 개요

### 0.1 한 줄 컨셉
가족·그룹 여행 일정을 **AI와 대화로 만들고, 990원 결제로 발급받아, 회원가입 없이 비밀번호로 가족과 함께 쓰는 원페이지 트립 카드**.

### 0.2 핵심 가치 제안
1. **회원가입 마찰 0** — 결제자만 소셜 로그인, 가족은 비밀번호만 입력
2. **990원 충동구매 가격** — 가족 카톡 결정 즉시 결제 가능
3. **30분 만료 샘플 + 결제 전환** — AI로 만든 일정을 잃기 싫은 심리 활용
4. **여행 기간 한정** — 종료 + 30일 후 자동 삭제 → 비용 예측 가능
5. **바탕화면 PWA + 실시간 동기화** — 모바일 앱처럼, 가족이 같이 편집

### 0.3 시장 위치
- 트리플(NOL): 회원가입 필요, 모바일 앱, 부킹 커미션 모델
- Wanderlog: 무료 + 프리미엄 구독 ($5/월)
- 노션/구글시트: 셋업 어려움, 공유 마찰
- **본 서비스 차별점**: 일회성 마이크로 페이먼트, 익명 가족 공유, 30분 만료 트리거

---

## 1. 사용자 흐름

### 1.0 진입 경로 2개 (2026-07-17 승인 변경 — B2B md 승격)

LP에 동급 버튼 2개:
- **"AI로 일정 만들기"** — B2C 기본 경로 (아래 흐름)
- **"일정표 가져오기(md)"** — B2B 가이드·이미 일정 있는 사용자. trip-md 붙여넣기 → 검증 → 즉시 샘플 대시보드. **LLM 호출 없음 (원가 ~0원)**. 이후 결제·공유 흐름은 동일.

```
[LP 방문] (회원가입 X)
    ↓
[AI 챗으로 여행 정보 입력]
  "교토 4박 5일 가는데 아이 둘 데리고"
    ↓
[AI가 trip-md 자동 생성 → 샘플 trip 페이지 미리보기]
  ┌──────────────────────────────────────┐
  │ trip.is_sandbox = true               │
  │ expires_at = now() + 30 min          │
  └──────────────────────────────────────┘
    ↓
   (30분 무동작 → 삭제)
    ↓ (만족하면 결제)
[Google/카카오 소셜 로그인]
    ↓
[네이버페이 결제 990원]
    ↓ (결제 콜백 검증)
[샘플이 정식 trip으로 전환]
  ┌──────────────────────────────────────┐
  │ trip.is_sandbox = false              │
  │ expires_at = end_date + 30 days      │
  │ paid_at, payment_id 기록             │
  └──────────────────────────────────────┘
    ↓
[비밀번호 설정 + trip URL 발급]
    ↓
[가족에게 URL + 비번 카톡 공유]
    ↓
[가족이 비번으로 접속·실시간 편집·AI 가이드]
    ↓
[여행 종료 + 30일 → cron이 익명화 아카이브 후 삭제]
```

### 1.1 결제 직전 동의 사항
결제 화면에 명시 동의 체크박스 (사전 체크 X, 사용자가 직접):
- [ ] 990원 결제 동의
- [ ] 익명화된 여행 정보(목적지·장소·인원 구성)를 서비스 개선에 활용 동의 (이름·연락처·금액·메모 제외)

---

## 2. 데이터 모델 (Supabase Postgres)

### 2.1 운영 테이블

```sql
-- 결제자 본인. Supabase Auth가 관리.
-- auth.users는 Supabase 내장. 본 spec에선 public.users로 확장 가능.

trips (
  id uuid primary key,
  owner_id uuid references auth.users(id),
  title text,
  destination text,
  start_date date,
  end_date date,
  trip_token text unique not null,       -- URL slug (8자 랜덤)
  family_pw_hash text,                   -- bcrypt or Argon2
  is_sandbox boolean default true,
  expires_at timestamptz not null,       -- sandbox: now+30min, paid: end_date+30d
  paid_at timestamptz,
  payment_id text,                       -- 네이버페이 거래ID
  consent_archive boolean default false, -- 익명 아카이브 동의 여부
  created_at timestamptz default now()
);

places (
  id uuid primary key,
  trip_id uuid references trips(id) on delete cascade,
  day int,
  seq int,
  name text,
  kind text,                             -- hotel/activity/food/sight/transport/etc
  time text,
  lat double precision,
  lng double precision,
  memo text,
  created_at timestamptz default now()
);

budget (
  id uuid primary key,
  trip_id uuid references trips(id) on delete cascade,
  item text,
  amount bigint,
  memo text
);

checklist (
  id uuid primary key,
  trip_id uuid references trips(id) on delete cascade,
  text text,
  done boolean default false
);

-- AI 챗 로그 (운영 분석용)
chat_logs (
  id uuid primary key,
  trip_id uuid references trips(id) on delete cascade,
  role text,                             -- user/assistant
  content text,                          -- PII 자동 마스킹 후 저장
  created_at timestamptz default now()
);

-- 가족 입장 세션 추적
trip_sessions (
  id uuid primary key,
  trip_id uuid references trips(id) on delete cascade,
  anon_session_id text,                  -- 익명 ID
  last_seen timestamptz default now()
);
```

### 2.2 익명화 아카이브 테이블 (영구)

trip 만료 시 cron이 복사 후 원본 삭제. 추천·통계용.

```sql
archive_trips (
  id uuid primary key,
  destination text,                      -- "교토, 일본"
  start_month int,                       -- 7 (월만)
  duration_days int,
  party_size int,
  has_elderly boolean,
  has_kids boolean,
  total_budget_range text,               -- "100-200만" (구간)
  created_at_quarter text,               -- "2026Q2"
  archived_at timestamptz default now()
);

archive_places (
  id uuid primary key,
  archive_trip_id uuid references archive_trips(id) on delete cascade,
  day int,
  seq int,
  name text,
  lat double precision,
  lng double precision,
  kind text,
  time_of_day text                       -- 오전/오후/저녁
);
```

### 2.3 RLS 정책

- **trips**: SELECT는 `owner_id = auth.uid()` OR `trip_token` 매치 + 가족 비번 세션 쿠키 검증. UPDATE/DELETE는 owner만.
- **places/budget/checklist/chat_logs**: `trip_id`로 trips의 RLS 위임 (`USING (trip_id IN (SELECT id FROM trips WHERE ...))`).
- **archive_***: SELECT는 admin만, INSERT는 cron Edge Function만.
- **관리자**: `app_metadata.role = 'admin'` 인 user는 전 테이블 SELECT 허용 (UPDATE는 제한적으로).

---

## 3. 인증·결제

### 3.1 결제자 본인 인증
- **Supabase Auth + Google OAuth + 카카오 OAuth**
- 결제 직전에만 강제 (AI 챗·샘플 생성은 익명)
- 2FA는 admin role에만 강제, 일반 유저는 선택

### 3.2 가족 입장 인증
- trip URL 접속 → 비번 입력 폼
- Edge Function이 `family_pw_hash` 와 Argon2 비교
- 검증 OK → httpOnly 세션 쿠키 발급 (trip_id + expires_at)
- 쿠키 만료: trip.expires_at과 동일

### 3.3 네이버페이 결제 흐름
```
[샘플 페이지] → [결제 버튼]
   ↓
[Supabase Auth 소셜 로그인]
   ↓
[Edge Function: 결제 요청 생성]
   - 가맹점 결제ID 발급
   - 990원 + trip_id를 메타데이터로
   ↓
[네이버페이 결제창]
   ↓
[결제 완료 콜백 → Edge Function]
   - 결제 검증 (네이버페이 API)
   - trip.is_sandbox = false
   - trip.paid_at = now()
   - trip.expires_at = end_date + 30d
   - 비번 설정 페이지로 redirect
   ↓
[비번 설정 → trip URL 발급]
```

### 3.4 환불
- 관리자 화면 1클릭
- Edge Function이 네이버페이 환불 API 호출 → trip 삭제 (cascade)
- 익명 아카이브는 동의했어도 환불 시 함께 삭제

---

## 4. AI 기획자

### 4.1 모델 선택
- 1차: **Gemini 2.5 Flash** (현재 코드의 챗봇 위젯과 일치, 비용 저렴)
- 2차 백업: Claude Haiku (속도·품질 차별화 필요 시)
- 비용 통제: 무료 세션당 LLM 호출 N회 제한 (IP+쿠키 기반)

### 4.2 두 가지 사용 시나리오

**A. 결제 전 — 일정 생성기**
- 자유 텍스트 입력 → 자동 trip-md 생성 (예: "7/20-22 양양 커플 여행 일정 추천")
- 기존 `trip-md-parser.mjs` 그대로 활용
- 좌표 지오코딩: **국내 trip은 카카오 로컬 API 우선, 해외는 Google Geocoding** (2026-07-17 승인 변경 — 국내 1급 지원)
- AI 프롬프트 국내/국외 분기: 교통 표현(KTX·시외버스 vs 항공), 예산 통화, 환율 탭 표시 여부
- 국내 trip은 환율 탭 자동 숨김
- 챗 메시지 N개 이상이면 "결제하고 저장하세요" CTA 표시
- AI 기본법 고지: "AI가 생성한 일정입니다. 운영시간·가격 등은 변동될 수 있으니 확인하세요" 상시 표기

**B. 결제 후 — 여행 가이드**
- 현재 챗봇 위젯 발전형
- 페이지 컨텍스트 + 사용자 trip 데이터를 프롬프트에 주입
- "Day4 동선 알려줘", "예산 초과 줄일 방법" 같은 Q&A
- (Phase 2) 익명 아카이브 데이터 기반 추천 컨텍스트 주입

### 4.3 PII 마스킹
- 사용자 메시지 저장 전 정규식으로 이름·전화·이메일·주소 마스킹
- raw 메시지는 chat_logs에 마스킹된 채 저장

---

## 5. 실시간 동기화

### 5.1 기술
- **Supabase Realtime** (`postgres_changes` subscribe)
- 클라이언트가 trip_id 채널 구독
- places/budget/checklist의 INSERT/UPDATE/DELETE가 자동 push
- 충돌 해결: **last-write-wins** (단순)
- 편집자 표시: 익명 닉네임 + 색상 (Phase 1.5)

### 5.2 동기화 영역
- ✅ places (장소 추가·수정·삭제·순서)
- ✅ budget (예산 항목)
- ✅ checklist (체크리스트 토글)
- ❌ chat_logs (개별 세션, 동기화 불필요)

---

## 6. 만료·삭제 + 익명화 아카이브

### 6.1 만료 정책

| trip 상태 | expires_at |
|---|---|
| 샘플 (is_sandbox=true) | now() + 30분 |
| 정식 (is_sandbox=false) | end_date + 30일 |
| 만료 연장 결제 (Phase 2) | end_date + 60일 (추가 990원) |

### 6.2 cron 동작 (Supabase pg_cron + Edge Function)

매일 02:00 KST 실행:
1. `expires_at < now()` 인 trip 조회
2. 각 trip에 대해:
   - `consent_archive = true` 면 → `archive_trips` + `archive_places` 에 익명화 복사
   - 원본 trip 삭제 (cascade로 places/budget/checklist/chat_logs/sessions 같이 삭제)
3. 만료 3일 전 trip의 owner에게 알림 메일 (Phase 2: 연장 결제 유도)

### 6.3 익명화 규칙

| 원본 필드 | 아카이브 필드 | 변환 |
|---|---|---|
| `start_date` | `start_month`, `created_at_quarter` | 정확한 날짜 → 월·분기만 |
| `end_date` | `duration_days` | 종료일 → 일수 |
| `title` | 제거 | PII 위험 |
| `family_pw_hash`, `owner_id`, `payment_id` | 제거 | 식별자 |
| `places.memo`, `chat_logs.content` | 제거 | 자유 텍스트 |
| `places.name`, `places.lat/lng`, `places.kind` | 동일 | 공개 정보 |
| `budget.amount` | `total_budget_range` | 정확액 → "100~200만" 구간 |
| 가족 인원 (sessions count) | `party_size`, `has_elderly`, `has_kids` | 인원수만, 식별 X |

---

## 7. 호스팅·인프라

### 7.1 스택

| 레이어 | 서비스 |
|---|---|
| 정적 페이지 | **Cloudflare Pages** (현재 그대로) |
| 일부 Worker (CSP·결제 콜백·cron 트리거) | **Cloudflare Workers** (현재 `_worker.js` 일부 유지) |
| DB + Auth + Realtime + Edge Functions | **Supabase** (Cloudflare D1 폐기) |
| 결제 | **네이버페이 결제 API** |
| 로그·분석 | **PostHog Cloud 무료티어** (초과 시 셀프호스팅 전환) |
| Maps·Geocoding | Google Maps JS API (현재 그대로) |
| Reverse Geocoding 폴백 | BigDataCloud (현재 그대로) |
| 환율·날씨 | Frankfurter, Open-Meteo (현재 그대로) |

### 7.2 마이그레이션
- 현재 Cloudflare D1 데이터 → Supabase Postgres SQL 덤프 이전
- 기존 phuket trip 1건 → 첫 admin 계정의 trip으로 마이그레이션 (시드)
- 현재 코드 재활용: `render-helpers.mjs`, `trip-md-parser.mjs`, `edit-helpers.mjs`, dashboard UI

### 7.3 도메인
- 신규: `innertrip.kr` 또는 `tripcard.kr` (TBD: 사용자 결정 필요)
- 현재 `innertrip.pages.dev` 는 staging으로 유지

---

## 8. PWA

### 8.1 구성
- `manifest.json` (icon, name, theme_color, start_url, display: standalone)
- `service-worker.js` (오프라인 캐시: 마지막 trip 데이터 + 정적 리소스)
- 결제 직후 "홈 화면에 추가" 유도 배너 (Android Chrome) / iOS는 텍스트 안내

### 8.2 오프라인 동작
- 마지막으로 본 trip 데이터를 IndexedDB 캐시
- 오프라인 상태에선 편집 X, 읽기만
- 온라인 복귀 시 Supabase Realtime으로 자동 동기화

---

## 9. 로그·분석 (PostHog Cloud)

### 9.1 호스팅
- **PostHog Cloud 무료티어** (100만 이벤트/월) — 1인 운영 부담 최소화 (2026-07-17 승인 변경)
- 무료티어 초과 시점에 셀프호스팅(Hetzner 등) 전환 재검토

### 9.2 핵심 이벤트

**깔때기**
- `lp_visit`
- `chat_started`
- `chat_message` (sequence)
- `sample_created`
- `payment_clicked`
- `auth_completed`
- `payment_completed`
- `family_login` (가족 비번 입장)

**AI 챗 품질**
- `chat_completion_count` (trip당 메시지 수)
- `chat_regenerate` (재생성 클릭)
- `sample_abandoned` (30분 후 삭제된 샘플)

**사용 패턴**
- `place_edited` (필드별)
- `concurrent_family_users` (실시간 동시 접속자 수)
- `guide_chat_question` (Q&A 유형 분류)

**기술**
- `page_load_time`
- `api_error`
- `pwa_installed`

### 9.3 익명화
- 사용자 ID 대신 `anon_session_id` (랜덤 UUID, 쿠키 저장)
- IP 저장 X (또는 일별 솔트 해시)
- 디바이스 핑거프린트 X
- raw 로그 30일, aggregate 영구

### 9.4 활용
- **주간 리뷰** (1시간): 전환율·이탈 단계·AI 품질
- **A/B 테스트** (월 1~2회): 가격·문구·UI (PostHog Feature Flags)
- **가설 → 검증 사이클**: "AI 챗 7개 이상이면 이탈 ↑" → 프롬프트 개선
- **기능 우선순위**: 사용 ↓ 기능 제거, 자주 수정되는 필드 자동화

---

## 10. 관리자 화면 (`/admin` 자체 페이지)

### 10.1 인증
- Supabase Auth `app_metadata.role = 'admin'`
- 환경변수 화이트리스트 이메일만 admin 승인
- 2FA 강제 (TOTP)

### 10.2 화면 구성

| 메뉴 | 기능 |
|---|---|
| **대시보드** | 오늘 매출·결제 건수·환불·활성 trip·MAU·핵심 funnel 한 화면 |
| **결제** | 결제 내역 검색 (이메일·결제ID·trip_token) · 환불 1클릭 · 만료 연장 |
| **트립** | trip 조회·수정·삭제·만료 일자 조정 · AI 챗 로그 검토 (마스킹된 채) |
| **사용자** | 결제자 조회 (PII 최소: 이메일·결제 건수·가입일) · 차단 · 문의 응대 메모 |
| **운영 로그** | 시스템 장애·결제 콜백 실패·cron 실행 결과 |
| **신고** (Phase 2) | 악용·부적절 콘텐츠 신고 처리 |

### 10.3 보조 도구 (운영자 비상시)
- **Supabase Studio** — 응급 직접 SQL 접근용으로 유지 (폐기 X)
- **PostHog Dashboard** — 분석 전용 (admin 화면에 임베드 X, 별도 접근)

---

## 11. 법적 고려사항

### 11.1 개인정보처리방침 (필수 명시)
- 수집 항목: 이메일(로그인), 결제 정보(PG사 위탁), AI 챗 마스킹된 로그, 익명 행동 로그
- 수집 목적: 서비스 제공, 결제, 개선
- 보유 기간: trip 만료+30일, raw 로그 30일, 익명 aggregate 영구
- 제3자 제공: PG사, Supabase, PostHog (모두 가공자)
- 사용자 권리: 자기 데이터 다운로드·삭제 요청, 익명 아카이브 거부

### 11.2 결제 관련
- 전자상거래법: 환불 정책 명시 (여행 시작 전 환불 가능, 시작 후 불가 등)
- 부가가치세 (간이과세자 대상 검토)
- PG사 계약·정산 주기

### 11.3 14세 미만 차단
- Supabase Auth 가입 시 생년월일 확인
- 결제 가능 연령 14세 이상

### 11.4 EU 사용자 대비
- 쿠키 동의 배너 (PostHog 기본 제공)
- GDPR 관점 데이터 삭제 요청 처리

---

## 12. Sub-project 분해 (구현 순서)

| # | Sub-project | 의존 | 작업량 | 핵심 산출물 |
|---|---|---|---|---|
| **1** | 인프라 + 데이터 모델 | — | 1주 | Supabase 프로젝트 설정, 스키마 마이그레이션, RLS 정책, D1 → Postgres 데이터 이전 |
| **2** | AI 챗 → 샘플 trip + 30분 만료 + LP | 1 | 1.5주 | 랜딩 페이지, Gemini 챗 통합, sandbox trip 생성·30분 cron, 미리보기 UI |
| **3** | 소셜 로그인 + 네이버페이 + 정식 trip 전환 | 2 | 1.5주 | Google/카카오 OAuth, 결제 Edge Function, 콜백 검증, sandbox → paid 전환, 비번 설정 |
| **4** | 가족 비번 입장 + 실시간 동기화 + PWA + **환율/날씨 탭** | 3 | 1.5주 | 비번 입장 폼·세션 쿠키, Supabase Realtime 구독, manifest·service-worker, 환율 계산기 탭(30일 추이), 날씨 시간대별 탭(3h·7d) |
| **5** | 만료/삭제 cron + 익명 아카이브 + 운영 메일 | 3 | 1주 | pg_cron, 익명화 함수, archive 테이블, 만료 알림 메일 |
| **6** | 자체 /admin 풀버전 + PostHog | 1~5 | 2주 | admin 페이지(대시보드·결제·트립·사용자·운영로그), PostHog Cloud 연동, 이벤트 트래킹 |

**합계: 약 8~8.5주 풀타임 MVP** (환율/날씨 탭 포함)

각 sub-project은 별도 spec → plan → impl → 머지 사이클.

---

## 13. 미해결 사항 (사용자 결정 필요)

이 spec 승인 후 다음 결정 필요:
1. **도메인명**: innertrip.kr / tripcard.kr / 기타?
2. **PG 계약 주체**: 개인사업자 등록 필요 여부
3. **990원 가격탄력성**: 초기 출시 후 A/B로 검증할 가격 후보 (1490원? 2900원?)
4. **PostHog 호스팅 위치**: Hetzner / Cloudflare / Supabase 같은 위치
5. **카카오 OAuth 우선순위**: Phase 1에 포함 vs Phase 2 미루기 (카카오 비즈 채널 심사 시간)
6. **첫 운영자(본인) 외 admin 계정**: 화이트리스트 이메일 목록

---

## 14. 성공 지표 (Phase 1 출시 후 8주)

| 지표 | 목표 |
|---|---|
| MAU | 500+ |
| 결제 전환율 (방문 → 결제) | 1.5%+ |
| 가족 평균 입장자 수 | 2.5명+ |
| 30일 재방문율 | 30%+ |
| AI 챗 평균 메시지 수 (trip 완성까지) | 6 이하 |
| PWA 설치율 (결제자 중) | 40%+ |
| 운영비 / 결제 (LLM + Supabase + Maps) | 300원 이하 |

이 수치 미달 시 차별점 재검토 (그룹 협업 강화 or 가격 조정).

---

## 부록 D. 원페이지 대시보드 탭 구성

결제 후 사용자·가족이 보는 원페이지 트립 카드의 상단 탭. 현재 6개.

| 탭 | 아이콘 | 내용 | 데이터 소스 | 상태 |
|---|---|---|---|---|
| **일정·지도** | 🗓 | 날짜별 카드 + 지도 폴리라인 + Day 필터 | `places` (Realtime) | 기존 코드 유지 |
| **맛집** | 🍽 | `places.kind='food'` 필터링 카드 + 구글맵 링크 | `places` | 기존 코드 유지 |
| **환율** | 💱 | **환율 계산기** (양방향 입력) + 3통화 요약 + 최근 30일 추이 | Frankfurter API | **신규 (sub-project 4)** |
| **날씨** | 🌦 | **시간대별 예보** (3시간 단위 3일 + 일별 7일) + 지역별 | Open-Meteo API | **신규 (sub-project 4)** |
| **준비·안전** | 🧳 | 체크리스트 (칸반) + 안전 메모 | `checklist` (Realtime) | 기존 코드 유지 |
| **예산** | 💰 | 예산 항목 표 + 합계 | `budget` (Realtime) | 기존 코드 유지 |

### D.1 환율 탭 — 상세

**구성 요소:**
1. **환율 계산기** (상단)
   - 왼쪽 입력: 금액 + 통화 선택 (KRW/EUR/HUF/CZK 기본, 추후 확대)
   - 오른쪽 출력: 다른 통화 자동 환산 (실시간)
   - 양방향 입력 지원
2. **현재 환율 요약** (중단): 헤더와 동일한 3통화 요약 (100 단위)
3. **최근 30일 추이** (하단): Frankfurter `/YYYY-MM-DD..YYYY-MM-DD?from=EUR&to=KRW` 이용, sparkline SVG

**기본 통화 결정:**
- 헤더 우측 요약과 동일한 원칙: 1 EUR / 100 HUF / 100 CZK 기준
- 사용자가 계산기에서 다른 통화 추가 가능 (Frankfurter 지원 통화 중)

### D.2 날씨 탭 — 상세

**구성 요소:**
1. **지역 선택** (상단): 그날 숙소 지역 자동, 사용자가 다른 day 선택 가능
2. **오늘·내일·모레 3시간 단위 예보** (중단): 시간·온도·강수확률·이모지
3. **일별 7일 예보** (하단): 최저/최고 온도 + 강수량 + 이모지

**Open-Meteo 파라미터:**
```
&hourly=temperature_2m,precipitation_probability,weathercode
&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,weathercode
&forecast_days=7
```

**시간대 결정:**
- Open-Meteo `timezone=auto` 로 목적지 로컬 타임 자동
- 클라이언트에서 오전/오후/저녁 분류 (Sub-project 5 익명화 함수와 동일 규칙)

### D.3 Sub-project 4 작업량 조정

원래 1주 → **1.5주** (탭 2개 추가로 +0.5주). 총 MVP **8~8.5주**.

세부 작업 추가:
- 환율 계산기 UI + 30일 추이 sparkline (0.2주)
- 날씨 시간대별 UI + 7일 예보 (0.2주)
- 탭 네비게이션에 두 탭 추가 + 아이콘 (0.1주)

---

## 부록 A. 현재 코드 재활용 매핑

| 현재 파일 | 새 서비스에서 위치 | 변경 사항 |
|---|---|---|
| `templates/dashboard/index.html` | trip 페이지 (`/t/{token}`) | Supabase 클라이언트 통합, 비번 입장, Realtime 구독 |
| `templates/dashboard/render-helpers.mjs` | 그대로 | 변경 최소 |
| `templates/dashboard/edit-helpers.mjs` | 그대로 | 변경 최소 |
| `templates/dashboard/trip-md-parser.mjs` | AI 결과 파싱에 그대로 사용 | 변경 X |
| `artifacts/phuket/_worker.js` 일부 | Cloudflare Workers (결제 콜백·cron 트리거) | Supabase 호출로 변경 |
| Gemini 챗봇 위젯 | AI 기획자 + AI 가이드 두 모드로 분기 | 프롬프트 분기 |

---

## 부록 B. 비용 추정 (월 MAU 1000 기준)

| 항목 | 비용 |
|---|---|
| Supabase Pro | $25 ($0 무료티어로 시작 가능) |
| Cloudflare Pages·Workers | $0 (무료티어 충분) |
| Gemini API (LLM) | ~$50 (1000 MAU × 평균 10 메시지) |
| Google Maps Geocoding·Places | ~$30 (BigDataCloud 폴백으로 절감) |
| PG 수수료 (2.9% + 30원) | ~$20 (1000건 × 990원 매출 = 99만원의 ~3%) |
| 도메인·이메일 | $2 |
| PostHog Cloud 무료티어 | $0 |
| **합계** | **~$132/월** |
| 매출 (1000 × 990원) | **~$700/월** |
| 마진 | ~$570/월 (81%) |

가정: 회원 100% 결제 시점 1회. 실제 전환율 1.5% 가정하면 방문 67000 필요. 마케팅 비용 별도.

---

## 부록 C. 위험 요소

| 위험 | 대응 |
|---|---|
| AI 챗 메시지 7개 이상 가면 이탈 ↑ | 프롬프트 개선, 단계별 가이드 |
| 990원 가격 너무 낮아 가치 인식 ↓ | A/B로 1490원·2900원 테스트 |
| 가족이 비번 잊어버림 | 결제자 이메일로 재발송 |
| 만료 후 데이터 손실 불만 | 결제 시 명시 + 만료 3일 전 알림 |
| 30분 sandbox 너무 짧음 | 사용 패턴 보고 60분으로 조정 |
| 네이버페이 결제 실패율 | 토스페이먼츠 백업 옵션 (Phase 2) |
| LLM 환각 (잘못된 장소·정보) | 좌표 자동 검증, 사용자 편집 강조 |
| 트래픽 폭증 시 Maps API 비용 폭발 | Worker 캐시 적극, 디바운스 강화 |
| 14세 미만 결제 시도 | 가입 시 생년월일 + 결제 시 확인 |

---

## 다음 단계

이 spec 승인되면:
1. **Sub-project 1** (인프라 + 데이터 모델) 부터 별도 spec 작성 → plan → 구현
2. 각 sub-project 완료 후 다음으로 진행
3. Sub-project 1·2 완료 시점에 한 번 alpha 출시 (가족·지인 대상 검증)
