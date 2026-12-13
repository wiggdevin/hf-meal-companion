-- JF-014: the server reads two private social tables with its own role, and 20270114090000 granted
-- them to `authenticated` only.
--
--   * `social_accounts`: every community read checks `social_opted_in` (lib/server/social-store.ts),
--     and account deletion reads it.
--   * `social_metric_consents`: the optional profile badges read it.
--
-- A hosted project may or may not give the server role a default grant on a new public table, so the
-- grant is stated here. Without it those reads fail with 42501 and the community looks empty.
-- Select only; no row policy and no signed-in grant changes.
--
-- Live-safe: two idempotent grants. Must reach production before the code that reads the tables.
-- Down: supabase/migrations/down/20270117090000_jados_social_server_read.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

grant select on table public.social_accounts to service_role;
grant select on table public.social_metric_consents to service_role;
