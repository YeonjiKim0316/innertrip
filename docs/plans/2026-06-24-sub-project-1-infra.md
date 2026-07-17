# Sub-project 1: 인프라 + 데이터 모델 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Supabase Postgres 위에 InnerTrip Trip Card MVP의 전체 데이터 모델·RLS·헬퍼 함수를 세우고, RLS가 실제로 격리를 강제하는지 통합 테스트로 검증한다.

**Architecture:** Supabase Cloud 프로젝트를 만들고, 순서 있는 SQL 마이그레이션 파일 6개로 스키마·RLS·헬퍼를 정의한다. 로컬에서 `supabase db push`로 클라우드에 적용하고, TypeScript(tsx) 스크립트로 RLS 정책과 헬퍼 함수를 통합 테스트한다. 프론트엔드나 결제·AI 로직은 다루지 않는다.

**Tech Stack:**
- Supabase Cloud (Postgres 15 + Auth + Realtime)
- Supabase CLI (`supabase`)
- pgcrypto (UUID·Argon2)
- TypeScript + tsx (RLS 통합 테스트)
- `@supabase/supabase-js` v2

---

## File Structure

```
innertrip/
├── supabase/
│   ├── config.toml                          # Supabase local 설정 (project_id)
│   └── migrations/
│       ├── 0001_core_schema.sql             # trips, places, budget, checklist
│       ├── 0002_chat_logs.sql               # AI 챗 로그
│       ├── 0003_trip_sessions.sql           # 가족 세션 추적
│       ├── 0004_archive_tables.sql          # 익명 아카이브
│       ├── 0005_helper_functions.sql        # trip_token 생성, family_pw 검증, 익명화
│       └── 0006_rls_policies.sql            # RLS 정책 전체
├── scripts/
│   ├── package.json                         # tsx, dotenv, @supabase/supabase-js
│   ├── tsconfig.json
│   ├── .env.example                         # SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE
│   ├── test-rls.ts                          # RLS 통합 테스트 (assert 기반)
│   └── verify-schema.ts                     # 마이그레이션 후 테이블 존재 검증
└── docs/plans/2026-06-24-sub-project-1-infra.md
```

**책임 분리:**
- `supabase/migrations/*.sql` — DB 스키마의 단일 진실. 순서 있고 idempotent.
- `scripts/*.ts` — 검증·시드. 프로덕션 코드 아님.
- 프론트/Edge Function은 sub-project 2 이후.

---

## Task 1: Supabase 프로젝트 셋업 + CLI 초기화

**Files:**
- Create: `innertrip/supabase/config.toml`
- Create: `innertrip/scripts/.env.example`
- Modify: `innertrip/README.md` (setup 섹션 추가)

- [ ] **Step 1: Supabase Cloud 프로젝트 생성 (수동)**

브라우저에서:
1. https://supabase.com → New Project
2. Name: `innertrip-mvp`
3. Region: `Northeast Asia (Seoul)` — 한국 사용자 latency
4. DB Password: 강력한 비번 생성 → 안전한 곳 저장 (1Password 등)
5. Free tier 선택

프로젝트 생성 후 `Settings > API`에서 다음 값 복사·저장:
- `Project URL`  → `SUPABASE_URL`
- `anon public key` → `SUPABASE_ANON_KEY`
- `service_role secret` → `SUPABASE_SERVICE_ROLE` (절대 클라이언트에 노출 X)

- [ ] **Step 2: Supabase CLI 설치**

Run:
```bash
npm install -g supabase
supabase --version
```
Expected: `2.x.x` (2024년 이후 버전)

- [ ] **Step 3: CLI에 프로젝트 링크**

Run (innertrip/ 디렉토리에서):
```bash
supabase login          # 브라우저 인증
supabase init           # supabase/ 디렉토리 생성
supabase link --project-ref <PROJECT_REF>   # Cloud 프로젝트와 연결
```

PROJECT_REF는 대시보드 URL의 `https://supabase.com/dashboard/project/<PROJECT_REF>` 부분.

Expected: `supabase/config.toml` 파일 생성, `Finished supabase link.` 출력.

- [ ] **Step 4: .env.example 작성**

Create `innertrip/scripts/.env.example`:
```
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_ANON_KEY=eyJ...
SUPABASE_SERVICE_ROLE=eyJ...
```

로컬에서 실제 값이 들어간 `.env`는 `.gitignore`에 이미 등록됨.

- [ ] **Step 5: README.md에 setup 섹션 추가**

Modify `innertrip/README.md`, `## 현재 단계` 위에 삽입:
```markdown
## Setup (개발자용)

1. Supabase Cloud 프로젝트 생성 (region: Seoul)
2. `npm install -g supabase`
3. `cd innertrip && supabase login && supabase link --project-ref <REF>`
4. `cp scripts/.env.example scripts/.env` 후 실제 키 채우기
5. `supabase db push` (마이그레이션 적용)
6. `cd scripts && npm install && npx tsx test-rls.ts` (RLS 검증)
```

- [ ] **Step 6: Commit**

```bash
git add innertrip/supabase/config.toml innertrip/scripts/.env.example innertrip/README.md
git commit -m "chore(infra): Supabase 프로젝트 초기화 + CLI 링크"
```

---

## Task 2: Migration 0001 — 코어 스키마 (trips, places, budget, checklist)

**Files:**
- Create: `innertrip/supabase/migrations/0001_core_schema.sql`

- [ ] **Step 1: 마이그레이션 파일 작성**

Create `innertrip/supabase/migrations/0001_core_schema.sql`:
```sql
-- Enable extensions
create extension if not exists "pgcrypto";  -- gen_random_uuid, crypt

-- trips: 결제자 소유 trip. sandbox와 paid를 같은 테이블에서 관리.
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,  -- null 허용 (sandbox 익명)
  title text not null default '',
  destination text not null default '',
  start_date date,
  end_date date,
  trip_token text unique not null,             -- URL slug 8자
  family_pw_hash text,                          -- crypt(pw, gen_salt('bf', 8))
  is_sandbox boolean not null default true,
  expires_at timestamptz not null,             -- sandbox: now+30min, paid: end_date+30d
  paid_at timestamptz,
  payment_id text,
  consent_archive boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index trips_expires_at_idx on public.trips(expires_at);
create index trips_owner_id_idx on public.trips(owner_id);

-- places
create table public.places (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  day int,
  seq int,
  name text not null,
  kind text check (kind in ('hotel','activity','food','sight','transport','etc')),
  time text,
  lat double precision,
  lng double precision,
  memo text,
  created_at timestamptz not null default now()
);
create index places_trip_id_idx on public.places(trip_id);

-- budget
create table public.budget (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  item text not null,
  amount bigint not null default 0,
  memo text
);
create index budget_trip_id_idx on public.budget(trip_id);

-- checklist
create table public.checklist (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  text text not null,
  done boolean not null default false
);
create index checklist_trip_id_idx on public.checklist(trip_id);

-- updated_at trigger for trips
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger trips_updated_at
  before update on public.trips
  for each row execute function public.set_updated_at();
```

- [ ] **Step 2: 마이그레이션 적용**

Run (innertrip/ 디렉토리에서):
```bash
supabase db push
```
Expected: `Applying migration 0001_core_schema.sql...` 후 성공 메시지.

- [ ] **Step 3: Supabase Studio에서 스키마 확인**

브라우저에서 `Settings > Table Editor` 접속 후 다음 4개 테이블이 보이는지 확인:
- `public.trips`
- `public.places`
- `public.budget`
- `public.checklist`

각 테이블 클릭 시 컬럼 목록이 SQL과 일치해야 함.

- [ ] **Step 4: 검증 쿼리 실행**

Supabase Studio > SQL Editor에서:
```sql
select table_name, column_name, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name in ('trips','places','budget','checklist')
order by table_name, ordinal_position;
```
Expected: 4개 테이블의 모든 컬럼이 SQL 정의와 일치. `trips`의 `trip_token`이 `text NOT NULL`인지 확인.

- [ ] **Step 5: Commit**

```bash
git add innertrip/supabase/migrations/0001_core_schema.sql
git commit -m "feat(db): 코어 스키마 (trips, places, budget, checklist)"
```

---

## Task 3: Migration 0002 — chat_logs 테이블

**Files:**
- Create: `innertrip/supabase/migrations/0002_chat_logs.sql`

- [ ] **Step 1: 마이그레이션 파일 작성**

Create `innertrip/supabase/migrations/0002_chat_logs.sql`:
```sql
create table public.chat_logs (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  content text not null,          -- PII 마스킹된 채로 저장
  token_count int,                -- LLM 비용 추적
  created_at timestamptz not null default now()
);
create index chat_logs_trip_id_idx on public.chat_logs(trip_id, created_at);
```

- [ ] **Step 2: 적용**

Run:
```bash
supabase db push
```
Expected: `Applying migration 0002_chat_logs.sql...` 성공.

- [ ] **Step 3: 검증**

Supabase Studio > SQL Editor:
```sql
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'chat_logs'
order by ordinal_position;
```
Expected: `id, trip_id, role, content, token_count, created_at` 6개 컬럼.

- [ ] **Step 4: Commit**

```bash
git add innertrip/supabase/migrations/0002_chat_logs.sql
git commit -m "feat(db): chat_logs 테이블 (AI 챗 로그, PII 마스킹된 채 저장)"
```

---

## Task 4: Migration 0003 — trip_sessions 테이블

**Files:**
- Create: `innertrip/supabase/migrations/0003_trip_sessions.sql`

- [ ] **Step 1: 마이그레이션 파일 작성**

Create `innertrip/supabase/migrations/0003_trip_sessions.sql`:
```sql
-- 가족이 비번으로 입장한 익명 세션 추적
create table public.trip_sessions (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  anon_session_id text not null,    -- 클라이언트가 발급한 랜덤 UUID (쿠키)
  nickname text,                    -- 선택: 가족이 입력한 닉네임
  last_seen timestamptz not null default now()
);
create index trip_sessions_trip_id_idx on public.trip_sessions(trip_id);
create unique index trip_sessions_unique_idx on public.trip_sessions(trip_id, anon_session_id);
```

- [ ] **Step 2: 적용**

Run:
```bash
supabase db push
```
Expected: 성공.

- [ ] **Step 3: 검증**

Supabase Studio > SQL Editor:
```sql
select indexname from pg_indexes
where schemaname = 'public' and tablename = 'trip_sessions';
```
Expected: `trip_sessions_pkey`, `trip_sessions_trip_id_idx`, `trip_sessions_unique_idx` 3개.

- [ ] **Step 4: Commit**

```bash
git add innertrip/supabase/migrations/0003_trip_sessions.sql
git commit -m "feat(db): trip_sessions 테이블 (익명 가족 입장 추적)"
```

---

## Task 5: Migration 0004 — 익명 아카이브 테이블

**Files:**
- Create: `innertrip/supabase/migrations/0004_archive_tables.sql`

- [ ] **Step 1: 마이그레이션 파일 작성**

Create `innertrip/supabase/migrations/0004_archive_tables.sql`:
```sql
-- trip 만료 시 익명화되어 저장. 영구 보관. 추천·통계용.
create table public.archive_trips (
  id uuid primary key default gen_random_uuid(),
  destination text not null,
  start_month int check (start_month between 1 and 12),
  duration_days int,
  party_size int,
  has_elderly boolean,
  has_kids boolean,
  total_budget_range text,           -- "0-50만","50-100만","100-200만","200-500만","500만+"
  created_at_quarter text,           -- "2026Q2"
  archived_at timestamptz not null default now()
);
create index archive_trips_destination_idx on public.archive_trips(destination);

create table public.archive_places (
  id uuid primary key default gen_random_uuid(),
  archive_trip_id uuid not null references public.archive_trips(id) on delete cascade,
  day int,
  seq int,
  name text not null,
  lat double precision,
  lng double precision,
  kind text,
  time_of_day text check (time_of_day in ('morning','afternoon','evening','night',null))
);
create index archive_places_archive_trip_id_idx on public.archive_places(archive_trip_id);
create index archive_places_name_idx on public.archive_places(name);
```

- [ ] **Step 2: 적용**

Run:
```bash
supabase db push
```
Expected: 성공.

- [ ] **Step 3: 검증**

Supabase Studio > SQL Editor:
```sql
select table_name from information_schema.tables
where table_schema = 'public' and table_name like 'archive_%';
```
Expected: `archive_trips`, `archive_places` 2개.

- [ ] **Step 4: Commit**

```bash
git add innertrip/supabase/migrations/0004_archive_tables.sql
git commit -m "feat(db): 익명 아카이브 테이블 (archive_trips, archive_places)"
```

---

## Task 6: Migration 0005 — 헬퍼 함수

**Files:**
- Create: `innertrip/supabase/migrations/0005_helper_functions.sql`

- [ ] **Step 1: 마이그레이션 파일 작성**

Create `innertrip/supabase/migrations/0005_helper_functions.sql`:
```sql
-- trip_token 생성: 8자 URL-safe base36 랜덤
create or replace function public.generate_trip_token()
returns text language plpgsql as $$
declare
  chars text := 'abcdefghijklmnopqrstuvwxyz0123456789';
  result text := '';
  i int;
begin
  for i in 1..8 loop
    result := result || substr(chars, 1 + floor(random() * length(chars))::int, 1);
  end loop;
  return result;
end $$;

-- family_pw 해시 (bcrypt via pgcrypto)
create or replace function public.hash_family_pw(pw text)
returns text language sql as $$
  select crypt(pw, gen_salt('bf', 8));
$$;

-- family_pw 검증
create or replace function public.verify_family_pw(pw text, hash text)
returns boolean language sql as $$
  select hash = crypt(pw, hash);
$$;

-- sandbox trip 생성 (익명, owner_id null)
create or replace function public.create_sandbox_trip()
returns table (id uuid, trip_token text) language plpgsql as $$
declare
  new_token text;
  new_id uuid;
begin
  -- 유일 토큰 확보 (충돌 시 재시도)
  loop
    new_token := public.generate_trip_token();
    exit when not exists (select 1 from public.trips where trip_token = new_token);
  end loop;

  insert into public.trips (trip_token, expires_at, is_sandbox)
  values (new_token, now() + interval '30 minutes', true)
  returning trips.id into new_id;

  return query select new_id, new_token;
end $$;

-- 익명화 함수: trip 하나를 archive_trips + archive_places로 복사
create or replace function public.archive_trip(_trip_id uuid)
returns uuid language plpgsql as $$
declare
  _archive_id uuid;
  _trip record;
  _party_size int;
  _has_elderly boolean;
  _has_kids boolean;
  _budget_total bigint;
  _budget_range text;
begin
  select * into _trip from public.trips where id = _trip_id;
  if not found or not _trip.consent_archive then
    return null;
  end if;

  -- 가족 인원 = trip_sessions distinct count
  select count(distinct anon_session_id) into _party_size
  from public.trip_sessions where trip_id = _trip_id;
  _party_size := coalesce(_party_size, 1);

  -- 노약자/아이 여부는 places.memo 텍스트로 추정 X (PII 위험). 일단 false.
  _has_elderly := false;
  _has_kids := false;

  -- 예산 총액 → 구간
  select coalesce(sum(amount), 0) into _budget_total from public.budget where trip_id = _trip_id;
  _budget_range := case
    when _budget_total < 500000 then '0-50만'
    when _budget_total < 1000000 then '50-100만'
    when _budget_total < 2000000 then '100-200만'
    when _budget_total < 5000000 then '200-500만'
    else '500만+'
  end;

  insert into public.archive_trips (
    destination, start_month, duration_days, party_size,
    has_elderly, has_kids, total_budget_range, created_at_quarter
  ) values (
    _trip.destination,
    extract(month from _trip.start_date)::int,
    case when _trip.start_date is not null and _trip.end_date is not null
      then (_trip.end_date - _trip.start_date + 1) else null end,
    _party_size,
    _has_elderly,
    _has_kids,
    _budget_range,
    'Q' || extract(quarter from _trip.created_at)::text || '-' || extract(year from _trip.created_at)::text
  ) returning id into _archive_id;

  insert into public.archive_places (archive_trip_id, day, seq, name, lat, lng, kind, time_of_day)
  select _archive_id, day, seq, name, lat, lng, kind,
    case
      when time ~ '^0?[5-9]:|1[01]:' then 'morning'
      when time ~ '^1[2-6]:' then 'afternoon'
      when time ~ '^1[7-9]:|20:' then 'evening'
      when time ~ '^2[1-3]:|0?[0-4]:' then 'night'
      else null
    end
  from public.places where trip_id = _trip_id;

  return _archive_id;
end $$;
```

- [ ] **Step 2: 적용**

Run:
```bash
supabase db push
```
Expected: 성공.

- [ ] **Step 3: 함수 존재 확인**

Supabase Studio > SQL Editor:
```sql
select proname from pg_proc
where pronamespace = 'public'::regnamespace
  and proname in ('generate_trip_token','hash_family_pw','verify_family_pw','create_sandbox_trip','archive_trip')
order by proname;
```
Expected: 5개 함수 모두 출력.

- [ ] **Step 4: 기본 동작 스모크 테스트**

Supabase Studio > SQL Editor:
```sql
-- token 생성 3번, 서로 다른지
select public.generate_trip_token() as t1,
       public.generate_trip_token() as t2,
       public.generate_trip_token() as t3;

-- pw 해시·검증
select public.verify_family_pw('mypw123', public.hash_family_pw('mypw123')) as should_true,
       public.verify_family_pw('wrong', public.hash_family_pw('mypw123')) as should_false;

-- sandbox trip 생성
select * from public.create_sandbox_trip();
```
Expected: token 3개 다 다름 (8자), `should_true=true, should_false=false`, sandbox trip 한 건 반환.

- [ ] **Step 5: Commit**

```bash
git add innertrip/supabase/migrations/0005_helper_functions.sql
git commit -m "feat(db): 헬퍼 함수 (trip_token 생성, family_pw 해시/검증, sandbox 생성, 익명화)"
```

---

## Task 7: Migration 0006 — RLS 정책

**Files:**
- Create: `innertrip/supabase/migrations/0006_rls_policies.sql`

- [ ] **Step 1: 마이그레이션 파일 작성**

Create `innertrip/supabase/migrations/0006_rls_policies.sql`:
```sql
-- 모든 테이블 RLS 활성화
alter table public.trips enable row level security;
alter table public.places enable row level security;
alter table public.budget enable row level security;
alter table public.checklist enable row level security;
alter table public.chat_logs enable row level security;
alter table public.trip_sessions enable row level security;
alter table public.archive_trips enable row level security;
alter table public.archive_places enable row level security;

--
-- trips
--
-- owner는 자기 trip 다 접근 가능
create policy "trips_owner_all"
on public.trips for all
using (owner_id = auth.uid())
with check (owner_id = auth.uid());

-- 익명 sandbox 생성은 sandbox일 때만 허용 (owner_id null)
create policy "trips_anon_insert_sandbox"
on public.trips for insert
to anon
with check (is_sandbox = true and owner_id is null);

-- 익명이 sandbox trip 읽기는 trip_token 기반 (URL로 접근)
-- 실제로는 Edge Function에서 service_role로 조회 후 필터. anon 직접 접근은 owner만.
-- (가족 입장은 Edge Function이 세션 쿠키 검증 후 service_role로 대리 조회)

--
-- places / budget / checklist / chat_logs — trips에 위임
--
create policy "places_via_trip"
on public.places for all
using (
  exists (select 1 from public.trips
    where trips.id = places.trip_id and trips.owner_id = auth.uid())
)
with check (
  exists (select 1 from public.trips
    where trips.id = places.trip_id and trips.owner_id = auth.uid())
);

create policy "budget_via_trip"
on public.budget for all
using (
  exists (select 1 from public.trips
    where trips.id = budget.trip_id and trips.owner_id = auth.uid())
)
with check (
  exists (select 1 from public.trips
    where trips.id = budget.trip_id and trips.owner_id = auth.uid())
);

create policy "checklist_via_trip"
on public.checklist for all
using (
  exists (select 1 from public.trips
    where trips.id = checklist.trip_id and trips.owner_id = auth.uid())
)
with check (
  exists (select 1 from public.trips
    where trips.id = checklist.trip_id and trips.owner_id = auth.uid())
);

create policy "chat_logs_via_trip"
on public.chat_logs for all
using (
  exists (select 1 from public.trips
    where trips.id = chat_logs.trip_id and trips.owner_id = auth.uid())
)
with check (
  exists (select 1 from public.trips
    where trips.id = chat_logs.trip_id and trips.owner_id = auth.uid())
);

--
-- trip_sessions — Edge Function만 접근 (service_role bypass RLS)
-- anon/authenticated 모두 접근 X
--
-- (정책 없음 = 기본 deny)

--
-- archive_* — admin만 SELECT, service_role만 INSERT
--
create policy "archive_trips_admin_select"
on public.archive_trips for select
using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
);

create policy "archive_places_admin_select"
on public.archive_places for select
using (
  coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
);
```

- [ ] **Step 2: 적용**

Run:
```bash
supabase db push
```
Expected: 성공.

- [ ] **Step 3: RLS 활성화 확인**

Supabase Studio > SQL Editor:
```sql
select tablename, rowsecurity from pg_tables
where schemaname = 'public'
  and tablename in ('trips','places','budget','checklist','chat_logs','trip_sessions','archive_trips','archive_places');
```
Expected: 8개 테이블 모두 `rowsecurity = true`.

- [ ] **Step 4: 정책 목록 확인**

```sql
select tablename, policyname from pg_policies
where schemaname = 'public'
order by tablename, policyname;
```
Expected: 최소 8개 정책 (trips_owner_all, trips_anon_insert_sandbox, places_via_trip, budget_via_trip, checklist_via_trip, chat_logs_via_trip, archive_trips_admin_select, archive_places_admin_select).

- [ ] **Step 5: Commit**

```bash
git add innertrip/supabase/migrations/0006_rls_policies.sql
git commit -m "feat(db): RLS 정책 (owner 격리, anon sandbox 생성, admin 아카이브 접근)"
```

---

## Task 8: 스크립트 프로젝트 셋업 (Node + tsx)

**Files:**
- Create: `innertrip/scripts/package.json`
- Create: `innertrip/scripts/tsconfig.json`

- [ ] **Step 1: package.json 작성**

Create `innertrip/scripts/package.json`:
```json
{
  "name": "innertrip-scripts",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "test:rls": "tsx test-rls.ts",
    "verify:schema": "tsx verify-schema.ts"
  },
  "dependencies": {
    "@supabase/supabase-js": "^2.45.0",
    "dotenv": "^16.4.5"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "typescript": "^5.5.0",
    "@types/node": "^22.0.0"
  }
}
```

- [ ] **Step 2: tsconfig.json 작성**

Create `innertrip/scripts/tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "allowImportingTsExtensions": false,
    "noEmit": true
  }
}
```

- [ ] **Step 3: 의존성 설치**

Run (innertrip/scripts/ 디렉토리에서):
```bash
cd innertrip/scripts && npm install
```
Expected: `node_modules/` 생성, `package-lock.json` 생성. 에러 없음.

- [ ] **Step 4: Commit**

```bash
git add innertrip/scripts/package.json innertrip/scripts/tsconfig.json innertrip/scripts/package-lock.json
git commit -m "chore(scripts): tsx + supabase-js 스크립트 프로젝트 셋업"
```

---

## Task 9: verify-schema.ts — 스키마 존재 검증

**Files:**
- Create: `innertrip/scripts/verify-schema.ts`

- [ ] **Step 1: 실패하는 assert 스크립트 작성 (없는 테이블 검사부터)**

Create `innertrip/scripts/verify-schema.ts`:
```ts
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';

const url = process.env.SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE!;
if (!url || !serviceKey) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE 환경변수 필요');

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

const EXPECTED_TABLES = [
  'trips', 'places', 'budget', 'checklist',
  'chat_logs', 'trip_sessions',
  'archive_trips', 'archive_places',
];

const EXPECTED_FUNCTIONS = [
  'generate_trip_token',
  'hash_family_pw',
  'verify_family_pw',
  'create_sandbox_trip',
  'archive_trip',
];

async function main() {
  // 테이블 존재 확인
  const { data: tables, error: te } = await admin.rpc('exec_readonly_sql', {
    q: `select table_name from information_schema.tables
        where table_schema = 'public'
        order by table_name`,
  }).catch(async () => {
    // rpc가 없으면 직접 SQL (from Supabase JS는 rpc만 지원. 대신 REST via information_schema view는 안 됨.
    // 우회: 각 테이블에 SELECT 1 시도.
    return { data: null, error: null };
  });

  // 우회: 각 테이블에 count 시도 (service_role은 RLS bypass)
  for (const t of EXPECTED_TABLES) {
    const { error } = await admin.from(t).select('*', { count: 'exact', head: true });
    assert(!error, `테이블 ${t} 접근 실패: ${error?.message}`);
    console.log(`✅ table ${t}`);
  }

  // 함수 존재 확인: generate_trip_token 호출 시도
  const { data: tok, error: fe } = await admin.rpc('generate_trip_token');
  assert(!fe, `generate_trip_token 호출 실패: ${fe?.message}`);
  assert(typeof tok === 'string' && tok.length === 8, `token 형식 오류: ${tok}`);
  console.log(`✅ function generate_trip_token → ${tok}`);

  console.log('\n스키마 검증 성공');
}

main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: .env 파일 생성**

Run (innertrip/scripts/ 디렉토리에서):
```bash
cp .env.example .env
```
그 후 `.env` 파일 열어 Task 1의 실제 값 넣기.

- [ ] **Step 3: 스크립트 실행**

Run (innertrip/scripts/ 디렉토리에서):
```bash
npm run verify:schema
```
Expected:
```
✅ table trips
✅ table places
✅ table budget
✅ table checklist
✅ table chat_logs
✅ table trip_sessions
✅ table archive_trips
✅ table archive_places
✅ function generate_trip_token → <8자 문자열>

스키마 검증 성공
```

만약 실패하면 어느 테이블·함수가 없는지 로그로 확인 후 이전 마이그레이션 재점검.

- [ ] **Step 4: Commit**

```bash
git add innertrip/scripts/verify-schema.ts
git commit -m "test(scripts): 스키마 존재 검증 스크립트"
```

---

## Task 10: test-rls.ts — RLS 통합 테스트

**Files:**
- Create: `innertrip/scripts/test-rls.ts`

RLS의 핵심 격리 시나리오 3개를 실제 요청으로 검증. Supabase Auth의 admin API로 테스트 유저 2명 생성 → 각자 trip 만들고 상대방 trip 조회 시도 → 격리 확인 → 정리.

- [ ] **Step 1: 실패할 것으로 예상되는 (아직 없는 로직) 테스트 파일 작성**

Create `innertrip/scripts/test-rls.ts`:
```ts
import 'dotenv/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = process.env.SUPABASE_URL!;
const anonKey = process.env.SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE!;
if (!url || !anonKey || !serviceKey) throw new Error('환경변수 필요');

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

async function createTestUser(email: string): Promise<{ id: string; client: SupabaseClient }> {
  // service_role로 유저 생성
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: 'TestPassword123!',
    email_confirm: true,
  });
  assert(!error && data.user, `유저 생성 실패: ${error?.message}`);

  // 해당 유저로 로그인한 클라이언트
  const user = createClient(url, anonKey, { auth: { persistSession: false } });
  const { error: loginErr } = await user.auth.signInWithPassword({
    email,
    password: 'TestPassword123!',
  });
  assert(!loginErr, `로그인 실패: ${loginErr?.message}`);

  return { id: data.user.id, client: user };
}

async function cleanupUser(userId: string) {
  await admin.auth.admin.deleteUser(userId);
}

async function main() {
  const runId = randomUUID().slice(0, 8);
  const emailA = `test-a-${runId}@innertrip.test`;
  const emailB = `test-b-${runId}@innertrip.test`;

  console.log('▶ 테스트 유저 A, B 생성');
  const userA = await createTestUser(emailA);
  const userB = await createTestUser(emailB);

  try {
    // ── 시나리오 1: A가 trip 만들고 자기 trip 읽을 수 있음
    console.log('\n▶ 시나리오 1: A가 trip 생성·조회');
    const { data: tokA } = await userA.client.rpc('generate_trip_token');
    const { data: tripA, error: insErrA } = await userA.client
      .from('trips')
      .insert({
        owner_id: userA.id,
        trip_token: tokA,
        title: 'A의 여행',
        destination: '교토',
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        is_sandbox: false,
      })
      .select()
      .single();
    assert(!insErrA && tripA, `A trip 생성 실패: ${insErrA?.message}`);
    console.log(`  ✅ A가 trip 생성 (${tripA.id})`);

    const { data: readSelf, error: readErr } = await userA.client
      .from('trips')
      .select('*')
      .eq('id', tripA.id)
      .single();
    assert(!readErr && readSelf?.id === tripA.id, `A가 자기 trip 조회 실패`);
    console.log(`  ✅ A가 자기 trip 조회 성공`);

    // ── 시나리오 2: B는 A의 trip 조회 못함 (RLS 차단)
    console.log('\n▶ 시나리오 2: B가 A의 trip 조회 시도 → 차단');
    const { data: crossRead } = await userB.client
      .from('trips')
      .select('*')
      .eq('id', tripA.id);
    assert(Array.isArray(crossRead) && crossRead.length === 0,
      `RLS 실패: B가 A의 trip을 조회함! → ${JSON.stringify(crossRead)}`);
    console.log(`  ✅ B가 A의 trip 조회 시도 → 0건 (격리 성공)`);

    // ── 시나리오 3: A가 places 추가 → B는 못 봄
    console.log('\n▶ 시나리오 3: places 격리');
    const { error: placeErr } = await userA.client
      .from('places')
      .insert({ trip_id: tripA.id, name: '킨카쿠지', kind: 'sight', day: 1, seq: 1 });
    assert(!placeErr, `A places insert 실패: ${placeErr?.message}`);

    const { data: crossPlaces } = await userB.client
      .from('places')
      .select('*')
      .eq('trip_id', tripA.id);
    assert(Array.isArray(crossPlaces) && crossPlaces.length === 0,
      `RLS 실패: B가 A의 places를 조회함`);
    console.log(`  ✅ B가 A의 places 조회 시도 → 0건`);

    // ── 시나리오 4: 익명(anon)은 sandbox trip만 insert 가능
    console.log('\n▶ 시나리오 4: 익명 sandbox 생성 vs paid 생성 차단');
    const anon = createClient(url, anonKey, { auth: { persistSession: false } });
    const { data: anonTok } = await anon.rpc('generate_trip_token');
    const { error: anonSbErr } = await anon
      .from('trips')
      .insert({
        trip_token: anonTok,
        expires_at: new Date(Date.now() + 1800_000).toISOString(),
        is_sandbox: true,
      });
    assert(!anonSbErr, `익명 sandbox 생성 실패: ${anonSbErr?.message}`);
    console.log(`  ✅ 익명이 sandbox trip 생성 성공`);

    const { data: anonTok2 } = await anon.rpc('generate_trip_token');
    const { error: anonPaidErr } = await anon
      .from('trips')
      .insert({
        trip_token: anonTok2,
        expires_at: new Date(Date.now() + 1800_000).toISOString(),
        is_sandbox: false,   // 익명이 paid로 생성 시도
      });
    assert(anonPaidErr, `RLS 실패: 익명이 paid trip 생성 성공함!`);
    console.log(`  ✅ 익명 paid trip 생성 시도 → 차단 (${anonPaidErr.message.slice(0, 50)}...)`);

    console.log('\n모든 RLS 시나리오 통과 ✨');

  } finally {
    console.log('\n▶ 테스트 유저 정리');
    await cleanupUser(userA.id);
    await cleanupUser(userB.id);
    console.log('  ✅ 정리 완료');
  }
}

main().catch((e) => { console.error('\n실패:', e.message); process.exit(1); });
```

- [ ] **Step 2: 실행하여 실패 지점 확인**

Run (innertrip/scripts/ 디렉토리에서):
```bash
npm run test:rls
```
Expected 최종 출력:
```
모든 RLS 시나리오 통과 ✨
  ✅ 정리 완료
```

만약 시나리오 2·3에서 assert 실패 → RLS 정책의 owner 격리가 잘못. Task 7 정책 재검토.
만약 시나리오 4에서 실패 → `trips_anon_insert_sandbox` 정책 재검토.

- [ ] **Step 3: Commit**

```bash
git add innertrip/scripts/test-rls.ts
git commit -m "test(scripts): RLS 격리 통합 테스트 (owner 격리, 익명 sandbox 정책)"
```

---

## Task 11: 기존 phuket trip 시드 (선택, 사용자 요청 시)

**Files:**
- Create: `innertrip/scripts/seed-phuket.ts`

기존 `harness-practice/family-trip/artifacts/phuket/final-trip-plan.md`을 파싱해서 첫 admin 유저의 trip으로 넣는다. 로컬 실행용 스크립트.

- [ ] **Step 1: 스크립트 작성**

Create `innertrip/scripts/seed-phuket.ts`:
```ts
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

const url = process.env.SUPABASE_URL!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE!;
const adminEmail = process.env.SEED_ADMIN_EMAIL;
if (!url || !serviceKey || !adminEmail) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_ROLE / SEED_ADMIN_EMAIL 필요');

const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

async function findOrCreateAdmin(email: string): Promise<string> {
  const { data: list } = await admin.auth.admin.listUsers();
  const existing = list?.users.find((u) => u.email === email);
  if (existing) return existing.id;

  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
    app_metadata: { role: 'admin' },
  });
  assert(!error && data.user, `admin 유저 생성 실패: ${error?.message}`);
  return data.user.id;
}

async function main() {
  const ownerId = await findOrCreateAdmin(adminEmail);
  console.log(`▶ admin owner_id: ${ownerId}`);

  // 기존 phuket final-trip-plan.md 읽기 (수동으로 파싱한 최소 데이터로 대체 가능)
  // 여기서는 하드코딩된 최소 시드 데이터 사용 (파일 파싱은 sub-project 2 AI 챗에서).
  const trip = {
    owner_id: ownerId,
    trip_token: 'phuket01',    // 고정 (충돌 나면 수동 삭제 후 재실행)
    title: '푸켓 가족 여행 (시드)',
    destination: '푸켓, 태국',
    start_date: '2026-08-01',
    end_date: '2026-08-05',
    is_sandbox: false,
    expires_at: '2099-12-31T00:00:00Z',
    paid_at: new Date().toISOString(),
    payment_id: 'seed-manual',
    consent_archive: false,
  };

  const { data: tripRow, error: tripErr } = await admin.from('trips').upsert(trip, { onConflict: 'trip_token' }).select().single();
  assert(!tripErr && tripRow, `trip 시드 실패: ${tripErr?.message}`);
  console.log(`  ✅ trip 시드 (${tripRow.id})`);

  // 최소 places 3건
  const places = [
    { trip_id: tripRow.id, day: 1, seq: 1, name: '푸켓 국제공항', kind: 'transport', time: '10:00' },
    { trip_id: tripRow.id, day: 1, seq: 2, name: '카타 비치', kind: 'sight', time: '15:00' },
    { trip_id: tripRow.id, day: 2, seq: 1, name: '빅부다', kind: 'sight', time: '09:00' },
  ];
  const { error: placesErr } = await admin.from('places').upsert(places);
  assert(!placesErr, `places 시드 실패: ${placesErr?.message}`);
  console.log(`  ✅ places 3건 시드`);

  console.log('\n시드 완료');
}

main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: .env 에 SEED_ADMIN_EMAIL 추가**

Modify `innertrip/scripts/.env`:
```
SEED_ADMIN_EMAIL=본인이메일@example.com
```

`.env.example` 도 업데이트:
```
SEED_ADMIN_EMAIL=admin@example.com
```

- [ ] **Step 3: 실행**

Run (innertrip/scripts/ 디렉토리에서):
```bash
npx tsx seed-phuket.ts
```
Expected:
```
▶ admin owner_id: <uuid>
  ✅ trip 시드 (<uuid>)
  ✅ places 3건 시드

시드 완료
```

- [ ] **Step 4: Supabase Studio 확인**

Table Editor > trips 에서 `phuket01` 토큰의 trip이 있는지, places 3건이 붙어있는지 확인.

- [ ] **Step 5: Commit**

```bash
git add innertrip/scripts/seed-phuket.ts innertrip/scripts/.env.example
git commit -m "chore(seed): admin 계정 + 푸켓 시드 trip (개발용)"
```

---

## Task 12: README 업데이트 + Sub-project 1 완료 표시

**Files:**
- Modify: `innertrip/README.md`

- [ ] **Step 1: README에 완료 상태 반영**

Modify `innertrip/README.md`, `## 현재 단계` 섹션 교체:
```markdown
## 현재 단계

- ✅ **Sub-project 1**: 인프라 + 데이터 모델 (Supabase, RLS)
- 🚧 **Sub-project 2**: AI 챗 → 샘플 trip + 30분 만료 + LP (다음)
- ⏳ Sub-project 3~6

### 검증 방법
1. `cd scripts && npm run verify:schema` — 모든 테이블·함수 존재 확인
2. `npm run test:rls` — RLS 격리 시나리오 4개 통과 확인
```

- [ ] **Step 2: Commit + push**

```bash
git add innertrip/README.md
git commit -m "docs: Sub-project 1 완료 표시"
git push
```

---

## Self-Review

**1. Spec 커버리지 검사**

Spec의 sub-project 1 요구사항 vs 이 plan의 task 매핑:

| Spec 요구사항 (Section 2, 12) | 커버 Task |
|---|---|
| Supabase 프로젝트 초기화 | Task 1 |
| trips 테이블 (모든 컬럼) | Task 2 |
| places / budget / checklist | Task 2 |
| chat_logs | Task 3 |
| trip_sessions | Task 4 |
| archive_trips / archive_places | Task 5 |
| RLS 정책 (owner 격리, anon sandbox, admin archive) | Task 7 |
| trip_token 생성·family_pw 해시/검증 헬퍼 | Task 6 |
| 익명화 함수 (archive_trip) | Task 6 |
| RLS 통합 테스트 | Task 10 |
| 기존 phuket 데이터 시드 | Task 11 |

**gap 없음.**

**2. Placeholder 스캔**

- 검색어 "TBD", "TODO", "later", "add appropriate" — 없음
- 모든 SQL·TS 코드 블록 완성됨
- 명령어 · expected 출력 모두 명시

**3. 타입·이름 일관성**

- `trips.trip_token` — Task 2, 6, 7, 10 모두 동일
- `trips.family_pw_hash` — Task 2, 6 동일
- `trips.consent_archive` — Task 2 정의, Task 6 `archive_trip` 함수에서 참조
- `generate_trip_token()` — Task 6 정의, Task 9·10에서 호출
- `create_sandbox_trip()` — Task 6 정의 (Sub-project 2에서 사용 예정, 현재 plan에선 스모크 테스트만)

**4. 발견된 이슈 (인라인 수정)**

- 없음.

---

## Execution Handoff

Plan 저장 완료: `innertrip/docs/plans/2026-06-24-sub-project-1-infra.md`

두 실행 옵션:

**1. Subagent-Driven (권장)** — fresh subagent per task + 리뷰 사이에 검증. 빠른 반복.

**2. Inline Execution** — 이 세션에서 executing-plans 스킬로 배치 실행, 체크포인트마다 리뷰.

어느 방식으로 진행할까요?
