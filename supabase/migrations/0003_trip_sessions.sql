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
