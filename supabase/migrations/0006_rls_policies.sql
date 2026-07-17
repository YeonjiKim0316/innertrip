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

-- 가족 입장·sandbox 조회는 Edge Function이 세션 쿠키 검증 후 service_role로 대리 수행
-- (service_role은 RLS bypass — 별도 정책 불필요)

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
-- (정책 없음 = anon/authenticated 기본 deny)
--

--
-- archive_* — admin만 SELECT, INSERT는 service_role(cron)만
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
