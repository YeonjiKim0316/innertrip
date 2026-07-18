# InnerTrip — Trip Card

가족·그룹 여행 일정을 AI와 대화로 만들고, 990원 결제로 발급받아, 회원가입 없이 비밀번호로 가족과 함께 쓰는 원페이지 트립 카드.

## 핵심 컨셉

- **회원가입 마찰 0** — 결제자만 소셜 로그인, 가족은 비번만
- **990원 충동구매** — 가족 카톡 결정 즉시 결제
- **30분 만료 샘플 + 결제 전환** — AI로 만든 일정을 잃기 싫은 심리
- **여행 기간 한정** — 종료 + 30일 후 자동 삭제
- **바탕화면 PWA + 실시간 동기화** — 가족이 같이 편집

## 구조

```
innertrip/
├── docs/
│   ├── specs/       # 디자인 문서 (브레인스토밍 결과)
│   └── plans/       # 구현 계획 (writing-plans 산출물)
└── (향후 코드 폴더: web/, supabase/, workers/ ...)
```

## 문서

- [Trip Card MVP Design Spec](docs/specs/2026-06-24-trip-card-mvp-design.md) — 전체 비전·아키텍처·sub-project 분해

## Sub-project 구현 순서 (총 8주)

1. 인프라 + 데이터 모델 (Supabase, RLS) — 1주
2. AI 챗 → 샘플 trip + 30분 만료 + LP — 1.5주
3. 소셜 로그인 + 네이버페이 + 정식 trip 전환 — 1.5주
4. 가족 비번 입장 + 실시간 동기화 + PWA — 1주
5. 만료/삭제 cron + 익명 아카이브 — 1주
6. 자체 /admin 풀버전 + PostHog — 2주

각 sub-project: spec → plan → impl → 머지 사이클.

## 기술 스택

- **Frontend**: Cloudflare Pages (정적) + PWA
- **DB / Auth / Realtime**: Supabase Postgres
- **Edge Functions**: Supabase + Cloudflare Workers (혼합)
- **결제**: 네이버페이 결제 API
- **AI**: Gemini 3.5 Flash → 2.0-flash → 3.1-flash-lite (429/503 자동 폴백)
  - 생성 파이프라인: planner → verifier(지오코딩 실존 검증) → optimizer(동선 최적화, 조건부) → budgeter/checker(요청 시)
  - AI 가이드: function calling 에이전트 — 일정 Q&A + 페이지 편집(도구 9종) + 웹 검색(구글 그라운딩)
- **지오코딩**: 카카오 로컬(국내) → Nominatim 폴백 · invocation당 fetch 예산 상한(Workers 무료 50 subrequest 대응)
- **지도**: 국내=카카오맵 JS / 해외=Google Maps (map-adapter.mjs 분기) · 외부 링크도 동일 분기
- **로그·분석**: PostHog Cloud 무료티어

## Setup (개발자용)

1. Supabase Cloud 프로젝트 생성 (region: Seoul)
2. `cd scripts && npm install`
3. `scripts/.env` 작성 — `PROJECT_URL`, `ANON`, `SERVICE_ROLE`, `SUPABASE_DB_URL`(Session pooler 연결 문자열)
4. `npm run migrate` — 마이그레이션 적용 (`supabase/migrations/*.sql`, `_migrations` 테이블로 추적)
5. `npm run verify:schema` — 테이블 8개 + 헬퍼 함수 검증
6. `npm run test:rls` — RLS 격리 시나리오 5개 통과 확인

## 현재 단계

배포: https://innertrip.pages.dev (로드맵 v2: `docs/plans/2026-07-17-roadmap-v2-agent.md`)

- ✅ **SP1**: 인프라 + 데이터 모델 (Supabase 서울, 마이그레이션 6개, RLS 통과 — 2026-07-17)
- ✅ **SP2**: LP + AI 챗/md 입력 + 30분 샘플 + 미리보기 (배포 — 2026-07-17)
- ✅ **SP2.5**: 에이전트 파이프라인 — planner/verifier + 조건부 budgeter/checker
  (카카오 로컬 지오코딩: 양양 12/12 좌표 확보, verifier LLM 0회, 13초)
- ✅ **SP3**: mock 결제(DEV_FREE_PAY) + 비밀번호 게이트 — 프로덕션 E2E 통과
- ✅ **SP4**: 풀 대시보드 — CRUD·지도(폴리라인·Day필터)·AI 가이드·환율/날씨 탭·5초 폴링·PWA
  (Gemini 429 시 2.0-flash → 3.1-flash-lite 폴백)
- ✅ **SP5**: 만료 purge cron(매시) + 익명 아카이브 + PII 마스킹 — 실측 28건 정리·아카이브 검증
- ✅ **SP5.5** (알파 피드백 반영, 2026-07-17):
  - 지도: 국내=카카오맵/해외=구글 분기 (렌더링 + 외부 링크 모두), SW 캐시 network-first 전환
  - AI 가이드 에이전트화: "체크리스트에 선글라스 추가해줘" → 실제 편집 (프로덕션 검증)
  - 장소 검색창 (카카오→Nominatim 폴백) + "위치 미확인 · 찾기" 원클릭 좌표 보정
  - LP: 채팅 내 일정표 표 렌더, 대화 유지 "다시 만들기", 결제 후 비번 설정·공유
  - optimizer: 일별 동선이 그리디 최적보다 25%+ 낭비일 때만 LLM 재배열
- ✅ **SP6**: /admin (Supabase Auth role=admin, 지표 6종, trip 검색·연장·삭제·즉시 정리)
  + PostHog funnel (chat→sample→pay→password→family_login, edit/guide 사용 이벤트)
- 🚧 **SP8** (일부 선행, 2026-07-18): B2B 원페이지(/b2b.html — trip-md 가이드·예시 복사·파일럿 무료)
  + 법무 문서 v1 (/privacy.html, /terms.html — 알파 배포 전 필수분)
- ⏳ SP7(실결제 + DEV_FREE_PAY 제거 + mock-pay 삭제 — 통신판매업 신고·PG 심사 선행)
- ⏳ SP8 잔여: 도메인 구매·Resend 인증(발급 메일 완전 자동화 + 커스텀 도메인), B2B 파일럿 팀 모집·온보딩 실전, 팀 단가 청구(수동 계산서)

**지금 상태 = 베타 배포 중** — 인앱 신청(연락처 모달) → Resend 관리자 메일 알림 → /admin 수동 발급 (2026-07-18).
결제(SP7)는 PG 심사 후 이 게이트를 대체한다.

### 알려진 운영 한도 (무료 티어)
- Gemini: 결제 활성화됨 (기본 2.5-flash-lite, 웹 검색 그라운딩 포함 전 기능 가동)
- 카카오 REST 일일 쿼터: 소진 시 지오코딩·검색이 Nominatim 폴백 (국내 상호 품질 저하)
- Workers 무료: invocation당 subrequest 50개 — GeoBudget으로 상한 관리
