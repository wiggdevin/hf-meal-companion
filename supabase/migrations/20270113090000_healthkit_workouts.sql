-- Lane 4 (HealthKit ingest v2, exercise section): a native HealthKit source kind and the workouts
-- table.
--
--   * health_sources.kind gains 'apple_healthkit' (a native iOS client that reads HealthKit
--     directly). The four existing kinds stay, 'manual' included.
--   * health_workouts: one row per workout session, from a vendor (HealthKit, keyed by its UUID)
--     or logged by hand (source_id null, no vendor id). `active_kcal` is the session's own figure
--     and is never added on top of the day's active_energy samples (lib/nutrition/liquid-dynamic.ts
--     dedups by window). Nothing is hard-deleted: a delete stamps `deleted_at`, and a vendor
--     re-send never clears it (health_ingest_record_v2), so a stale copy cannot bring a deleted
--     workout back.
--   * RLS: the owner may select, insert and update their own rows. A row that names a source must
--     name one of the owner's own sources (the insert and update `with check`), so a row cannot
--     point at another account's source. No delete grant: removal is the soft delete.
--
-- Live-safe: one constraint replaced on a small table (health_sources), one new empty table.
-- Must reach production before the code that writes `apple_healthkit` sources or reads workouts
-- merges; until then /api/health/workouts answers 503.
-- Down: supabase/migrations/down/20270113090000_healthkit_workouts.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.health_sources drop constraint if exists health_sources_kind_check;
alter table public.health_sources add constraint health_sources_kind_check
  check (kind in ('apple_health_shortcut', 'health_auto_export', 'oura', 'manual', 'apple_healthkit'));

create table if not exists public.health_workouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid references public.health_sources(id) on delete set null,
  vendor_workout_id text check (vendor_workout_id is null or char_length(vendor_workout_id) between 1 and 200),
  modality text not null check (modality in ('strength', 'endurance', 'hiit', 'recovery', 'other')),
  title text check (title is null or char_length(title) <= 120),
  start_time timestamptz not null,
  end_time timestamptz not null,
  tz text not null default 'UTC',
  active_kcal numeric check (active_kcal is null or (active_kcal >= 0 and active_kcal <= 10000)),
  distance_m numeric check (distance_m is null or distance_m >= 0),
  avg_hr_bpm numeric check (avg_hr_bpm is null or (avg_hr_bpm > 0 and avg_hr_bpm < 300)),
  rpe integer check (rpe is null or (rpe between 1 and 10)),
  notes text check (notes is null or char_length(notes) <= 500),
  vendor_updated_at timestamptz,
  rev integer not null default 1 check (rev >= 1),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time)
);
comment on table public.health_workouts is
  'Lane 4: workout sessions (HealthKit or logged by hand). Owner select/insert/update; delete is a soft delete (deleted_at).';

create unique index if not exists health_workouts_vendor_key on public.health_workouts
  (user_id, source_id, vendor_workout_id)
  where vendor_workout_id is not null and source_id is not null;
create index if not exists health_workouts_user_time on public.health_workouts
  (user_id, start_time desc) where deleted_at is null;
create index if not exists health_workouts_source_idx on public.health_workouts (source_id)
  where source_id is not null;

alter table public.health_workouts enable row level security;
drop policy if exists health_workouts_owner_read on public.health_workouts;
create policy health_workouts_owner_read on public.health_workouts for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists health_workouts_owner_insert on public.health_workouts;
create policy health_workouts_owner_insert on public.health_workouts for insert to authenticated
  with check (user_id = (select auth.uid()) and (source_id is null or exists (
    select 1 from public.health_sources s
     where s.id = source_id and s.user_id = (select auth.uid()))));
drop policy if exists health_workouts_owner_update on public.health_workouts;
create policy health_workouts_owner_update on public.health_workouts for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and (source_id is null or exists (
    select 1 from public.health_sources s
     where s.id = source_id and s.user_id = (select auth.uid()))));
revoke all on table public.health_workouts from public, anon, authenticated;
grant select, insert, update on table public.health_workouts to authenticated;
