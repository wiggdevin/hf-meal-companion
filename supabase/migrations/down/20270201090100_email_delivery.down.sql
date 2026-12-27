-- Reverse of 20270201090100_email_delivery.sql. The code with the old backup list
-- (lib/server/backup-tables.ts without these tables) has to be live first, or the nightly backup fails.
-- Refuses while rows are there, unless `app.allow_down_data_loss = 'on'`: without them a later up would send
-- notices again and write to addresses that complained. Export the rows before you force it.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
declare
  t text;
  v_has boolean;
begin
  foreach t in array array['email_deliveries', 'email_suppressions'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    -- Locked before the check, so no row can land between the check and the drop.
    execute format('lock table public.%I in access exclusive mode', t);
    execute format('select exists (select 1 from public.%I)', t) into v_has;
    if v_has and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
      raise exception '% holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it', t;
    end if;
  end loop;
end $guard$;

drop function if exists public.membership_claim_notice(text, integer);
drop table if exists public.email_suppressions;
drop table if exists public.email_deliveries;
