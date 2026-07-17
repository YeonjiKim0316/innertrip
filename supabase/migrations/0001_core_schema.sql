-- Enable extensions
create extension if not exists "pgcrypto";  -- gen_random_uuid, crypt

-- trips: 결제자 소유 trip. sandbox와 paid를 같은 테이블에서 관리.
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,  -- null 허용 (sandbox 익명)
  title text not null default '',
  destination text not null default '',
  is_domestic boolean not null default false,  -- 국내 여행 여부 (환율 탭 숨김 등)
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
