-- The daily health read (lib/server/health-daily.ts rawSamples) pages every sample type of one account
-- by (start_time, id). The only index that starts with user_id has `type` second, so each page read the
-- account's whole index range: 20,887 buffers for 3,795 rows on 2026-12-22, and 57014 timeouts when cold.
--
-- NOT IN A TRANSACTION, like 20270106090000: CREATE INDEX CONCURRENTLY refuses to run inside one.
-- scripts/apply-migrations.py cannot apply it. Apply the statement by itself, check
-- `select indexrelid::regclass from pg_index where not indisvalid`, then insert the ledger row.
--
-- Order: independent of the code; either can go first.
-- Down: supabase/migrations/down/20270126090000_health_samples_user_start_index.down.sql.

create index concurrently if not exists health_samples_user_start
  on public.health_samples (user_id, start_time, id);
