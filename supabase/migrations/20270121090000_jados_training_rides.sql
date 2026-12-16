-- JADOS: first-class cycling ride sessions on public.training_sessions.
--
--   * Widens public.training_sessions.kind to allow 'ride' alongside 'lift' and 'run'.
--   * Widens training_sessions_lift_distance so both 'run' and 'ride' may carry distance_m while
--     'lift' still refuses non-null distance_m.
--   * Leaves RLS, grants, indexes, store_training_session and health_workouts untouched.
--
-- Idempotent: can run again over an earlier copy of itself.
-- Must reach production BEFORE the code that writes 'ride' sessions merges.
-- Down: supabase/migrations/down/20270121090000_jados_training_rides.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.training_sessions drop constraint if exists training_sessions_kind_check;
alter table public.training_sessions add constraint training_sessions_kind_check
  check (kind in ('lift', 'run', 'ride'));

alter table public.training_sessions drop constraint if exists training_sessions_lift_distance;
alter table public.training_sessions add constraint training_sessions_lift_distance
  check (kind in ('run', 'ride') or distance_m is null);
