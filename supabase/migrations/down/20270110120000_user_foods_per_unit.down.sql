-- Reverse of 20270110120000_user_foods_per_unit.sql. Deploy the code that neither writes nor
-- selects user_foods.unit / per_unit first. Refuses while any row holds per-unit numbers: dropping
-- them would turn those foods back into "1 g · 0 kcal" (E2E-1).
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $refuse$
begin
  if exists (select 1 from public.user_foods where per_unit is not null) then
    raise exception 'user_foods_per_unit down: user_foods rows hold per-unit numbers; keep the columns'
      using errcode = '55000';
  end if;
end;
$refuse$;

alter table public.user_foods drop column if exists per_unit;
alter table public.user_foods drop column if exists unit;
