-- Reverse of 20270114090000_jadas_social_private.sql. Deploy the code that no longer reads or
-- writes social_accounts, social_metric_consents or health_workouts.request_id first.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.social_metric_consents;
drop table if exists public.social_accounts;
drop index if exists public.health_workouts_request;
alter table public.health_workouts drop constraint if exists health_workouts_request_id_check;
alter table public.health_workouts drop column if exists request_id;
