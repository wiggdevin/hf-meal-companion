-- Reverse of 20270131090000_calendar_connections.sql. Remove the GOOGLE_CALENDAR_* variables first.
-- The tokens go with the table; every person connects again, or takes the permission back at Google.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.calendar_connections;
delete from public.oauth_states where provider = 'google_calendar';
alter table public.oauth_states drop constraint if exists oauth_states_provider_check;
alter table public.oauth_states add constraint oauth_states_provider_check check (provider in ('oura'));
