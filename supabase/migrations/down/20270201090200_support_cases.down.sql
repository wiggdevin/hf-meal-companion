-- Reverse of 20270201090200_support_cases.sql. The code without `support_cases` in its backup list
-- (lib/server/backup-tables.ts) has to be live first, or the nightly backup fails. The messages
-- themselves stay in public.feedback. Refuses while a case is recorded, because what a person did
-- with it cannot be worked out again, unless `app.allow_down_data_loss = 'on'`.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
begin
  if to_regclass('public.support_cases') is null then return; end if;
  -- Locked before the check, so no row can land between the check and the drop.
  lock table public.support_cases in access exclusive mode;
  if exists (select 1 from public.support_cases)
     and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
    raise exception 'support_cases holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it';
  end if;
end $guard$;

drop function if exists public.support_receive(uuid, text, text, text, text, text);
drop table if exists public.support_cases;
drop function if exists public._support_case_changed();
