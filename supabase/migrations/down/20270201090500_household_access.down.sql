-- Reverse of 20270201090500_household_access.sql. The code with the old backup list
-- (lib/server/backup-tables.ts without these tables) has to be live first, or the nightly backup fails.
-- Refuses while a household or the history of a grant exists, unless `app.allow_down_data_loss = 'on'`. Without the tables nobody has
-- access to anything of another member.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
declare
  t text;
  v_has boolean;
begin
  -- The log outlives a closed household, so it is checked on its own.
  foreach t in array array['households', 'household_grant_log'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    -- Locked before the check, so no row can land between the check and the drop.
    execute format('lock table public.%I in access exclusive mode', t);
    execute format('select exists (select 1 from public.%I)', t) into v_has;
    if v_has and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
      raise exception '% holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it', t;
    end if;
  end loop;
end $guard$;

drop function if exists public.household_remove(uuid, uuid);
drop function if exists public.household_leave(uuid);
drop function if exists public.household_accept(uuid, text, integer);
drop function if exists public.household_invite(uuid, text, integer);
drop function if exists public.household_create(uuid);
drop table if exists public.household_grants;
drop table if exists public.household_grant_log;
drop table if exists public.household_invitations;
drop table if exists public.household_members;
drop table if exists public.households;
drop function if exists public._household_grant_log();
drop function if exists public._household_lock();
