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
returns table (id uuid, trip_token text)
language plpgsql
security definer set search_path = public
as $$
declare
  new_token text;
  new_id uuid;
begin
  -- 유일 토큰 확보 (충돌 시 재시도)
  loop
    new_token := public.generate_trip_token();
    exit when not exists (select 1 from public.trips t where t.trip_token = new_token);
  end loop;

  insert into public.trips (trip_token, expires_at, is_sandbox)
  values (new_token, now() + interval '30 minutes', true)
  returning trips.id into new_id;

  return query select new_id, new_token;
end $$;

-- 익명화 함수: trip 하나를 archive_trips + archive_places로 복사
create or replace function public.archive_trip(_trip_id uuid)
returns uuid
language plpgsql
security definer set search_path = public
as $$
declare
  _archive_id uuid;
  _trip record;
  _party_size int;
  _budget_total bigint;
  _budget_range text;
begin
  select * into _trip from public.trips where id = _trip_id;
  if not found or not _trip.consent_archive then
    return null;
  end if;

  -- 가족 인원 = trip_sessions distinct count (최소 1)
  select count(distinct anon_session_id) into _party_size
  from public.trip_sessions where trip_id = _trip_id;
  _party_size := greatest(coalesce(_party_size, 1), 1);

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
    destination, is_domestic, start_month, duration_days, party_size,
    has_elderly, has_kids, total_budget_range, created_at_quarter
  ) values (
    _trip.destination,
    _trip.is_domestic,
    extract(month from _trip.start_date)::int,
    case when _trip.start_date is not null and _trip.end_date is not null
      then (_trip.end_date - _trip.start_date + 1) else null end,
    _party_size,
    false,  -- has_elderly: memo 텍스트 추정은 PII 위험 → 기본 false (향후 구조화 입력 시 갱신)
    false,  -- has_kids: 동일
    _budget_range,
    'Q' || extract(quarter from _trip.created_at)::text || '-' || extract(year from _trip.created_at)::text
  ) returning id into _archive_id;

  insert into public.archive_places (archive_trip_id, day, seq, name, lat, lng, kind, time_of_day)
  select _archive_id, day, seq, name, lat, lng, kind,
    case
      when time ~ '^(0?[5-9]|1[01]):' then 'morning'
      when time ~ '^(1[2-6]):' then 'afternoon'
      when time ~ '^(1[7-9]|20):' then 'evening'
      when time ~ '^(2[1-3]|0?[0-4]):' then 'night'
      else null
    end
  from public.places where trip_id = _trip_id;

  return _archive_id;
end $$;
