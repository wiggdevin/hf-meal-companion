-- JADAS Phase 1 (private account tables & workout idempotency):
--   1. `public.health_workouts.request_id` + unique partial index so manual workout retries replay
--      the existing row instead of duplicating it.
--   2. `public.social_accounts`: owner-only private social account metadata, adult gate birth date
--      & verification flag (DB check forbids `adult_verified = true` for any minor), and tribe.
--   3. `public.social_metric_consents`: explicit per-metric consent for shareable profile badges.
--
-- Live-safe: nullable column + partial unique index + two new empty owner-scoped tables.
-- Down: supabase/migrations/down/20270114090000_jadas_social_private.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.health_workouts
  add column if not exists request_id text;
alter table public.health_workouts
  drop constraint if exists health_workouts_request_id_check;
alter table public.health_workouts
  add constraint health_workouts_request_id_check
  check (request_id is null or char_length(request_id) between 1 and 100);
create unique index if not exists health_workouts_request
  on public.health_workouts (user_id, request_id)
  where request_id is not null;

create table if not exists public.social_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  public_profile_id uuid not null unique default gen_random_uuid(),
  adult_verified boolean not null default false,
  adult_birth_date date,
  adult_verified_at timestamptz,
  tribe text check (tribe is null or tribe in ('sweet', 'salty')),
  social_opted_in boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint social_accounts_adult_check check (
    adult_verified = false
    or (adult_birth_date is not null and adult_birth_date <= (current_date - interval '18 years')::date)
  )
);
comment on table public.social_accounts is
  'JADAS private social account link, adult verification state and tribe preference. Owner select/insert/update; no delete grant.';

alter table public.social_accounts enable row level security;
drop policy if exists social_accounts_rw on public.social_accounts;
create policy social_accounts_rw on public.social_accounts
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
revoke all on table public.social_accounts from public, anon, authenticated;
grant select, insert, update on table public.social_accounts to authenticated;

create table if not exists public.social_metric_consents (
  user_id uuid not null references auth.users(id) on delete cascade,
  metric text not null check (metric in ('weight_milestone', 'avg_meal_cost', 'active_streak')),
  enabled boolean not null default false,
  consent_version integer not null default 1 check (consent_version >= 1),
  enabled_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, metric)
);
comment on table public.social_metric_consents is
  'JADAS per-metric consent toggles for optional profile badges. Owner select/insert/update; no delete grant.';

alter table public.social_metric_consents enable row level security;
drop policy if exists social_metric_consents_rw on public.social_metric_consents;
create policy social_metric_consents_rw on public.social_metric_consents
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
revoke all on table public.social_metric_consents from public, anon, authenticated;
grant select, insert, update on table public.social_metric_consents to authenticated;
