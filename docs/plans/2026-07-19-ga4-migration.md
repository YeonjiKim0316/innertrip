# GA4 마이그레이션 계획 (PostHog → Google Analytics 4)

작성: 2026-07-19. 상태: **계획 — 사장님 승인 대기**.

## 현황 진단

- 현재 분석 스택: PostHog Cloud (us.i.posthog.com), `web/ph.js` 로더 + `window.track(name, props)` 래퍼.
- **다행인 구조**: 모든 커스텀 이벤트가 `window.track()` 한 곳을 지나가고, 페이지뷰는 PostHog 자동 수집(`capture_pageview: true`)에 맡기고 있음 → **호출부 코드 수정 없이 로더만 교체하면 끝나는 구조**.
- PII 정책: 익명 id만 전송(기존 방침) — GA4에서도 동일하게 유지해야 함.

## 왜 GA4로 가는가 (전환 근거)

| 항목 | PostHog 무료 | GA4 |
|---|---|---|
| 비용 | 100만 이벤트/월 무료, 초과 시 과금·셀프호스팅 고민 | 무료(사실상 무제한, 표준 속성) |
| 마케팅 연동 | 별도 | **구글 광고·서치콘솔 직결** — 추후 마케팅 시 필수 |
| 운영 부담 | 대시보드 별도 학습 | 국내 레퍼런스·인력 풀 큼 |
| 세션 리플레이·피처플래그 | 있음 | 없음 (필요 시 PostHog 병행/재도입) |

트레이드오프: GA4는 세션 리플레이·A/B 피처플래그가 없다. 현재 그 기능을 쓰고 있지 않으므로 손실 없음. 필요해지면 그 시점에 PostHog을 "리플레이 전용"으로 병행하면 된다.

## 마이그레이션 설계

### 1단계 — GA4 속성 생성 (사장님, 10분)
1. [analytics.google.com](https://analytics.google.com) → 계정/속성 생성 (속성명 InnerTrip, 시간대 서울, 통화 KRW)
2. 데이터 스트림 → 웹 → `https://innertrip.pages.dev` (도메인 구매 후 교체) → **측정 ID(G-XXXXXXX)** 확보
3. 측정 ID를 전달 (공개 키라 채팅으로 줘도 됨)

### 2단계 — 코드 교체 (Claude, 1커밋)
- `web/ph.js` → `web/ga.js`: gtag.js 로더 + 동일 시그니처 유지
  ```js
  // GA4 로더 — GA4_ID 없으면 완전 no-op. PII 전송 금지 (익명 id만).
  if (window.ENV && window.ENV.GA4_ID) {
    const s = document.createElement('script');
    s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + window.ENV.GA4_ID;
    document.head.appendChild(s);
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { dataLayer.push(arguments); };
    gtag('js', new Date());
    gtag('config', window.ENV.GA4_ID, { anonymize_ip: true });
  }
  window.track = function (name, props) {
    try { if (window.ENV && window.ENV.GA4_ID) gtag('event', name, props || {}); } catch (e) {}
  };
  ```
- `web/config.js`: `POSTHOG_KEY` 제거, `GA4_ID` 추가 (config.example.js 동반)
- 전 페이지의 `ph.js` script 태그 → `ga.js` 교체 (grep으로 전수)
- GA4 이벤트명 규칙: 소문자·언더스코어·40자 이내 — 기존 이벤트명이 규칙을 벗어나면 이 시점에 정규화

### 3단계 — 이벤트 설계 (핵심 퍼널 우선)
GA4 표준 이벤트를 우선 활용하고, 커스텀은 최소로:

| 퍼널 단계 | 이벤트 | 파라미터 |
|---|---|---|
| 홈 진입 | `page_view` (자동) | — |
| AI 채팅 시작 | `chat_start` | — |
| 일정 생성 완료 | `trip_generated` | `places_total`, `geocoded` |
| 미리보기 생성 | `preview_created` | — |
| 베타 신청→발급 | `sign_up` (표준) | `method: 'beta'` |
| 비밀번호 설정 | `tutorial_complete` (표준) | — |
| 대시보드 재방문 | `page_view` + `session_start` (자동) | — |
| 가이드 사용 | `guide_message` | `tools_used` |
| (추후) 결제 | `purchase` (표준) | `value: 990, currency: 'KRW'` |

- 탐색 리포트에 퍼널: chat_start → trip_generated → sign_up → tutorial_complete
- **PII 금지**: 이메일·전화·트립 토큰을 파라미터로 보내지 않는다 (토큰은 URL에 있으므로 GA4 페이지 경로 수집에서 `t` 파라미터 제거 설정 필요 — 데이터 스트림 설정에서 URL 쿼리 제외 또는 page_location 가공)

### 4단계 — 검증·전환 (반나절)
1. 배포 후 GA4 DebugView로 이벤트 실시간 확인 (E2E 스크립트 재활용)
2. 1주일 병행 없이 **즉시 컷오버** (PostHog에 축적된 데이터가 아직 적어 병행 불필요 — 현재 이벤트 호출부가 사실상 pageview뿐)
3. PostHog 프로젝트는 30일 후 정리

### 개인정보 처리방침 갱신
- `privacy.html`의 제3자 제공 목록: PostHog → Google Analytics로 교체 (같은 커밋에서)

## 일정·리스크

- 총 작업량: 사장님 10분(속성 생성) + 코드 1커밋 + 검증 반나절
- 리스크: 낮음 — `window.track` 래퍼 구조 덕에 롤백도 로더 파일 1개 교체
- 선행 조건 없음 (도메인 구매 전이어도 pages.dev 스트림으로 시작, 도메인 후 스트림 URL만 수정)

## 결정 필요 사항

1. **진행 승인** — 승인 시 1단계(측정 ID 생성)부터
2. 이벤트 추가 수집 범위 — 위 표의 커스텀 이벤트(chat_start 등)를 이번에 심을지, 로더 교체만 먼저 할지 (권장: 로더 교체 + 퍼널 4종만 먼저)
