-- Reverse of 20270118090000_jados_training_import_links.sql. Deploy the code that no longer reads
-- or writes training_import_links first. Leaves training_sessions and health_workouts intact.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.set_training_import_link(uuid, uuid, text, text);
drop table if exists public.training_import_link_requests;
drop table if exists public.training_import_links;
