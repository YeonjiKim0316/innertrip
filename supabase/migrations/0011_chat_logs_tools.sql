-- 가이드가 호출한 도구 목록 기록 (admin 모니터링용)
alter table public.chat_logs add column if not exists tools text;
