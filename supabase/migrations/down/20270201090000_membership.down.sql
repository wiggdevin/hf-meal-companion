-- Reverse of 20270201090000_membership.sql. Switching membership off is not enough: the code with
-- the old backup list (lib/server/backup-tables.ts without these tables) has to be live first, or
-- the nightly backup fails. Refuses while bookkeeping or access given by hand is recorded, unless
-- `app.allow_down_data_loss = 'on'`. Export the rows before you force it.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
declare
  t text;
  v_has boolean;
begin
  foreach t in array array['billing_customers', 'billing_subscriptions', 'billing_transactions',
    'billing_events', 'billing_reconciliation', 'billing_entitlements'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    -- Locked before the check, so no row can land between the check and the drop.
    execute format('lock table public.%I in access exclusive mode', t);
    -- Access from a subscription can be worked out again; a grant cannot.
    execute format('select exists (select 1 from public.%I%s)', t,
      case when t = 'billing_entitlements' then ' where source_kind = ''grant''' else '' end) into v_has;
    if v_has and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
      raise exception '% holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it', t;
    end if;
  end loop;
end $guard$;

drop function if exists public.billing_apply_subscription(bigint, text, text, text, text, text, text,
  text, timestamptz, boolean, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, text[],
  timestamptz);
drop function if exists public.billing_claim_events(integer, integer);
drop table if exists public.billing_reconciliation;
drop table if exists public.billing_transactions;
drop table if exists public.billing_entitlements;
drop table if exists public.billing_subscriptions;
drop table if exists public.billing_events;
drop table if exists public.billing_checkouts;
drop table if exists public.billing_customers;
