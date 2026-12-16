-- JADOS 04a/04b: Shopping price modes, saved home/travel areas, and retailer handoff sessions.
--
--   1. public.shopping_periods.price_mode: 'save_money' | 'balanced' | 'premium' (default 'balanced').
--   2. public.shopping_saved_areas: separates saved 'home' areas from temporary 'travel' areas with
--      independent persistence and instant owner revoke/erase.
--   3. public.shopping_handoff_sessions: audits outbound retailer basket handoff sessions while
--      enforcing `is_order_receipt = false` at the database layer (opening a link is never an order).
--
-- Live-safe: one new non-null column with constant default on shopping_periods and two new empty
-- tables with owner-only RLS, zero anon grants, and FK-covering indexes. Safe to re-run.
-- Deploy order: Apply migration 20270124090000_jados_shopping_modes_and_areas.sql to production BEFORE merging.
-- Down: supabase/migrations/down/20270124090000_jados_shopping_modes_and_areas.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.shopping_periods
  add column if not exists price_mode text not null default 'balanced'
  check (price_mode in ('save_money', 'balanced', 'premium'));

comment on column public.shopping_periods.price_mode is
  'JADOS 04a: shopping price strategy (save_money, balanced, premium). Defaults to balanced.';

create table if not exists public.shopping_saved_areas (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  kind text not null check (kind in ('home', 'travel')),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  query text not null check (char_length(btrim(query)) between 1 and 160),
  lat numeric check (lat is null or (lat between -90 and 90)),
  lng numeric check (lng is null or (lng between -180 and 180)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  check ((lat is null) = (lng is null))
);

comment on table public.shopping_saved_areas is
  'JADOS 04a/A4: account-owned saved home areas and temporary travel areas with independent revoke/erase.';

create index if not exists shopping_saved_areas_user_kind_idx
  on public.shopping_saved_areas (user_id, kind, updated_at desc);

alter table public.shopping_saved_areas enable row level security;

drop policy if exists shopping_saved_areas_owner_select on public.shopping_saved_areas;
create policy shopping_saved_areas_owner_select on public.shopping_saved_areas
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists shopping_saved_areas_owner_insert on public.shopping_saved_areas;
create policy shopping_saved_areas_owner_insert on public.shopping_saved_areas
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists shopping_saved_areas_owner_update on public.shopping_saved_areas;
create policy shopping_saved_areas_owner_update on public.shopping_saved_areas
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists shopping_saved_areas_owner_delete on public.shopping_saved_areas;
create policy shopping_saved_areas_owner_delete on public.shopping_saved_areas
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.shopping_saved_areas from public, anon;
grant select, insert, update, delete on table public.shopping_saved_areas to authenticated;
grant all on table public.shopping_saved_areas to service_role;

create table if not exists public.shopping_handoff_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  period_id uuid not null,
  retailer_key text not null check (char_length(btrim(retailer_key)) between 1 and 64),
  store_place_id text check (store_place_id is null or char_length(btrim(store_place_id)) between 1 and 200),
  channel text not null check (channel in ('pickup', 'delivery', 'in_store')),
  matched_count integer not null default 0 check (matched_count >= 0),
  uncovered_count integer not null default 0 check (uncovered_count >= 0),
  is_order_receipt boolean not null default false check (is_order_receipt = false),
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint shopping_handoff_sessions_period_owner_fk
    foreign key (period_id, user_id) references public.shopping_periods(id, user_id) on delete cascade
);

comment on table public.shopping_handoff_sessions is
  'JADOS 04b: audit trail of outbound retailer basket handoff sessions. Never an order receipt (is_order_receipt = false).';

create index if not exists shopping_handoff_sessions_period_idx
  on public.shopping_handoff_sessions (period_id);

create index if not exists shopping_handoff_sessions_user_period_idx
  on public.shopping_handoff_sessions (user_id, period_id, created_at desc);

alter table public.shopping_handoff_sessions enable row level security;

drop policy if exists shopping_handoff_sessions_owner_select on public.shopping_handoff_sessions;
create policy shopping_handoff_sessions_owner_select on public.shopping_handoff_sessions
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists shopping_handoff_sessions_owner_insert on public.shopping_handoff_sessions;
create policy shopping_handoff_sessions_owner_insert on public.shopping_handoff_sessions
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.shopping_periods p
       where p.id = period_id and p.user_id = (select auth.uid())
    )
  );

drop policy if exists shopping_handoff_sessions_owner_delete on public.shopping_handoff_sessions;
create policy shopping_handoff_sessions_owner_delete on public.shopping_handoff_sessions
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.shopping_handoff_sessions from public, anon;
grant select, insert, delete on table public.shopping_handoff_sessions to authenticated;
grant all on table public.shopping_handoff_sessions to service_role;
