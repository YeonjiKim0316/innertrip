-- 무료 샌드박스 만료 30분 → 1시간. 사업모델: 만들기는 무료, 990원 미결제 시 1시간 후 사라짐.
-- create_sandbox_trip(0005)을 그대로 두고 만료 간격만 1 hour로 교체.
create or replace function public.create_sandbox_trip()
returns table (id uuid, trip_token text)
language plpgsql
security definer set search_path = public
as $$
declare
  new_token text;
  new_id uuid;
begin
  loop
    new_token := public.generate_trip_token();
    exit when not exists (select 1 from public.trips t where t.trip_token = new_token);
  end loop;

  insert into public.trips (trip_token, expires_at, is_sandbox)
  values (new_token, now() + interval '1 hour', true)
  returning trips.id into new_id;

  return query select new_id, new_token;
end $$;
