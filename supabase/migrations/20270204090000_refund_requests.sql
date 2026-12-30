-- Refund requests: a customer asks once for the first payment back, and fixed rules say whether that is possible.
-- Nothing writes here until membership is on and the server has a number of days (REFUND_REQUEST_DAYS).
--
--   * No address, name or text, and no money moves here: a row names the account and the payment.
--   * One request per account, ever. It cannot be changed or taken back.
--   * billing_first_payment holds the rule, for the button and for the list alike. An answer needs all of
--     this: one payment is the only money that ever moved for this customer, so nothing of it was given
--     back or is disputed; it was a card payment; and every subscription has ended or is set to end.
--     A full refund stops access but not the next payment, so a running membership must be cancelled first.
--     The stored rows can be some minutes old, so the server also asks the provider before it offers,
--     stores or confirms a request (lib/server/billing/refunds.ts).
--   * billing_open_refunds applies the rule again on every read, so a request drops off the list by itself.
--   * Server only: RLS is forced with no policy; public, anon and authenticated hold no grant.
--   * Deleting the account deletes its request.
--
-- Live-safe: a new, empty table and new functions. billing_transactions gets one index and no other change;
-- it is empty until membership is on.
-- Apply order: after 20270201090400_partner_referrals.sql and BEFORE the code that carries it, even with
-- membership off: the nightly backup (lib/server/backup-tables.ts) reads this table and fails when
-- it is missing.
-- Down: supabase/migrations/down/20270204090000_refund_requests.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.billing_refund_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  provider text not null,
  charge_ref text not null check (charge_ref ~ '^ch_[A-Za-z0-9]{1,100}$'),
  requested_at timestamptz not null default now(),
  unique (provider, charge_ref)
);
comment on table public.billing_refund_requests is
  'One row per account that asked for its first payment back. Whether it can still be given back is worked out at every read (billing_open_refunds).';

alter table public.billing_refund_requests enable row level security;
alter table public.billing_refund_requests force row level security;
revoke all on table public.billing_refund_requests from public, anon, authenticated, service_role;
grant select, insert, delete on table public.billing_refund_requests to service_role;

-- A refund or a dispute can be recorded without its customer. It is then found by the payment it belongs to.
create index if not exists billing_transactions_charge on public.billing_transactions (provider, charge_ref) where charge_ref is not null;

-- The payment that an account may have back, or no row. customer_ref is for the question to the provider and
-- is never given out.
create function public.billing_first_payment(p_user uuid, p_provider text, p_mode text)
  returns table (charge_ref text, amount_minor bigint, currency text, paid_at timestamptz, customer_ref text)
  language sql stable security invoker set search_path = '' as $$
  select t.charge_ref, t.gross_minor, t.currency, t.occurred_at, c.customer_ref
    from public.billing_customers c
    join public.billing_transactions t on t.customer_id = c.id and t.provider = c.provider and t.mode = c.mode
   where c.account_id = p_user and c.provider = p_provider and c.mode = p_mode
     and t.kind = 'charge' and t.status <> 'failed' and t.gross_minor > 0
     and t.charge_ref ~ '^ch_[A-Za-z0-9]{1,100}$'
     and not exists (select 1 from public.billing_transactions o
                      where o.customer_id = c.id and (o.provider, o.transaction_ref) <> (t.provider, t.transaction_ref))
     and not exists (select 1 from public.billing_transactions o
                      where o.provider = t.provider and o.charge_ref = t.charge_ref and o.transaction_ref <> t.transaction_ref)
     and exists (select 1 from public.billing_subscriptions s
                  where s.customer_id = c.id and s.provider = c.provider and s.mode = c.mode)
     and not exists (select 1 from public.billing_subscriptions s
                      where s.customer_id = c.id and s.ended_at is null and not s.cancel_at_end);
$$;
comment on function public.billing_first_payment(uuid, text, text) is
  'The only payment of an account whose membership has ended or is set to end, with nothing given back. Service role only.';

-- Stores the request when the rule holds and the payment is not older than p_since. True when the account
-- has a request now, also from before; false when it cannot have one.
create function public.billing_ask_refund(p_user uuid, p_provider text, p_mode text, p_since timestamptz) returns boolean
  language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.billing_refund_requests (user_id, provider, charge_ref)
    select p_user, p_provider, f.charge_ref from public.billing_first_payment(p_user, p_provider, p_mode) f
     where f.paid_at >= p_since
    on conflict do nothing;
  return exists (select 1 from public.billing_refund_requests r where r.user_id = p_user);
end $$;
comment on function public.billing_ask_refund(uuid, text, text, timestamptz) is
  'Records that an account asks for its first payment back, once. Service role only.';

-- The requests for which the rule holds now, oldest first; with p_id only that one. Names no account.
create function public.billing_open_refunds(p_provider text, p_mode text, p_id uuid default null)
  returns table (id uuid, charge_ref text, amount_minor bigint, currency text, requested_at timestamptz, customer_ref text)
  language sql stable security invoker set search_path = '' as $$
  select r.id, r.charge_ref, f.amount_minor, f.currency, r.requested_at, f.customer_ref
    from public.billing_refund_requests r
    cross join lateral public.billing_first_payment(r.user_id, p_provider, p_mode) f
   where r.provider = p_provider and f.charge_ref = r.charge_ref and (p_id is null or r.id = p_id)
   order by r.requested_at, r.id
   limit 500;
$$;
comment on function public.billing_open_refunds(text, text, uuid) is
  'Up to 500 refund requests that can be granted now, without the account. Service role only.';

revoke all on function public.billing_first_payment(uuid, text, text) from public, anon, authenticated;
revoke all on function public.billing_ask_refund(uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.billing_open_refunds(text, text, uuid) from public, anon, authenticated;
grant execute on function public.billing_first_payment(uuid, text, text) to service_role;
grant execute on function public.billing_ask_refund(uuid, text, text, timestamptz) to service_role;
grant execute on function public.billing_open_refunds(text, text, uuid) to service_role;
