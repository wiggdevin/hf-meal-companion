-- Membership emails: which notice went to which account, and which addresses get no more email.
-- Nothing reads these tables until membership is on and email is set up.
--
--   * email_deliveries has one row per notice, and notice_key keeps a repeated or overlapping run from
--     sending it twice. It has a `user_id`, so public.delete_account removes the rows with the account.
--   * email_suppressions holds a SHA-256 of the address, never the address. It stays when an account is
--     deleted, so that a new account with the same address is not written to again.
--   * membership_claim_notice finds the next notice that is due and leases it, in one transaction.
--   * Server only: RLS is forced with no policy, and public, anon and authenticated hold no grant.
--
-- Live-safe: new, empty tables and a new function; no existing table is altered.
-- Apply order: after 20270201090000 and BEFORE the code that carries it, even with membership off: the
-- nightly backup (lib/server/backup-tables.ts) reads these tables and fails when one is missing.
-- Down: supabase/migrations/down/20270201090100_email_delivery.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.email_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  template text not null check (template in ('payment_failed', 'cancel_scheduled', 'membership_ended')),
  notice_key text not null unique,
  state text not null default 'sending' check (state in
    ('sending', 'sent', 'delivered', 'bounced', 'complained', 'suppressed', 'failed', 'unknown')),
  attempts integer not null default 1 check (attempts > 0),
  lease_until timestamptz not null,
  provider_ref text unique,
  error_code text check (error_code ~ '^[a-z0-9_]{1,100}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.email_deliveries is
  'One row per membership notice, without address or text. "sending" is tried again after lease_until; "unknown" was never confirmed and is not sent again.';
create index email_deliveries_user on public.email_deliveries (user_id);
create index email_deliveries_sending on public.email_deliveries (created_at) where state = 'sending';

create table public.email_suppressions (
  address_hash text primary key check (address_hash ~ '^[0-9a-f]{64}$'),
  reason text not null check (reason in ('bounce', 'complaint')),
  created_at timestamptz not null default now()
);
comment on table public.email_suppressions is
  'Addresses that bounced for good or complained, as SHA-256 of the trimmed address in lower case. Nothing is sent to them.';

do $$
declare t text;
begin
  foreach t in array array['email_deliveries', 'email_suppressions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select, insert, update on table public.%I to service_role', t);
  end loop;
end $$;
grant delete on table public.email_deliveries to service_role;

-- Leases the next due notice of one provider mode, or returns no row. The caller settles it only
-- `where attempts = <the number it was given> and state = 'sending'`.
--   payment_failed    a payment failed and access still goes on until grace_until. Once per failure.
--   cancel_scheduled  the membership will not renew. Once per paid period.
--   membership_ended  it ended in the last three days, it once gave access, and no other one runs.
-- An unsettled notice comes back after its lease, but only while it is still due and less than 23 hours
-- old: the provider recognises a repeated idempotency key for 24 hours. After that it is "unknown".
create function public.membership_claim_notice(p_mode text, p_lease_seconds integer)
  returns table (delivery_id uuid, user_id uuid, template text, until_at timestamptz, attempts integer)
  language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if p_mode is null or p_mode not in ('test', 'live')
     or p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'membership_notice_invalid' using errcode = '22023';
  end if;

  update public.email_deliveries d set state = 'unknown', updated_at = now()
   where d.state = 'sending' and d.lease_until <= now() and d.created_at <= now() - interval '23 hours';

  return query
    with due as (
      select c.account_id, n.template, n.until_at,
             n.template || ':' || s.id || ':' || extract(epoch from n.occasion)::bigint as notice_key
        from public.billing_subscriptions s
        join public.billing_customers c on c.id = s.customer_id
        cross join lateral (
          select 'payment_failed'::text as template, s.grace_until as until_at, s.payment_failed_at as occasion
           where s.state = 'grace' and s.payment_failed_at is not null and s.grace_until > now()
          union all
          select 'cancel_scheduled', s.paid_through, s.paid_through
           where s.state = 'active' and s.cancel_at_end and s.ended_at is null and s.paid_through > now()
          union all
          select 'membership_ended', s.ended_at, s.ended_at
           where s.state = 'expired' and s.ended_at between now() - interval '3 days' and now()
             and exists (select 1 from public.billing_entitlements e
                          where e.user_id = c.account_id and e.source_ref = s.id)
             and not exists (select 1 from public.billing_subscriptions o
                              where o.customer_id = s.customer_id and o.state in ('active', 'grace'))
        ) n
       where s.mode = p_mode and c.account_id is not null
    ), next as (
      select due.* from due
        left join public.email_deliveries d on d.notice_key = due.notice_key
       where d.id is null or (d.state = 'sending' and d.lease_until <= now())
       order by d.created_at nulls first, due.notice_key
       limit 1
    )
    insert into public.email_deliveries as d (user_id, template, notice_key, lease_until)
    select next.account_id, next.template, next.notice_key, now() + make_interval(secs => p_lease_seconds) from next
    on conflict (notice_key) do update
      set attempts = d.attempts + 1, lease_until = excluded.lease_until, updated_at = now()
      where d.state = 'sending' and d.lease_until <= now()
    returning d.id, d.user_id, d.template, (select next.until_at from next), d.attempts;
end $$;
comment on function public.membership_claim_notice(text, integer) is
  'Leases the next membership notice that is due; concurrent callers never get the same one. Service role only.';

revoke all on function public.membership_claim_notice(text, integer) from public, anon, authenticated;
grant execute on function public.membership_claim_notice(text, integer) to service_role;
