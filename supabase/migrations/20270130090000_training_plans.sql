-- The training plan a person follows, in their account: until now it was kept on one phone only.
--
--   * training_plans: at most one row per account. `program` is the four-week program and `week` the
--     week it (or the person) put on the calendar, both in the phone's own form
--     (`lib/training/active-program.ts`, `lib/training/schedule.ts`). Both null: the person removed
--     their plan, which is not the same as never having saved one (no row).
--   * `rev` is the compare-and-swap the server writes with: a phone that has not seen the newest
--     plan cannot write over it unknowingly.
--   * RLS: owner-only select, insert and update for authenticated (no delete grant; the row goes with
--     the account). Nothing for anon.
--
-- Live-safe: one new empty table; no existing table or function changes. It can run again.
-- Must reach production before the code that uses it merges: the nightly backup reads every table on
-- its list, and /api/training/plan answers 503 until the table is there.
-- Down: supabase/migrations/down/20270130090000_training_plans.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.training_plans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  program jsonb check (jsonb_typeof(program) = 'object' and octet_length(program::text) <= 65536),
  week jsonb check (jsonb_typeof(week) = 'object' and octet_length(week::text) <= 1024),
  rev integer not null default 1 check (rev >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.training_plans is
  'The program and week an account trains by, one row per account with revision CAS. Owner select/insert/update.';

alter table public.training_plans enable row level security;

drop policy if exists training_plans_owner_read on public.training_plans;
create policy training_plans_owner_read on public.training_plans
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists training_plans_owner_insert on public.training_plans;
create policy training_plans_owner_insert on public.training_plans
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists training_plans_owner_update on public.training_plans;
create policy training_plans_owner_update on public.training_plans
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on table public.training_plans from public, anon, authenticated;
grant select, insert, update on table public.training_plans to authenticated;
grant all privileges on table public.training_plans to service_role;
