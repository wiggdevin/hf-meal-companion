-- One private snapshot per owner. A null snapshot clears the data but retains the revision fence.
set local lock_timeout = '3s';
set local statement_timeout = '30s';
create table if not exists public.health_routines (
  user_id uuid primary key references auth.users(id) on delete cascade,
  snapshot jsonb check (jsonb_typeof(snapshot) = 'object' and octet_length(snapshot::text) <= 393216),
  rev integer not null default 1 check (rev >= 1),
  updated_at timestamptz not null default now()
);
alter table public.health_routines enable row level security;
drop policy if exists health_routines_rw on public.health_routines;
create policy health_routines_rw on public.health_routines
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on table public.health_routines from public, anon, authenticated;
grant select, insert, update on table public.health_routines to authenticated;
grant all privileges on table public.health_routines to service_role;
