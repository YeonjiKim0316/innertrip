-- IP 레이트리밋 카운터 (비용 소진/DoS 방어).
-- Cloudflare Workers 무료 플랜엔 KV가 없어 Supabase 테이블+RPC로 원자적 증가 카운터를 둔다.
-- 윈도우별 (rl_key, bucket) 조합마다 행 하나. bucket = floor(epoch초 / 윈도우초).
create table if not exists public.rate_limits (
  rl_key text not null,          -- 예: 'chat:1.2.3.4' 또는 'chat:global'
  bucket bigint not null,        -- floor(epoch초 / 윈도우초)
  count int not null default 0,
  created_at timestamptz not null default now(),
  primary key (rl_key, bucket)
);
create index if not exists rate_limits_created_idx on public.rate_limits(created_at);

-- 원자적 증가 후 현재 count 반환 (동시 요청 경합에도 정확한 카운트를 보장).
create or replace function public.rl_incr(p_key text, p_bucket bigint)
returns int language plpgsql as $$
declare c int;
begin
  insert into public.rate_limits (rl_key, bucket, count) values (p_key, p_bucket, 1)
    on conflict (rl_key, bucket) do update set count = public.rate_limits.count + 1
    returning count into c;
  return c;
end $$;

-- 정리(TODO): 테이블이 작아 당장 문제 없지만, 추후 0007의 purge_expired_trips류 cron에
-- `delete from public.rate_limits where created_at < now() - interval '1 day';` 를 추가해 정리할 것.
-- 지금은 별도 마이그레이션/cron 변경 없이 주석으로만 남겨둔다.
