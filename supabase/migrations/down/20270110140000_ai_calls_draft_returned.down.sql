-- Reverse of 20270110140000_ai_calls_draft_returned.sql. Deploy the app build that no longer reads
-- or writes the column first (its repeat-guard probe would error and fail open), then run this.
set local lock_timeout = '3s';

alter table ai_calls drop column if exists draft_returned_at;
