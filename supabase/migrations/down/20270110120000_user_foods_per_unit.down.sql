-- Reverse of 20270110120000_user_foods_per_unit.sql. Deploy the code that neither writes nor
-- selects user_foods.unit / per_unit first. Refuses while any row holds per-unit numbers: dropping
-- them would turn those foods back into "1 g · 0 kcal" (E2E-1).
-- The table is locked BEFORE the check, so no write can land per-unit numbers between the check
-- and the drop; the lock holds to the end of the transaction.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
lock table public.user_foods in access exclusive mode;
-- A role without BYPASSRLS must fail rather than silently see zero rows.
set local row_security = off;

do $refuse$
declare
  held boolean := false;
begin
  -- A second run finds the column already gone and has nothing to check.
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'user_foods' and column_name = 'per_unit') then
    execute 'select exists (select 1 from public.user_foods where per_unit is not null)' into held;
  end if;
  if held then
    raise exception 'user_foods_per_unit down: user_foods rows hold per-unit numbers; keep the columns'
      using errcode = '55000';
  end if;
end;
$refuse$;

alter table public.user_foods drop column if exists per_unit;
alter table public.user_foods drop column if exists unit;
commit;
