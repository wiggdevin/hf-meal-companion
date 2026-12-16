-- Reverse of 20270122090000_jados_workout_tracks.sql. Deploy the code that no longer reads
-- or writes workout_tracks first. Leaves health_workouts intact.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.save_workout_track(
  uuid, text, uuid, text, timestamptz, timestamptz, text, numeric, jsonb
);
drop table if exists public.workout_tracks;
