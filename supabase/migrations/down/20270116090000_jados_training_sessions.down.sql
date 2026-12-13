-- Reverse of 20270116090000_jados_training_sessions.sql. Deploy the code that no longer reads
-- training sessions first. Drops every session with its sets, pauses and history. The workouts that
-- finished sessions landed in health_workouts stay.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.store_training_session(jsonb, integer, jsonb, jsonb);
drop table if exists public.training_sessions;
