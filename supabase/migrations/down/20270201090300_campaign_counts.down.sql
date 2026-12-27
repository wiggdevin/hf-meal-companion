-- Reverse of 20270201090300_campaign_counts.sql. The code without these tables in its backup list
-- (lib/server/backup-tables.ts) has to be live first, or the nightly backup fails. Refuses while counts
-- are recorded, because they cannot be worked out again, unless `app.allow_down_data_loss = 'on'`.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
declare
  t text;
  v_has boolean;
begin
  foreach t in array array['campaign_visits', 'campaign_signups'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    -- Locked before the check, so no row can land between the check and the drop.
    execute format('lock table public.%I in access exclusive mode', t);
    execute format('select exists (select 1 from public.%I)', t) into v_has;
    if v_has and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
      raise exception '% holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it', t;
    end if;
  end loop;
end $guard$;

drop function if exists public.campaign_funnel(date, text);
drop function if exists public.campaign_note_signup(uuid, text);
drop function if exists public.campaign_count_visit(text);
drop table if exists public.campaign_signups;
drop table if exists public.campaign_visits;
