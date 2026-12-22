-- Run once, by hand, any time after the code that uses it is deployed (also in
-- schema.sql; safe to re-run). The code works without it: grading and filing fall
-- back to the old columns, but old calls can't be repaired until it exists.
--
-- calls.graded_symbol is what a call was priced on: a provider symbol ("HG=F",
-- "JPY=X", "NVDA"), or 'void' when it names no single instrument. Null means the
-- row was graded before this was recorded. The nightly watch cron prices those
-- rows once more, 150 finished calls a night, on the instrument they really
-- named and over their own dates, so past results on the record WILL change.
alter table public.calls add column if not exists graded_symbol text;
create index if not exists calls_unhealed on public.calls (created_at) where graded_symbol is null and graded_at is not null;

-- To see it working, after the next watch run:
--   select graded_symbol is null as waiting, graded_symbol = 'void' as void, count(*)
--   from public.calls where actual_pct is not null or graded_symbol is not null group by 1, 2;
