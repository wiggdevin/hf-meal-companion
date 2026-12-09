-- Audit 2026-12-08 L4-1: the capture repeat guard (lib/server/capture.ts assertNotDuplicate) used
-- to count every `ok` capture call, so a capture whose draft never came back (the rules re-read
-- failed after the model answered, the function was stopped) locked the same input out for ten
-- minutes with no draft anywhere. The guard now counts only a call whose draft the server
-- returned: proposeDraft stamps this column through lib/ai/call-ledger.ts markDraftReturned.
-- `status` and the daily caps are unchanged: a billed call still counts as `ok`.
--
-- Live-safe: a nullable column with no default is a catalog-only change (no table rewrite).
-- Until this is applied, the guard's probe errors and fails open (no 409 at all).
set local lock_timeout = '3s';

alter table ai_calls add column if not exists draft_returned_at timestamptz;
