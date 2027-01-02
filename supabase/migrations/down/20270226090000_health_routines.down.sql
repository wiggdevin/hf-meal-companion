-- Retire readers first. Requires backup. Drops all saved private snapshots.
set local lock_timeout = '3s';
drop table if exists public.health_routines;
