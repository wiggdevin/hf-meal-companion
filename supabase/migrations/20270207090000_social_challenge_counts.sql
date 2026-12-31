-- Community challenges that count: a goal for a challenge, and each member's own choice to show a count to the others in it.
--
--   * `social.challenges.target`: how many workouts, active days or kilometres the challenge asks for. Null = no goal.
--   * `social.challenge_participants.shares_count`: false until the member turns it on. While it is false only that member
--     sees their count. The count itself is never stored: the server reads it from the member's own workouts each time.
--
-- Live-safe: two columns on small tables, one nullable and one with a constant default, so no table is rewritten. Safe to re-run.
-- The tables keep their rules: `service_role` only, RLS enabled and forced, no client policies.
-- Deploy order: apply BEFORE merging the app code that reads these columns (clubs answer 503 without them).
-- Down: supabase/migrations/down/20270207090000_social_challenge_counts.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table social.challenges add column if not exists target numeric;
alter table social.challenges drop constraint if exists challenges_target_range;
alter table social.challenges add constraint challenges_target_range
  check (target is null or (target > 0 and target <= 10000));

alter table social.challenge_participants add column if not exists shares_count boolean not null default false;

comment on column social.challenges.target is
  'How much the challenge asks for, in the unit of metric_kind. Null = no goal.';
comment on column social.challenge_participants.shares_count is
  'The member shows their count to the others in this challenge. Off until they turn it on.';
