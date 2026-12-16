-- Reverse of 20270121090000_jados_training_rides.sql. Deploy the code that no longer writes 'ride'
-- sessions first. Narrows any existing 'ride' rows to 'run' (preserving distance_m and endurance
-- workout links) before re-adding the two-kind check constraints so ADD CONSTRAINT cannot fail.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

update public.training_sessions set kind = 'run' where kind = 'ride';

alter table public.training_sessions drop constraint if exists training_sessions_kind_check;
alter table public.training_sessions add constraint training_sessions_kind_check
  check (kind in ('lift', 'run'));

alter table public.training_sessions drop constraint if exists training_sessions_lift_distance;
alter table public.training_sessions add constraint training_sessions_lift_distance
  check (kind = 'run' or distance_m is null);
