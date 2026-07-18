-- 지오코딩 결과 캐시: 같은 장소는 전 사용자에 걸쳐 1회만 외부 검색.
-- 카카오 일일 쿼터 보호 + 응답 속도. TTL 30일(조회 시 필터 + purge에서 삭제).
create table public.geocode_cache (
  key text primary key,              -- 정규화된 검색키: lower(trim(name))|destination
  lat double precision not null,
  lng double precision not null,
  provider text,                     -- kakao | nominatim
  created_at timestamptz not null default now()
);

alter table public.geocode_cache enable row level security;
-- 정책 없음 = anon/authenticated 기본 deny. service_role만 사용(admin client가 RLS bypass).

-- 만료 trip 정리 함수에 캐시 청소 추가 (0007에서 정의된 함수 교체)
create or replace function public.purge_expired_trips()
returns int
language plpgsql
security definer set search_path = public
as $$
declare
  _trip record;
  _n int := 0;
begin
  for _trip in
    select id, consent_archive from public.trips where expires_at < now()
  loop
    if _trip.consent_archive then
      perform public.archive_trip(_trip.id);
    end if;
    delete from public.trips where id = _trip.id;  -- cascade: places/budget/checklist/chat_logs/trip_sessions
    _n := _n + 1;
  end loop;
  delete from public.geocode_cache where created_at < now() - interval '30 days';
  return _n;
end $$;
