-- Dedicated local-only schema for prototype saved routines (NOT a production migration).
-- Applied by the local prototype and disposable CI launchers. Safe to re-run.
--
--   * Keyed by (user_id, id): two accounts never collide on or reveal each other's routine UUIDs.
--   * Owner-only RLS for authenticated (select, insert, update). No delete grant; no anon access.
--   * Simple check constraints mirror the server contract (1-60 trimmed name, 1-12 non-null exercises,
--     rev >= 1).

begin;

set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.prototype_routines (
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

comment on table public.prototype_routines is
  'Local prototype only: account-scoped saved workout routines with revision CAS. Owner select/insert/update.';

create index if not exists prototype_routines_user_created
  on public.prototype_routines (user_id, created_at, id);

alter table public.prototype_routines enable row level security;

drop policy if exists prototype_routines_owner_read on public.prototype_routines;
create policy prototype_routines_owner_read on public.prototype_routines
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists prototype_routines_owner_insert on public.prototype_routines;
create policy prototype_routines_owner_insert on public.prototype_routines
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists prototype_routines_owner_update on public.prototype_routines;
create policy prototype_routines_owner_update on public.prototype_routines
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.prototype_routines from public, anon, authenticated;
grant select, insert, update on table public.prototype_routines to authenticated;
grant all privileges on table public.prototype_routines to service_role;

notify pgrst, 'reload schema';

commit;
