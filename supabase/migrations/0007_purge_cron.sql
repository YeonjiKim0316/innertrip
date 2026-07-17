-- 만료 trip 정리: consent_archive=true면 익명 아카이브 후 삭제, 아니면 그냥 삭제.
-- archive_trip(uuid)은 0005에서 정의됨 (consent 검사 포함, security definer).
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
  return _n;
end $$;

-- pg_cron: 매시 정각 실행 (sandbox 30분 만료 잔재는 최대 1시간 내 정리)
create extension if not exists pg_cron;
select cron.schedule('purge-expired-trips', '0 * * * *', $$select public.purge_expired_trips()$$);
