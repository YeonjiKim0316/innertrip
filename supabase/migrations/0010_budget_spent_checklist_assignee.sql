-- 예산 항목별 실제 지출(spent) 기록 + 체크리스트 담당자(assignee) 배정
alter table public.budget add column if not exists spent numeric;
alter table public.checklist add column if not exists assignee text;
