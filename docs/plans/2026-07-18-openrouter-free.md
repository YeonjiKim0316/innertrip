# OpenRouter Free 전환 계획

**작성일**: 2026-07-18
**계기**: Gemini 무료 쿼터가 개발+베타 트래픽으로 매일 소진 (이틀간 4회)
**상태**: 사용자 확인 대기 (구현 전)

---

## 0. 팩트 (openrouter.ai 문서 실측)

| 항목 | 내용 |
|---|---|
| `openrouter/free` | 단일 모델이 아니라 **무료 모델 자동 라우터** — 매 요청 무료 모델 중 선택 |
| 기능 필터 | tool calling·structured output 지원 모델로 자동 필터 가능 |
| API | OpenAI 호환 `POST /api/v1/chat/completions`, `Authorization: Bearer sk-or-...` |
| 한도 | 분당 20건 공통. **일일: 크레딧 미구매 50건 / $10 이상 1회 구매 시 1,000건** |
| 우회 불가 | 계정·키 추가 생성해도 전역 관리라 한도 동일 |

### ⚠️ 결정적 전제

$10 미충전 상태의 일 50건은 **현재 Gemini 무료(모델당 수백 건 × 3모델)보다 적다.**
전환이 이득이 되는 조건 = **1회성 $10 충전** → 일 1,000건.
- 반복 과금 아님 (크레딧은 유료 모델 쓸 때만 소모, :free 모델은 계속 무료)
- 베타 규모(일 계산: trip 생성 30건 × 호출 2~3 + 가이드 100건 ≈ 200건/일)에 1,000건이면 여유 5배

## 1. 현재 LLM 호출 지점과 호환성

| 호출 | 용도 | OpenRouter 호환 | 비고 |
|---|---|---|---|
| `callGemini` (텍스트) | planner·budgeter·checker·optimizer·verifier 재질의·translate | ✅ 그대로 매핑 | 최대 소비처 (planner) |
| `callGeminiAgent` (도구 루프) | AI 가이드 편집 | ⚠️ 형식 변환 필요 | Gemini `functionCall` parts ↔ OpenAI `tool_calls` 어댑터. 무작위 무료 모델의 도구 호출 품질 편차 리스크 |
| `callGeminiSearch` (그라운딩) | 가이드 웹 검색 | ❌ 무료 불가 | OpenRouter 웹 검색은 유료 플러그인($4/1k). **현행 유지** (Gemini 결제 전까지 우아한 실패) |

## 2. 설계

### 2.1 프로바이더 체인 (새 lib)

`functions/lib/llm.ts` 신설 — 기존 gemini.ts의 세 함수를 감싸는 체인:

```
callText / callAgent:
  1차 OpenRouter (OPENROUTER_MODEL 고정 모델, 기본 deepseek 계열 :free)
  2차 OpenRouter (openrouter/free 라우터 — 1차가 429/5xx/빈응답일 때)
  3차 Gemini (기존 MODELS 폴백 체인 그대로)
callSearch: Gemini 그라운딩 현행 유지
```

- **모델 고정 우선 + 라우터 폴백**인 이유: `openrouter/free`는 무작위 선택이라 trip-md 형식 준수·한국어 품질 편차가 큼. 검증된 무료 모델 하나(예: `deepseek/deepseek-chat-v3-0324:free`)를 기본으로 두고, 그 모델이 막히면 라우터로.
- `OPENROUTER_API_KEY` 없으면 체인 1·2 건너뜀 → **키만 빼면 현행 Gemini 동작으로 즉시 롤백** (코드 되돌림 불필요).
- 헤더: `HTTP-Referer: https://innertrip.pages.dev`, `X-Title: InnerTrip` (OpenRouter 권장 관례).

### 2.2 형식 어댑터

- 텍스트: `{ systemInstruction, contents }` → `{ messages: [{role:'system'},...] }`. 응답 `choices[0].message.content`. temperature·max_tokens 동일 전달.
- 도구: `GeminiTool` JSON Schema는 OpenAI `tools:[{type:'function',function:{name,description,parameters}}]`와 사실상 동일 → 변환 함수 1개. 루프: `tool_calls` 배열 수신 → 실행 → `role:'tool'` 메시지로 회신 (기존 maxTurns·toolCalls 기록 로직 재사용).
- trip-md 펜스·JSON 출력 규칙은 프롬프트 기반이라 모델 무관.

### 2.3 호출부 변경 (기계적 치환)

| 파일 | 변경 |
|---|---|
| agents/planner·budgeter·checker·optimizer.ts, api/geocode-more.ts(translate), agents/verifier.ts | `callGemini` → `llm.callText` (시그니처 유지: apiKeys를 env 객체로) |
| api/guide.ts | `callGeminiAgent` → `llm.callAgent`, `callGeminiSearch`는 유지 |
| lib/supa.ts Env | `OPENROUTER_API_KEY?`, `OPENROUTER_MODEL?` 추가 |

gemini.ts는 그대로 두고 llm.ts가 import (삭제·수정 최소화 — 3차 폴백으로 계속 사용).

### 2.4 관측

- 응답에 이미 넣는 `agents` 배열처럼, PipelineResult에 `provider` 필드 추가 (openrouter-pinned / openrouter-router / gemini) — 품질 문제 추적용. chat_logs에는 저장 안 함(스키마 불변).

## 3. 리스크와 완화

| 리스크 | 완화 |
|---|---|
| 무료 모델 품질 편차 (trip-md 형식 깨짐) | 고정 모델 우선 + 파이프라인의 기존 관용성(펜스 없으면 reply만) + Gemini 3차 폴백 |
| 도구 호출 품질 (가이드 편집 오동작) | 가이드만 **Gemini 우선 / OpenRouter 폴백**으로 체인 역전 옵션 (플래그) — 구현 시 A/B 판단 |
| 분당 20건 | 현재 트래픽에서 비현실적 병목 아님. 429 시 Gemini 폴백이 흡수 |
| 무료 모델 라인업 변동 (모델 소멸) | 고정 모델 404 시 라우터 폴백이 자동 흡수 |
| 응답 지연 (무료 큐) | LP 진행 문구 이미 있음. p95 관측 후 판단 |

## 4. 구현 순서 (승인 시)

1. `lib/llm.ts` + 어댑터 + 단위 테스트 (형식 변환 순수 함수)
2. 호출부 치환 (agents 4 + guide + geocode-more)
3. `.dev.vars`에 `OPENROUTER_API_KEY` 추가 후 로컬 E2E (chat 파이프라인 + 가이드 편집)
4. Cloudflare env 추가 + 배포 + 프로덕션 실측 (provider 필드 확인)
5. README 운영 한도 절 갱신

작업량: 반나절.

## 5. 사용자 액션 (구현 전 결정·준비)

1. **$10 크레딧 1회 충전 여부 결정** — 미충전이면 전환 손해 (일 50건). 충전 전제면 진행.
2. openrouter.ai 가입 → API Key 발급 (`sk-or-...`) → `.dev.vars`와 Cloudflare에 `OPENROUTER_API_KEY` 추가
3. (선택) 고정 모델 선호 있으면 지정 — 기본 제안: `deepseek/deepseek-chat-v3-0324:free` (한국어·형식 준수 양호, 도구 호출 지원)

## 6. 대안 비교 (참고)

| 선택지 | 비용 | 일일 여유 | 웹 검색 |
|---|---|---|---|
| 현행 (Gemini 무료 3모델 폴백) | 0 | 소진 반복 (현재 고통) | ❌ |
| **OpenRouter free + $10 1회** | $10 한 번 | 1,000건 + Gemini 폴백 | ❌ (현행 유지) |
| Gemini 결제 활성화 | 월 ~수천 원 반복 | 사실상 무제한 | ✅ 그라운딩 해결 |

장기(정식 출시)에는 Gemini 결제가 정답이지만, **베타 기간 비용 0에 가깝게 버티는 목적**이면 OpenRouter+$10이 합리적 중간 단계. 둘은 배타적이지 않음 — OpenRouter를 1차로 쓰면 나중에 Gemini 결제를 켜도 폴백 비용이 줄어든다.
