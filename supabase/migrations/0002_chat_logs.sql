create table public.chat_logs (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  role text not null check (role in ('user','assistant','system')),
  content text not null,          -- PII 마스킹된 채로 저장
  token_count int,                -- LLM 비용 추적
  created_at timestamptz not null default now()
);
create index chat_logs_trip_id_idx on public.chat_logs(trip_id, created_at);
