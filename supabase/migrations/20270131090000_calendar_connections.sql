-- Google Calendar: when a person is busy, so that the coach can plan around it.
--
--   * calendar_connections: at most one row per account. `oauth` holds the tokens of Google, sealed by
--     the server (AES-256-GCM, lib/server/crypto.ts). The permission shows only busy times: no title,
--     place or guest ever reaches the app, and busy times are not stored.
--   * `lost_at`: Google no longer takes the tokens (the person took the permission back, or it ended).
--     The person connects again; nothing asks Google until then.
--   * oauth_states takes the same single-use state for this connection.
--   * Server boundary only: RLS with no policy and no grant for a signed-in or anonymous client.
--
-- Live-safe: one new empty table, and a wider check on a table of short-lived rows. It can run again.
-- Order: apply it before the GOOGLE_CALENDAR_* variables are set. Without them the code never reads it.
-- Down: supabase/migrations/down/20270131090000_calendar_connections.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.oauth_states drop constraint if exists oauth_states_provider_check;
alter table public.oauth_states add constraint oauth_states_provider_check check (provider in ('oura', 'google_calendar'));

create table if not exists public.calendar_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  oauth text not null check (octet_length(oauth) between 1 and 16384),
  connected_at timestamptz not null default now(),
  lost_at timestamptz
);
comment on table public.calendar_connections is
  'The sealed Google Calendar tokens of an account (busy times only). Read and written by the server alone.';

alter table public.calendar_connections enable row level security;
revoke all on table public.calendar_connections from public, anon, authenticated;
grant select, insert, update, delete on table public.calendar_connections to service_role;
