-- A calendar that keeps itself up to date: the private address that a person's calendar app reads.
--
--   * calendar_feeds: at most one address per account. Only the SHA-256 of its token is stored, so the address
--     cannot be shown again. A new address writes over the old one, and turning it off deletes the row.
--   * `show_names`: whether the calendar may name meals and workouts. Off means "Meal 2" and "Workout".
--   * What the calendar holds is put together at each read (lib/server/calendar-feed.ts). Nothing of it is stored.
--   * Server boundary only: RLS with no policy and no grant for a signed-in or anonymous client.
--
-- Live-safe: one new empty table. It can run again.
-- Order: before or after the code. Until it is applied, Settings says that this is not available yet, and nothing else reads it.
-- Down: supabase/migrations/down/20270225090000_calendar_feeds.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.calendar_feeds (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash bytea not null unique check (octet_length(token_hash) = 32),
  show_names boolean not null default false,
  created_at timestamptz not null default now()
);
comment on table public.calendar_feeds is
  'The hash of the private calendar address of an account. Read and written by the server alone.';

alter table public.calendar_feeds enable row level security;
revoke all on table public.calendar_feeds from public, anon, authenticated;
grant select, insert, update, delete on table public.calendar_feeds to service_role;
