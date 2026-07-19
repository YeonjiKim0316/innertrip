# 프로덕션 마이그레이션 계획 — LangGraph · FastAPI · React · LangSmith

작성: 2026-07-19. 상태: 계획(POC → 프로덕션 재설계). 목적: 현재 POC 스택을 목표 스택으로 옮기는 **점진적(스트랭글러) 마이그레이션** 로드맵.

> 전제: 지금은 **작동하는 POC**다(Cloudflare Pages + 바닐라 JS + 커스텀 에이전트 파이프라인). 마이그레이션의 목적은 "동작"이 아니라 **확장성·관측성·개발생산성**이다. 한 번에 갈아엎지 말고, 사용자에게 무중단으로 하나씩 옮긴다.

---

## 1. 현재(POC) vs 목표

| 레이어 | 현재(POC) | 목표 |
|---|---|---|
| 에이전트 | 커스텀 파이프라인(`functions/agents/*` — planner→verifier→optimizer→guide, Gemini REST 직접 호출) | **LangGraph** 상태 그래프 |
| 서버 | Cloudflare Pages Functions(TypeScript, 엣지, 서버리스) | **FastAPI**(Python) |
| 프론트 | 바닐라 HTML/JS + Tailwind CDN(`web/*.html`) | **React**(+Vite/Next) |
| 추적 | GA4(사용자) + 자체 로깅 | **LangSmith**(에이전트 실행 추적) |
| DB | Supabase(Postgres/RLS) | **Supabase 유지** |
| 지도/LLM | 카카오·구글·Gemini | 유지 |

**유지할 것**: Supabase(데이터·인증·RLS), 도메인 로직(지오코딩 검증·좌표 가드·읽기전용/편집PIN 규칙·비용 방어), 외부 API 연동 노하우. 이건 자산이니 재구현이 아니라 **이식**한다.

---

## 2. 왜 옮기나 (동기)와 트레이드오프

### 얻는 것
- **LangGraph**: 에이전트 흐름(분기·재시도·휴먼인더루프·병렬)이 그래프로 명시화 → 지금의 수작업 오케스트레이션보다 유지보수·확장 쉬움. LangSmith와 네이티브 통합.
- **FastAPI**: 파이썬 생태계(LangChain/LangGraph·데이터·ML) 접근, 타입힌트·자동 문서(OpenAPI), 테스트 성숙.
- **React**: 현재 거대한 단일 `trip.html`(상태를 수동 DOM으로 관리) → 컴포넌트·상태관리로 유지보수성↑. 접근성·재사용.
- **LangSmith**: 프롬프트·토큰·지연·실패를 추적 → 품질 회귀(오늘 겪은 가이드 회귀 같은 것)를 먼저 발견.

### 잃는 것 / 비용 (정직하게)
- **엣지·무료 서버리스 상실**: Cloudflare Workers 무료 티어(고정비 0)를 떠나 **파이썬 호스트**(Railway/Render/Fly/Cloud Run)가 필요 → **월 고정비 발생**·콜드스타트. POC의 최대 강점(자본효율)이 약해지므로, **매출/투자 확보 후**가 자연스럽다.
- **재작성 비용**: `trip.html`은 기능이 매우 많다(지도·탭·가이드·읽기전용·PWA·추억). React 재작성은 큰 작업.
- **엣지 지오코딩 예산(subrequest 50)** 제약이 사라지는 건 이득이지만, 그 제약에 맞춰 만든 최적화(배치 캐시·데드라인)는 서버에선 단순화 가능.

> 결론: **지금 당장 전면 이전은 비추천**(POC 자본효율을 유지하며 검증하는 게 먼저). 아래는 "정식 오픈·투자 후" 실행할 준비된 설계다.

---

## 3. 목표 아키텍처

```
[React SPA] ──HTTP/SSE──> [FastAPI]
                              ├─ /api/chat      → LangGraph(planner→verifier→optimizer)
                              ├─ /api/guide     → LangGraph(react agent + tools)
                              ├─ /api/trip/*    → CRUD·세션·편집PIN
                              └─ Supabase(Postgres/RLS)  ← service_role은 서버만
        LangSmith ← 모든 LangGraph 실행 트레이스
```

### 3-1. 에이전트 (LangGraph)
- **일정 생성 그래프**: `planner` → (trip-md 있으면) `verifier`(지오코딩·좌표가드) → 조건부 `optimizer` → 조건부 `budgeter/checker`. 현재 `pipeline.ts` 로직을 노드/엣지로 1:1 이식.
- **가이드 그래프**: ReAct 스타일 — 도구(add/update/delete place·budget·checklist, web_search, search_place). 읽기전용/편집PIN에 따라 **도구 노출을 조건부**로(현재 서버 로직 그대로 그래프 조건 엣지로).
- LLM: `langchain-google-genai`(Gemini) 또는 직접. 모델 폴백(429/503/404)·그라운딩 유지.
- 지오코딩·좌표가드·검색은 **순수 파이썬 유틸**로 이식(현 `geocode.ts` 규칙: 지역 반경 80km 가드·여행지명 검색어·배치캐시).

### 3-2. 서버 (FastAPI)
- 라우터: chat, guide, trip(enter/set-password/unlock-edit/set-edit-pin/update-info/[token]), data(CRUD), admin, beta-apply, manifest.
- 세션: 현재 HMAC 쿠키(역할 o/v) 방식을 파이썬으로 이식(itsdangerous 등). 편집PIN·읽기전용 규칙 유지.
- Supabase: `supabase-py` 또는 asyncpg. RLS·service_role 경계 유지.
- 레이트리밋: 현재 Supabase 카운터 → Redis 또는 유지.

### 3-3. 프론트 (React)
- 라우트: 랜딩·챗(일정생성)·미리보기·setup·gate·대시보드(trip)·admin·b2b.
- 상태: 서버 상태는 React Query, 실시간은 Supabase Realtime 구독.
- 대시보드 컴포넌트: 지도(어댑터 유지)·탭·일정카드·AI가이드·예산·추억·읽기전용/편집PIN UI.
- 디자인 토큰(비비드앰버·Pretendard) 유지, 접근성(이번에 한 ARIA/대비) 계승.

### 3-4. 추적 (LangSmith)
- LangGraph 노드 실행·LLM 호출·토큰·지연·도구호출을 자동 트레이스. `waitUntil` 대신 비동기 전송으로 사용자 지연 없게.
- 프롬프트 버전·평가셋(회귀 방지) 구성. GA4(사용자 퍼널)와 병행(역할 다름).

---

## 4. 점진적 마이그레이션 (스트랭글러)

전면 재작성 금지. 순서:

- **P0 — 준비**: Supabase 그대로 두고, FastAPI 스캐폴드 + LangSmith 연결. LangGraph로 **일정 생성 그래프만** 이식해 `/api/chat`를 새 서버에서 재현(기존과 응답 호환). 카나리로 일부 트래픽만.
- **P1 — 에이전트 이전**: 가이드 그래프 이식(`/api/guide`). 지오코딩·좌표가드·검색을 파이썬 유틸로 포팅 + 테스트 이식(현 `tests/*` → pytest). 두 백엔드를 응답 동등성으로 대조.
- **P2 — 나머지 API**: trip/data/admin/beta 등 이전. 세션·편집PIN·레이트리밋 포팅. Cloudflare Functions는 정적 프록시/리다이렉트만 남기거나 폐기.
- **P3 — 프론트 React**: 페이지 단위로 교체(랜딩→챗→대시보드 순). 기존 HTML과 병존하다 라우트별로 스위치.
- **P4 — 정리**: 구 스택 제거, 문서·CI 정비.

각 단계는 **독립 배포·롤백 가능**하게. 응답 스키마 호환을 계약(contract) 테스트로 고정.

---

## 5. 리스크 · 유의
- **비용**: 파이썬 호스트 고정비 → 정식 오픈/매출 후 실행 권장. POC 단계엔 현 서버리스 유지가 자본효율에 유리.
- **동등성 회귀**: 이식 중 미묘한 동작 차이(좌표 가드·폴백·세션) → 계약 테스트·응답 대조로 방지.
- **엣지 특성 상실**: 지연·지역성 변화. 지도/LLM 호출은 어차피 외부라 영향 제한적.
- **범위 관리**: `trip.html`의 방대한 기능을 React로 옮길 때 기능 누락 주의 — 기능 목록을 체크리스트화.
- **한 번에 하지 말 것**: P0~P4를 몇 주 간격으로. POC 검증(전환율·리텐션) 지표가 먼저.

---

## 6. 권고
1. **지금**: POC 유지로 시장 검증(전환·리텐션). 마이그레이션은 착수하지 않음.
2. **트리거**: 정식 오픈·매출·투자로 고정비를 감당할 수 있고, 확장/팀 합류로 유지보수성이 병목이 될 때 P0 시작.
3. **선(先) 이식 대상**: LangSmith 관측만은 저비용으로 먼저 붙일 수 있음(현 파이프라인에 `usageMetadata` 로깅→후에 LangSmith). 나머지는 트리거 후.

> 관련: 비용 관측 저비용 대안은 `docs/reports/2026-07-19-decisions-photo-a11y-sp7-sp8-langsmith.md` §5 참조.
