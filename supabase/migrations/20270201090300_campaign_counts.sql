-- Campaign counts: how many visits, signups, checkouts and first payments each campaign link brought.
-- Nothing calls this until membership is switched on.
--
--   * campaign_visits holds a number per week and campaign. No visitor, address, device or time of day.
--   * campaign_signups holds which campaign link a new account came through, and goes with the account.
--     Checkouts and payments need no record of their own: they are read from the billing tables.
--   * campaign_funnel is the only way out. It answers for one whole week that is over, so two answers
--     can never be subtracted from each other to see a single day, and it returns null for every
--     count below 10, zero included.
--   * Server only. RLS is forced with no policy, and no user role holds a grant on a table or
--     function here. service_role may only read the tables (for the backup); it writes through the
--     functions.
--
-- Live-safe: new, empty tables and new functions; no existing table is altered.
-- Apply order: after 20270201090000_membership.sql and BEFORE the code that carries it, even with
-- membership off: the nightly backup (lib/server/backup-tables.ts) reads these tables.
-- Down: supabase/migrations/down/20270201090300_campaign_counts.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.campaign_visits (
  week_start date not null check (extract(isodow from week_start) = 1),
  campaign_ref text not null check (campaign_ref = 'none' or campaign_ref ~ '^campaign_[0-9a-f]{32}$'),
  visits bigint not null check (visits > 0),
  primary key (week_start, campaign_ref)
);
comment on table public.campaign_visits is
  'Visits per week (Monday, UTC) and campaign link; ''none'' is a visit without one. Holds nothing about the visitor.';

create table public.campaign_signups (
  user_id uuid primary key references auth.users(id) on delete cascade,
  campaign_ref text not null check (campaign_ref ~ '^campaign_[0-9a-f]{32}$')
);
comment on table public.campaign_signups is
  'The campaign link a new account came through. The first one stays. Removed with the account.';

do $$
declare t text;
begin
  foreach t in array array['campaign_visits', 'campaign_signups'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to service_role', t);
  end loop;
end $$;

-- Anyone can make up a campaign reference, so a week holds at most 200 of them; a visit with a further
-- one counts as a visit without a campaign.
create function public.campaign_count_visit(p_campaign_ref text) returns void
  language plpgsql security definer set search_path = '' as $$
declare
  v_week date := date_trunc('week', now() at time zone 'UTC')::date;
  v_ref text := coalesce(p_campaign_ref, 'none');
begin
  if v_ref <> 'none'
     and not exists (select 1 from public.campaign_visits v where v.week_start = v_week and v.campaign_ref = v_ref)
     and (select count(*) from public.campaign_visits v where v.week_start = v_week and v.campaign_ref <> 'none') >= 200 then
    v_ref := 'none';
  end if;
  insert into public.campaign_visits as v (week_start, campaign_ref, visits) values (v_week, v_ref, 1)
    on conflict (week_start, campaign_ref) do update set visits = v.visits + 1;
end $$;
comment on function public.campaign_count_visit(text) is
  'Adds one visit to this week''s number for a campaign, or for no campaign when null. Service role only.';

-- Only an account made in the last day: an older one did not come through this link.
create function public.campaign_note_signup(p_user_id uuid, p_campaign_ref text) returns void
  language sql security definer set search_path = '' as $$
  insert into public.campaign_signups (user_id, campaign_ref)
  select u.id, p_campaign_ref from auth.users u
   where u.id = p_user_id and u.created_at > now() - interval '1 day'
  on conflict (user_id) do nothing;
$$;
comment on function public.campaign_note_signup(uuid, text) is
  'Remembers the campaign link of an account made in the last day, once. Service role only.';

-- Each step counts in the week it happened: accounts made (and confirmed), accounts that opened their
-- first checkout, accounts whose first charge went through. Accounts deleted since are not counted.
-- A campaign with fewer than 10 in every column is left out.
create function public.campaign_funnel(p_week_start date, p_mode text)
  returns table (campaign_ref text, visits bigint, signups bigint, checkouts bigint, paid bigint)
  language plpgsql stable security definer set search_path = '' as $$
declare
  v_from timestamptz := p_week_start::timestamp at time zone 'UTC';
  v_to timestamptz := (p_week_start + 7)::timestamp at time zone 'UTC';
begin
  if p_week_start is null or extract(isodow from p_week_start) <> 1 or v_to > now()
     or p_mode is null or p_mode not in ('test', 'live') then
    raise exception 'campaign_funnel_invalid' using errcode = '22023';
  end if;
  return query
    with reached as (
      select 'signup' as step, u.id as user_id from auth.users u
       where u.created_at >= v_from and u.created_at < v_to
         and (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
      union all
      select 'checkout', k.user_id from public.billing_checkouts k
       where k.session_ref is not null
       group by k.user_id having min(k.created_at) >= v_from and min(k.created_at) < v_to
      union all
      select 'paid', c.account_id from public.billing_transactions t
        join public.billing_customers c on c.id = t.customer_id
       where c.account_id is not null and t.mode = p_mode and t.kind = 'charge' and t.status <> 'failed' and t.gross_minor > 0
       group by c.account_id having min(t.occurred_at) >= v_from and min(t.occurred_at) < v_to
    ), counted as (
      select v.campaign_ref as ref, 'visit' as step, v.visits as n from public.campaign_visits v where v.week_start = p_week_start
      union all
      select coalesce(s.campaign_ref, 'none'), r.step, count(*) from reached r
        left join public.campaign_signups s on s.user_id = r.user_id group by 1, 2
    ), shown as (
      select nullif(c.ref, 'none') as ref,
             max(c.n) filter (where c.step = 'visit') as visits, max(c.n) filter (where c.step = 'signup') as signups,
             max(c.n) filter (where c.step = 'checkout') as checkouts, max(c.n) filter (where c.step = 'paid') as paid
        from counted c where c.n >= 10 group by c.ref
    )
    select s.ref, s.visits, s.signups, s.checkouts, s.paid from shown s
     order by s.visits desc nulls last, s.ref limit 500;
end $$;
comment on function public.campaign_funnel(date, text) is
  'Counts per campaign for one finished week. Null = below 10, zero included. Service role only.';

revoke all on function public.campaign_count_visit(text) from public, anon, authenticated;
revoke all on function public.campaign_note_signup(uuid, text) from public, anon, authenticated;
revoke all on function public.campaign_funnel(date, text) from public, anon, authenticated;
grant execute on function public.campaign_count_visit(text) to service_role;
grant execute on function public.campaign_note_signup(uuid, text) to service_role;
grant execute on function public.campaign_funnel(date, text) to service_role;
