-- Reverse of 20270120090000_jados_training_routines.sql. Deploy the code that no longer reads
-- or writes training_routines first. Drops every saved routine; training_sessions stay intact.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.training_routines;
