-- JADOS: account-scoped saved lift routines with revision compare-and-swap.
--
--   * training_routines: one row per saved routine, keyed by (user_id, id) so two accounts never
--     collide on or reveal each other's routine UUIDs.
--   * RLS: owner-only select, insert and update for authenticated (no delete grant; revoked from
--     public and anon). Full privileges granted to service_role.
--   * Check constraints mirror the server contract (1-60 trimmed name, 1-12 non-null exercises,
--     rev >= 1).
--
-- Live-safe: one new empty table and one index; no existing table or function changes.
-- Idempotent: can run again over an earlier copy of itself.
-- Must reach production before the code that reads or writes it merges; until then
-- /api/training/routines answers 503.
-- Down: supabase/migrations/down/20270120090000_jados_training_routines.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.training_routines (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  name text not null check (char_length(name) between 1 and 60 and name = btrim(name)),
  exercises text[] not null check (
    array_ndims(exercises) = 1
    and cardinality(exercises) between 1 and 12
    and array_position(exercises, null) is null
  ),
  rev integer not null default 1 check (rev >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

comment on table public.training_routines is
  'JADOS: account-scoped saved workout routines with revision CAS. Owner select/insert/update.';

create index if not exists training_routines_user_created
  on public.training_routines (user_id, created_at, id);

alter table public.training_routines enable row level security;

drop policy if exists training_routines_owner_read on public.training_routines;
create policy training_routines_owner_read on public.training_routines
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists training_routines_owner_insert on public.training_routines;
create policy training_routines_owner_insert on public.training_routines
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists training_routines_owner_update on public.training_routines;
create policy training_routines_owner_update on public.training_routines
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.training_routines from public, anon, authenticated;
grant select, insert, update on table public.training_routines to authenticated;
grant all privileges on table public.training_routines to service_role;
