-- trip 만료 시 익명화되어 저장. 영구 보관. 추천·통계용.
create table public.archive_trips (
  id uuid primary key default gen_random_uuid(),
  destination text not null,
  is_domestic boolean,
  start_month int check (start_month between 1 and 12),
  duration_days int,
  party_size int,
  has_elderly boolean,
  has_kids boolean,
  total_budget_range text,           -- "0-50만","50-100만","100-200만","200-500만","500만+"
  created_at_quarter text,           -- "Q2-2026"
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
  time_of_day text check (time_of_day in ('morning','afternoon','evening','night'))
);
create index archive_places_archive_trip_id_idx on public.archive_places(archive_trip_id);
create index archive_places_name_idx on public.archive_places(name);
