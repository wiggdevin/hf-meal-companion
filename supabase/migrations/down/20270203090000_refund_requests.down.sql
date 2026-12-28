-- Reverse of 20270203090000_refund_requests.sql. The code without `billing_refund_requests` in its backup list
-- (lib/server/backup-tables.ts) has to be live first, or the nightly backup fails. Refuses while a request
-- is recorded, because it is the only proof that a customer asked, unless `app.allow_down_data_loss = 'on'`.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- One block, so the check and the drops hold together also when this runs outside a transaction.
do $down$
begin
  -- With forced RLS a count can be zero although there are rows. Off, such a read is an error instead.
  set local row_security = off;
  if to_regclass('public.billing_refund_requests') is not null then
    -- Locked before the check, so no row can land between the check and the drop.
    lock table public.billing_refund_requests in access exclusive mode;
    if exists (select 1 from public.billing_refund_requests)
       and coalesce(current_setting('app.allow_down_data_loss', true), '') <> 'on' then
      raise exception 'billing_refund_requests holds rows that cannot be rebuilt; set app.allow_down_data_loss = on to drop it';
    end if;
  end if;
  drop function if exists public.billing_open_refunds(text, text, uuid);
  drop function if exists public.billing_ask_refund(uuid, text, text, timestamptz);
  drop function if exists public.billing_first_payment(uuid, text, text);
  drop table if exists public.billing_refund_requests;
  drop index if exists public.billing_transactions_charge;
end $down$;
