-- Reverse of 20270113090000_healthkit_workouts.sql. Deploy the code that no longer writes
-- 'apple_healthkit' sources or reads workouts first. Drops every workout. Refuses while an
-- 'apple_healthkit' source row exists (the restored check would reject it): revoke and delete
-- those sources first.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.health_workouts;
alter table public.health_sources drop constraint if exists health_sources_kind_check;
alter table public.health_sources add constraint health_sources_kind_check
  check (kind in ('apple_health_shortcut', 'health_auto_export', 'oura', 'manual'));
