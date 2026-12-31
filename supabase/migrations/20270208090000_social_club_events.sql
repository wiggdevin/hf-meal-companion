-- Community club events: something a member plans for the club, with a time and a place, and who goes.
--
--   * `social.club_events`: one event. `cancelled_at` keeps a cancelled event readable, so who wanted to go sees that it is off.
--   * `social.club_event_guests`: who goes. A row is deleted when that person does not go any more or leaves the club.
--
-- Live-safe: two new tables, nothing that exists changes. Safe to re-run.
-- Both tables are `service_role` only: RLS enabled and forced, no client policies. The server shows them to club members.
-- Deploy order: apply BEFORE merging the app code that reads these tables (without them, leaving a club and blocking someone
-- answer 503; the page of a club opens without its events).
-- Down: supabase/migrations/down/20270208090000_social_club_events.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists social.club_events (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references social.clubs(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 80),
  place text not null check (char_length(place) between 2 and 120),
  note text not null default '' check (char_length(note) <= 300),
  starts_at timestamptz not null,
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  created_by uuid not null references social.profiles(public_profile_id) on delete cascade,
  cancelled_at timestamptz,
  created_at timestamptz not null default pg_catalog.now()
);
comment on table social.club_events is
  'Events of a community club. Accessed exclusively via service_role; denied to anon and authenticated.';

create table if not exists social.club_event_guests (
  event_id uuid not null references social.club_events(id) on delete cascade,
  profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  joined_at timestamptz not null default pg_catalog.now(),
  primary key (event_id, profile_id)
);
comment on table social.club_event_guests is
  'Who goes to an event of a community club. Accessed exclusively via service_role; denied to anon and authenticated.';

create index if not exists social_club_events_club_start_idx on social.club_events (club_id, starts_at);
create index if not exists social_club_events_created_by_idx on social.club_events (created_by);
create index if not exists social_club_event_guests_profile_idx on social.club_event_guests (profile_id);

alter table social.club_events enable row level security;
alter table social.club_events force row level security;
alter table social.club_event_guests enable row level security;
alter table social.club_event_guests force row level security;

revoke all on table social.club_events, social.club_event_guests from public, anon, authenticated;
grant select, insert, update, delete on table social.club_events, social.club_event_guests to service_role;
