-- Partner referrals: which partner's link brought a new account, and under which terms.
-- Nothing calls this until membership is switched on, and nothing here pays anybody.
--
--   * One row per account, the first partner stays. The terms are copied into the row, because a later
--     agreement must not change what an earlier referral earns.
--   * No payment is stored or changed here. What a referral earned is worked out from
--     billing_transactions every time, so an event that comes twice cannot count twice.
--   * An account that never became a customer takes its row with it when it is deleted. The row of a
--     customer stays as bookkeeping: it loses the account and keeps only the billing customer.
--     public.delete_account deletes the rows with a user_id before it deletes the account, while the
--     billing customer still names the account; that is when the trigger below moves the link over.
--   * partner_movements returns no account, customer or provider reference that can be looked up
--     elsewhere: the charge behind a movement leaves as a number inside its referral, null when not known.
--   * Server only. RLS is forced with no policy, and no user role holds a grant on the table or a
--     function here. service_role may only read the table (for the backup); it writes through the function.
--
--   * billing_transactions gets one empty column, charge_ref, because a refund or a dispute has to be taken
--     from the payment it belongs to. The payment code and the reconciliation fill it. While it is
--     missing, the commission of that customer is held back.
--
-- Live-safe: a new, empty table, new functions, and a nullable column without a default.
-- Apply order: after 20270201090000_membership.sql and BEFORE the code that carries it, even with
-- membership off: the nightly backup (lib/server/backup-tables.ts) reads this table.
-- Down: supabase/migrations/down/20270201090400_partner_referrals.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.billing_transactions add column charge_ref text;
comment on column public.billing_transactions.charge_ref is
  'The provider''s charge behind a charge, refund or dispute. Null for every other kind, and while it is not known.';

create table public.partner_referrals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete cascade,
  -- A billing_customers id. No foreign key, so that this file adds nothing to the payment tables; the server
  -- may not delete a customer.
  customer_id uuid unique,
  partner_ref text not null check (length(partner_ref) <= 64 and partner_ref ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
  agreement_ref text not null check (length(agreement_ref) <= 64 and agreement_ref ~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$'),
  rate_bps integer not null check (rate_bps between 0 and 10000),
  hold_days integer not null check (hold_days between 1 and 365),
  valid_until timestamptz not null,
  referred_at timestamptz not null default now(),
  check (num_nonnulls(user_id, customer_id) = 1),
  check (valid_until > referred_at)
);
comment on table public.partner_referrals is
  'The partner whose link brought an account, once, with the terms of that moment. user_id while the account exists; customer_id instead once a customer''s account was deleted.';

alter table public.partner_referrals enable row level security;
alter table public.partner_referrals force row level security;
revoke all on table public.partner_referrals from public, anon, authenticated, service_role;
grant select on table public.partner_referrals to service_role;

create function public._partner_referral_keep() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare
  v_customer uuid;
begin
  if old.user_id is null then return old; end if;
  select c.id into v_customer from public.billing_customers c where c.account_id = old.user_id;
  if v_customer is null then return old; end if;
  update public.partner_referrals set user_id = null, customer_id = v_customer where id = old.id;
  return null; -- The row stays, without its account.
end $$;
comment on function public._partner_referral_keep() is
  'Keeps the referral of a paying customer as bookkeeping when the account is deleted.';
create trigger partner_referrals_keep before delete on public.partner_referrals
  for each row execute function public._partner_referral_keep();

-- Only an account made in the last day that was never a customer: another one did not come through this link.
create function public.partner_note_referral(
  p_user_id uuid, p_partner_ref text, p_agreement_ref text, p_rate_bps integer, p_hold_days integer, p_valid_until timestamptz
) returns void
  language sql security definer set search_path = '' as $$
  insert into public.partner_referrals (user_id, partner_ref, agreement_ref, rate_bps, hold_days, valid_until)
  select u.id, p_partner_ref, p_agreement_ref, p_rate_bps, p_hold_days, p_valid_until from auth.users u
   where u.id = p_user_id and u.created_at > now() - interval '1 day' and p_valid_until > now()
     and not exists (select 1 from public.billing_customers c where c.account_id = u.id)
  on conflict (user_id) do nothing;
$$;
comment on function public.partner_note_referral(uuid, text, text, integer, integer, timestamptz) is
  'Remembers the partner link of an account made in the last day, once, with its terms. Service role only.';

-- Every referral made before p_before with its customer's payments, refunds and disputes before p_before.
-- One statement, so one state of the database, and one value, so no row limit cuts it off.
create function public.partner_movements(p_mode text, p_before timestamptz) returns jsonb
  language plpgsql stable security definer set search_path = '' as $$
begin
  if p_before is null or p_before > now() or p_mode is null or p_mode not in ('test', 'live') then
    raise exception 'partner_movements_invalid' using errcode = '22023';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
        'partner_ref', r.partner_ref, 'agreement_ref', r.agreement_ref, 'rate_bps', r.rate_bps, 'hold_days', r.hold_days,
        'valid_until', r.valid_until, 'referred_at', r.referred_at, 'movements', coalesce(m.list, '[]'::jsonb))), '[]'::jsonb)
      from public.partner_referrals r
      left join public.billing_customers c on (c.id = r.customer_id or c.account_id = r.user_id) and c.mode = p_mode
      left join lateral (
        select jsonb_agg(jsonb_build_object('kind', t.kind, 'payment', t.payment, 'currency', t.currency,
            'gross_minor', t.gross_minor, 'tax_minor', t.tax_minor, 'at', t.occurred_at, 'available_at', t.available_at)) as list
          from (
            select b.*, case when k.charge is not null then dense_rank() over (order by b.provider, k.charge) end as payment
              from public.billing_transactions b
              cross join lateral (select coalesce(b.charge_ref, case when b.kind = 'charge' then b.source_ref end) as charge) k
             where b.customer_id = c.id and b.mode = p_mode and b.occurred_at < p_before
               and b.kind in ('charge', 'refund', 'dispute') and b.status <> 'failed'
          ) t
      ) m on true
     where r.referred_at < p_before
  );
end $$;
comment on function public.partner_movements(text, timestamptz) is
  'Referrals with the payments behind them, without an account or a provider reference. Service role only.';

revoke all on function public._partner_referral_keep() from public, anon, authenticated, service_role;
revoke all on function public.partner_note_referral(uuid, text, text, integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function public.partner_movements(text, timestamptz) from public, anon, authenticated;
grant execute on function public.partner_note_referral(uuid, text, text, integer, integer, timestamptz) to service_role;
grant execute on function public.partner_movements(text, timestamptz) to service_role;
