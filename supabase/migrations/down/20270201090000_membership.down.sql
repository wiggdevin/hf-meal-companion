-- Reverse of 20270201090000_membership.sql. Switch membership off and deploy that first. Refuses
-- while a customer, subscription, transaction or event is recorded, because these rows are the
-- bookkeeping, unless `app.allow_down_data_loss = 'on'`. Export them before you force it.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $guard$
declare
  t text;
  v_has boolean;
begin
  foreach t in array array['billing_customers', 'billing_subscriptions', 'billing_transactions', 'billing_events'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    -- Locked before the check, so no row can land between the check and the drop.
    execute format('lock table public.%I in access exclusive mode', t);
    execute format('select exists (select 1 from public.%I)', t) into v_has;
    if v_has and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
      raise exception '% holds bookkeeping rows; set app.allow_down_data_loss = on to drop it', t;
    end if;
  end loop;
end $guard$;

drop function if exists public.billing_apply_subscription(text, text, text, text, text, text, text,
  timestamptz, boolean, timestamptz, timestamptz, timestamptz, timestamptz, text[], timestamptz);
drop function if exists public.billing_claim_events(integer, integer);
drop table if exists public.billing_reconciliation;
drop table if exists public.billing_transactions;
drop table if exists public.billing_entitlements;
drop table if exists public.billing_subscriptions;
drop table if exists public.billing_events;
drop table if exists public.billing_checkouts;
drop table if exists public.billing_customers;
