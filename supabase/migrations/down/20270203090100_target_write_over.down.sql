-- Reverse of 20270203090100_target_write_over.sql. Deploy the app build that no longer calls
-- write_target_revision_over_checked first (it would get "function does not exist"), then run this.
set local lock_timeout = '3s';

drop function if exists public.write_target_revision_over_checked(uuid, jsonb, uuid, jsonb);
