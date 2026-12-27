-- Membership: the tables and functions behind paid accounts. Nothing reads them until membership
-- is switched on, so applying this file changes nothing a person sees.
--
--   * Bookkeeping survives account deletion. `public.delete_account` removes the account's rows in
--     every public table with a `user_id` column, so billing_customers names its owner `account_id`
--     (set to null when the account goes) and subscriptions and transactions hang off
--     `customer_id`. billing_checkouts and billing_entitlements have `user_id` and go with the
--     account.
--   * Server only. RLS is forced with no policy, and public, anon and authenticated hold no grant
--     on any table or function here, so no signed-in user can read billing rows or give themselves
--     access. service_role may delete only what goes with an account.
--   * No email, name, health data or raw provider payload has a column here.
--   * billing_claim_events leases unprocessed events; two runs at once never get the same event.
--   * billing_apply_subscription writes one provider state and the access it gives in ONE
--     transaction. An older state never replaces a newer one, a repeat changes nothing, and a
--     caller that read the provider before someone else wrote gets 'conflict' and reads again. It
--     takes the same per-account lock as delete_account, so the two cannot deadlock, and access is
--     never written for an account that is being deleted.
--
-- Money is in minor units (cents) and signed: a refund is negative.
-- Live-safe: new, empty tables and new functions; no existing table is altered.
-- Apply order: BEFORE the code that carries it, even with membership off: the nightly backup
-- (lib/server/backup-tables.ts) reads these tables and fails when one is missing.
-- Down: supabase/migrations/down/20270201090000_membership.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.billing_customers (
  id uuid primary key default gen_random_uuid(),
  account_id uuid unique references auth.users(id) on delete set null,
  provider text not null,
  customer_ref text not null unique,
  mode text not null check (mode in ('test', 'live')),
  created_at timestamptz not null default now()
);
comment on table public.billing_customers is
  'One provider customer per account. account_id becomes null when the account is deleted; the row stays for bookkeeping.';

create table public.billing_checkouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tier text not null check (tier in ('individual', 'household')),
  price_ref text not null,
  request_key text not null unique,
  session_ref text unique,
  state text not null default 'open' check (state in ('open', 'completed', 'expired', 'failed')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
comment on table public.billing_checkouts is
  'Checkout attempts. session_ref is null until the provider answers. An open row past expires_at must be marked expired before the account can start another.';
create index billing_checkouts_user on public.billing_checkouts (user_id);
create unique index billing_checkouts_one_open on public.billing_checkouts (user_id) where state = 'open';

create table public.billing_events (
  provider text not null,
  event_ref text not null,
  event_type text not null,
  object_ref text not null,
  mode text not null check (mode in ('test', 'live')),
  occurred_at timestamptz not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  outcome text,
  retry_at timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  lease_until timestamptz,
  primary key (provider, event_ref)
);
comment on table public.billing_events is
  'Verified provider events, once each, without their payload. processed_at null = still to do.';
create index billing_events_waiting on public.billing_events (received_at) where processed_at is null;

create table public.billing_subscriptions (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.billing_customers(id) on delete restrict,
  provider text not null,
  mode text not null check (mode in ('test', 'live')),
  subscription_ref text not null unique,
  price_ref text not null,
  tier text not null check (tier in ('individual', 'household')),
  state text not null check (state in ('pending', 'active', 'grace', 'suspended', 'expired')),
  paid_through timestamptz,
  cancel_at_end boolean not null default false,
  started_at timestamptz not null,
  payment_failed_at timestamptz,
  grace_until timestamptz,
  ended_at timestamptz,
  provider_updated_at timestamptz not null,
  revision bigint not null default 1 check (revision > 0)
);
comment on table public.billing_subscriptions is
  'The last known state of each subscription. Written through billing_apply_subscription. revision also rises when only the access changed; started_at never changes.';
create index billing_subscriptions_customer on public.billing_subscriptions (customer_id);

create table public.billing_entitlements (
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null check (feature in
    ('advanced_reports', 'adaptive_coaching', 'price_optimization', 'shared_planning')),
  source_ref uuid not null,
  mode text not null check (mode in ('test', 'live')),
  source_kind text not null check (source_kind in ('subscription', 'grant')),
  valid_from timestamptz not null,
  valid_until timestamptz,
  revoked_at timestamptz,
  revision bigint not null default 1 check (revision > 0),
  primary key (user_id, feature, source_ref),
  -- Access from a subscription always ends by itself, even if no later event arrives.
  check (source_kind <> 'subscription' or (valid_until is not null and isfinite(valid_until)))
);
comment on table public.billing_entitlements is
  'Paid features per account. Access counts only when mode is the mode of this server, revoked_at is null and now is in [valid_from, valid_until): a test purchase never gives access on a live server. source_ref is the billing_subscriptions id when source_kind is subscription.';

create table public.billing_transactions (
  provider text not null,
  transaction_ref text not null,
  customer_id uuid references public.billing_customers(id) on delete restrict,
  mode text not null check (mode in ('test', 'live')),
  kind text not null check (kind in ('charge', 'refund', 'dispute', 'fee', 'payout', 'adjustment')),
  status text not null check (status in ('pending', 'available', 'failed')),
  source_ref text,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  gross_minor bigint not null,
  fee_minor bigint not null default 0,
  tax_minor bigint not null default 0,
  net_minor bigint not null,
  occurred_at timestamptz not null,
  available_at timestamptz,
  payout_ref text,
  recorded_at timestamptz not null default now(),
  primary key (provider, transaction_ref)
);
comment on table public.billing_transactions is
  'Money movements in signed minor units. customer_id is null for movements of no single customer, such as a payout.';
create index billing_transactions_customer on public.billing_transactions (customer_id);
create index billing_transactions_occurred on public.billing_transactions (occurred_at);

create table public.billing_reconciliation (
  provider text not null,
  mode text not null check (mode in ('test', 'live')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  expected_minor bigint not null,
  observed_minor bigint,
  state text not null default 'pending' check (state in ('pending', 'matched', 'mismatched')),
  checked_at timestamptz,
  primary key (provider, mode, period_start, period_end, currency),
  check (period_end > period_start)
);
comment on table public.billing_reconciliation is
  'Recorded money against the provider''s own total, per provider, mode, period and currency.';

do $$
declare t text;
begin
  foreach t in array array['billing_customers', 'billing_checkouts', 'billing_events',
    'billing_subscriptions', 'billing_entitlements', 'billing_transactions', 'billing_reconciliation'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update on table public.%I to service_role', t);
  end loop;
end $$;
grant delete on table public.billing_checkouts, public.billing_entitlements to service_role;

-- Hands out up to p_limit unprocessed events and leases them for p_lease_seconds. An event comes
-- back once its lease or retry_at has passed. The caller sets processed_at and outcome, or retry_at,
-- only `where attempts = <the number it was given> and processed_at is null`.
create function public.billing_claim_events(p_limit integer, p_lease_seconds integer)
  returns setof public.billing_events
  language plpgsql security invoker set search_path = '' as $$
begin
  if p_limit is null or p_limit not between 1 and 100
     or p_lease_seconds is null or p_lease_seconds not between 10 and 900 then
    raise exception 'billing_claim_invalid' using errcode = '22023';
  end if;
  return query
    with due as (
      select e.provider, e.event_ref from public.billing_events e
       where e.processed_at is null
         and (e.lease_until is null or e.lease_until <= now())
         and (e.retry_at is null or e.retry_at <= now())
       order by e.received_at
       limit p_limit
         for update skip locked
    )
    update public.billing_events e
       set attempts = e.attempts + 1, lease_until = now() + make_interval(secs => p_lease_seconds)
      from due where e.provider = due.provider and e.event_ref = due.event_ref
    returning e.*;
end $$;
comment on function public.billing_claim_events(integer, integer) is
  'Leases unprocessed billing events; concurrent callers never get the same one. The caller finishes or delays an event only where attempts = the number it was given and processed_at is null. Service role only.';

-- Records one provider state of a subscription and makes its account's access match p_features.
-- p_expected_revision is the stored revision the caller saw BEFORE it asked the provider, 0 when no
-- row was there. Provider times are whole seconds, so time alone cannot order two reads.
-- Answers 'applied', 'unchanged' (the same state again), 'stale' (older than what is stored) or
-- 'conflict' (the stored revision is another one: read both again). The last two change nothing.
create function public.billing_apply_subscription(
  p_expected_revision bigint, p_provider text, p_mode text, p_customer_ref text, p_subscription_ref text, p_price_ref text,
  p_tier text, p_state text, p_paid_through timestamptz, p_cancel_at_end boolean,
  p_started_at timestamptz, p_payment_failed_at timestamptz, p_grace_until timestamptz, p_ended_at timestamptz,
  p_provider_updated_at timestamptz, p_features text[], p_access_until timestamptz
) returns table (status text, subscription_id uuid, revision bigint)
  language plpgsql security invoker set search_path = '' as $$
declare
  v_account uuid;
  v_customer public.billing_customers%rowtype;
  v_old public.billing_subscriptions%rowtype;
  v_new public.billing_subscriptions%rowtype;
  v_features text[] := coalesce(p_features, '{}');
  v_changed boolean;
  v_rows integer;
begin
  if p_expected_revision is null or p_expected_revision < 0
     or p_provider_updated_at is null or p_started_at is null
     or (cardinality(v_features) > 0 and (p_access_until is null or not isfinite(p_access_until) or p_state is null
         or p_state not in ('active', 'grace'))) then
    raise exception 'billing_subscription_invalid' using errcode = '22023';
  end if;

  -- The account lock first (the one delete_account takes), then the customer row.
  select c.account_id into v_account from public.billing_customers c where c.customer_ref = p_customer_ref;
  if v_account is not null then
    perform pg_advisory_xact_lock(hashtextextended('delete_account:' || v_account::text, 0));
  end if;
  select c.* into v_customer from public.billing_customers c
   where c.customer_ref = p_customer_ref and c.provider = p_provider and c.mode = p_mode
     for update;
  if not found then
    raise exception 'billing_customer_unknown' using errcode = 'P0001';
  end if;
  -- Linked to another account since the first read: its lock is not held, so the caller retries.
  if v_customer.account_id is not null and v_customer.account_id is distinct from v_account then
    raise exception 'billing_customer_moved' using errcode = '40001';
  end if;

  select s.* into v_old from public.billing_subscriptions s
   where s.subscription_ref = p_subscription_ref for update;
  if found then
    if v_old.customer_id <> v_customer.id then
      raise exception 'billing_subscription_conflict' using errcode = 'P0001';
    end if;
    if v_old.provider_updated_at > p_provider_updated_at then
      return query select 'stale'::text, v_old.id, v_old.revision;
      return;
    end if;
    v_new := v_old;
  else
    v_new.id := gen_random_uuid();
    v_new.revision := 0;
    v_new.started_at := p_started_at;
  end if;
  if v_new.revision <> p_expected_revision then
    return query select 'conflict'::text, v_old.id, v_new.revision;
    return;
  end if;

  v_new.customer_id := v_customer.id;
  v_new.provider := p_provider;
  v_new.mode := p_mode;
  v_new.subscription_ref := p_subscription_ref;
  v_new.price_ref := p_price_ref;
  v_new.tier := p_tier;
  v_new.state := p_state;
  v_new.paid_through := p_paid_through;
  v_new.cancel_at_end := coalesce(p_cancel_at_end, false);
  v_new.payment_failed_at := p_payment_failed_at;
  v_new.grace_until := p_grace_until;
  v_new.ended_at := p_ended_at;
  v_new.provider_updated_at := p_provider_updated_at;
  v_changed := v_new is distinct from v_old;

  -- A deleted account keeps its bookkeeping below and gets no access.
  if v_customer.account_id is not null then
    update public.billing_entitlements e
       set revoked_at = p_provider_updated_at, revision = e.revision + 1
     where e.user_id = v_customer.account_id and e.source_ref = v_new.id
       and e.revoked_at is null and e.feature <> all (v_features);
    get diagnostics v_rows = row_count;
    v_changed := v_changed or v_rows > 0;
    insert into public.billing_entitlements as e
      (user_id, feature, source_ref, mode, source_kind, valid_from, valid_until)
    select v_customer.account_id, f, v_new.id, v_customer.mode, 'subscription', p_provider_updated_at, p_access_until
      from (select distinct unnest(v_features) as f) wanted order by f
    on conflict (user_id, feature, source_ref) do update
      set valid_until = excluded.valid_until, revoked_at = null, revision = e.revision + 1
      where e.revoked_at is not null or e.valid_until is distinct from excluded.valid_until;
    get diagnostics v_rows = row_count;
    v_changed := v_changed or v_rows > 0;
  end if;

  if v_changed then
    v_new.revision := v_new.revision + 1;
  end if;
  if v_old.id is null then
    insert into public.billing_subscriptions select v_new.*;
  elsif v_changed then
    update public.billing_subscriptions s
       set price_ref = v_new.price_ref, tier = v_new.tier, state = v_new.state,
           paid_through = v_new.paid_through, cancel_at_end = v_new.cancel_at_end,
           payment_failed_at = v_new.payment_failed_at, grace_until = v_new.grace_until,
           ended_at = v_new.ended_at, provider_updated_at = v_new.provider_updated_at,
           revision = v_new.revision
     where s.id = v_new.id;
  end if;

  return query select case when v_changed then 'applied' else 'unchanged' end, v_new.id, v_new.revision;
end $$;
comment on function public.billing_apply_subscription(bigint, text, text, text, text, text, text,
  text, timestamptz, boolean, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, text[],
  timestamptz) is
  'Writes one provider subscription state and the access it gives, atomically and in order. Service role only.';

revoke all on function public.billing_claim_events(integer, integer) from public, anon, authenticated;
grant execute on function public.billing_claim_events(integer, integer) to service_role;
revoke all on function public.billing_apply_subscription(bigint, text, text, text, text, text, text,
  text, timestamptz, boolean, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, text[],
  timestamptz)
  from public, anon, authenticated;
grant execute on function public.billing_apply_subscription(bigint, text, text, text, text, text, text,
  text, timestamptz, boolean, timestamptz, timestamptz, timestamptz, timestamptz, timestamptz, text[],
  timestamptz)
  to service_role;
