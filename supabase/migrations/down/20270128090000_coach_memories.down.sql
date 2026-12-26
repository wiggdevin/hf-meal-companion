-- Reverse of 20270128090000_coach_memories.sql. Deploy the code that no longer reads or writes these
-- first. Drops every remembered fact; chats stay intact.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.coach_save_turn_memory(uuid, uuid, text, text, jsonb, text, jsonb);
drop function if exists public.coach_memory_write(uuid, jsonb);
drop table if exists public.coach_memory_settings;
drop table if exists public.coach_memories;
