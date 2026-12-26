-- Reverse of 20270201090400_partner_referrals.sql. The code without this table in its backup list
-- (lib/server/backup-tables.ts), and without charge_ref in what it writes to billing_transactions, has to be
-- live first. charge_ref can be read from the provider again. Refuses while referrals
-- are recorded, because they cannot be worked out again, unless `app.allow_down_data_loss = 'on'`.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
declare
  v_has boolean;
begin
  if to_regclass('public.partner_referrals') is null then return; end if;
  -- Locked before the check, so no row can land between the check and the drop.
  lock table public.partner_referrals in access exclusive mode;
  select exists (select 1 from public.partner_referrals) into v_has;
  if v_has and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
    raise exception 'partner_referrals holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it';
  end if;
end $guard$;

drop function if exists public.partner_movements(text, timestamptz);
drop function if exists public.partner_note_referral(uuid, text, text, integer, integer, timestamptz);
drop table if exists public.partner_referrals;
drop function if exists public._partner_referral_keep();
alter table if exists public.billing_transactions drop column if exists charge_ref;
