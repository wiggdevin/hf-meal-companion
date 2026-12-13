-- Lane 4: `manual_sleep_logs`, a night of sleep a person logs by hand (hours and a 1-5 quality)
-- when no wearable recorded it. One row per log; `request_id` makes a retried POST idempotent.
-- Sleep is recovery context only: no reader may lower a food target from it
-- (lib/nutrition/liquid-dynamic.ts).
--
-- RLS: the owner may select, insert and update their own rows; a delete is a soft delete
-- (`deleted_at`), so there is no delete grant.
--
-- Live-safe: one new, empty table. Must reach production before the code that reads it merges;
-- until then /api/health/sleep answers 503.
-- Down: supabase/migrations/down/20270113090200_manual_health_entries.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.manual_sleep_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_date date not null,
  start_time timestamptz not null,
  end_time timestamptz not null,
  duration_minutes integer not null check (duration_minutes > 0 and duration_minutes <= 1440),
  quality integer check (quality is null or (quality between 1 and 5)),
  notes text check (notes is null or char_length(notes) <= 500),
  request_id text check (request_id is null or char_length(request_id) between 1 and 100),
  rev integer not null default 1 check (rev >= 1),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time)
);
comment on table public.manual_sleep_logs is
  'Lane 4: sleep logged by hand. Owner select/insert/update; delete is a soft delete. Recovery context only, never a reason to cut food.';

create unique index if not exists manual_sleep_logs_request on public.manual_sleep_logs
  (user_id, request_id) where request_id is not null;
create index if not exists manual_sleep_logs_user_date on public.manual_sleep_logs
  (user_id, local_date desc) where deleted_at is null;

alter table public.manual_sleep_logs enable row level security;
drop policy if exists manual_sleep_logs_owner_read on public.manual_sleep_logs;
create policy manual_sleep_logs_owner_read on public.manual_sleep_logs for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists manual_sleep_logs_owner_insert on public.manual_sleep_logs;
create policy manual_sleep_logs_owner_insert on public.manual_sleep_logs for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists manual_sleep_logs_owner_update on public.manual_sleep_logs;
create policy manual_sleep_logs_owner_update on public.manual_sleep_logs for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on table public.manual_sleep_logs from public, anon, authenticated;
grant select, insert, update on table public.manual_sleep_logs to authenticated;
