-- Reverse of 20270113090200_manual_health_entries.sql. Deploy the code that no longer reads or
-- writes manual sleep logs first. Drops every hand-logged night.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.manual_sleep_logs;
