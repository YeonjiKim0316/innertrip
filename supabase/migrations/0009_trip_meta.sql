-- 패키지 여행 표시용 부가정보 (hotel/flights/nights/people/fx_note/budget_total)
alter table public.trips add column if not exists meta jsonb;
