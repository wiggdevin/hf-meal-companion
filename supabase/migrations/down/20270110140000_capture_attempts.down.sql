-- Reverse of 20270110140000_capture_attempts.sql. Deploy the code that no longer claims first:
-- with the function gone, the claim call errors and every capture runs unguarded (fail open).
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.capture_attempt_claim(uuid, text, text, uuid);
drop table if exists public.capture_attempts;
