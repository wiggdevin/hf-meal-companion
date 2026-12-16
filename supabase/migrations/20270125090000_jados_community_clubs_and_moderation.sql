-- JADOS Community 07a-07b: clubs, challenges, DM opt-in preferences, and moderation reports.
--
--   * Strictly inside the private `social` schema (`service_role`-only).
--   * Every table has RLS enabled AND forced with zero client policies; `public`, `anon`, and
--     `authenticated` have zero grants on schema, tables, or sequences.
--   * References `social.profiles(public_profile_id)` with `on delete cascade` so account removal
--     and `test_reset_user` cascade cleanly without orphaned social rows.
--
-- Live-safe: additive `service_role`-only tables and indexes inside `social`. Safe to re-run.
-- Deploy order: apply BEFORE merging app code that queries these tables.
-- Down: supabase/migrations/down/20270125090000_jados_community_clubs_and_moderation.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

create schema if not exists social;
revoke all on schema social from public, anon, authenticated;
grant usage on schema social to service_role;

create table if not exists social.clubs (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'),
  name text not null check (char_length(name) between 2 and 60),
  description text not null default '' check (char_length(description) <= 300),
  focus text not null check (focus in ('running', 'strength', 'nutrition', 'hybrid', 'recovery')),
  creator_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

comment on table social.clubs is
  'JADOS 07a adult community clubs. Accessed exclusively via service_role; denied to anon and authenticated.';

create table if not exists social.club_members (
  club_id uuid not null references social.clubs(id) on delete cascade,
  profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default pg_catalog.now(),
  primary key (club_id, profile_id)
);

comment on table social.club_members is
  'JADOS 07a club membership rows. Accessed exclusively via service_role; denied to anon and authenticated.';

create table if not exists social.challenges (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references social.clubs(id) on delete cascade,
  title text not null check (char_length(title) between 2 and 80),
  summary text not null default '' check (char_length(summary) <= 300),
  metric_kind text not null check (metric_kind in ('sessions', 'consistency_learning', 'distance_km')),
  starts_on date not null,
  ends_on date not null,
  created_by uuid not null references social.profiles(public_profile_id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default pg_catalog.now(),
  check (ends_on >= starts_on)
);

comment on table social.challenges is
  'JADOS 07a club challenges. Accessed exclusively via service_role; denied to anon and authenticated.';

create table if not exists social.challenge_participants (
  challenge_id uuid not null references social.challenges(id) on delete cascade,
  profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  joined_at timestamptz not null default pg_catalog.now(),
  primary key (challenge_id, profile_id)
);

comment on table social.challenge_participants is
  'JADOS 07a challenge participant rows. Accessed exclusively via service_role; denied to anon and authenticated.';

create table if not exists social.dm_preferences (
  profile_id uuid primary key references social.profiles(public_profile_id) on delete cascade,
  allow_dms_from text not null default 'none' check (allow_dms_from in ('none', 'mutuals', 'members')),
  daily_cap integer not null default 20 check (daily_cap between 1 and 100),
  cooldown_seconds integer not null default 30 check (cooldown_seconds between 5 and 3600),
  updated_at timestamptz not null default pg_catalog.now()
);

comment on table social.dm_preferences is
  'JADOS 07b recipient DM opt-in, daily cap, and cooldown settings. Accessed exclusively via service_role.';

create table if not exists social.moderation_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  target_kind text not null check (target_kind in ('post', 'comment', 'message', 'club', 'profile')),
  target_id uuid not null,
  reason text not null check (reason in (
    'harassment', 'unsafe_diet_advice', 'spam', 'minor_safety', 'impersonation', 'other'
  )),
  detail text not null default '' check (char_length(detail) <= 500),
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  created_at timestamptz not null default pg_catalog.now()
);

comment on table social.moderation_reports is
  'JADOS 07b community safety reports. Accessed exclusively via service_role; denied to anon and authenticated.';

-- Indexes for foreign keys, search, deduplication, and 07b DM throttling.
create index if not exists social_clubs_creator_idx
  on social.clubs (creator_profile_id);
create index if not exists social_clubs_focus_active_idx
  on social.clubs (focus, created_at desc)
  where is_active = true;
create index if not exists social_club_members_profile_idx
  on social.club_members (profile_id);
create index if not exists social_challenges_club_idx
  on social.challenges (club_id, starts_on desc);
create index if not exists social_challenges_created_by_idx
  on social.challenges (created_by);
create index if not exists social_challenge_participants_profile_idx
  on social.challenge_participants (profile_id);
create unique index if not exists social_moderation_reports_open_dedupe_uidx
  on social.moderation_reports (reporter_profile_id, target_kind, target_id)
  where status in ('open', 'reviewing');
create index if not exists social_moderation_reports_reporter_created_idx
  on social.moderation_reports (reporter_profile_id, created_at desc);
create index if not exists social_moderation_reports_target_idx
  on social.moderation_reports (target_kind, target_id);
create index if not exists social_moderation_reports_status_created_idx
  on social.moderation_reports (status, created_at desc);
create index if not exists social_messages_sender_conv_created_idx
  on social.messages (sender_profile_id, conversation_id, created_at desc);

-- Enable and force RLS with zero client policies on all 6 tables.
alter table social.clubs enable row level security;
alter table social.clubs force row level security;
alter table social.club_members enable row level security;
alter table social.club_members force row level security;
alter table social.challenges enable row level security;
alter table social.challenges force row level security;
alter table social.challenge_participants enable row level security;
alter table social.challenge_participants force row level security;
alter table social.dm_preferences enable row level security;
alter table social.dm_preferences force row level security;
alter table social.moderation_reports enable row level security;
alter table social.moderation_reports force row level security;

revoke all on table
  social.clubs,
  social.club_members,
  social.challenges,
  social.challenge_participants,
  social.dm_preferences,
  social.moderation_reports
  from public, anon, authenticated;

grant select, insert, update, delete on table
  social.clubs,
  social.club_members,
  social.challenges,
  social.challenge_participants,
  social.dm_preferences,
  social.moderation_reports
  to service_role;
