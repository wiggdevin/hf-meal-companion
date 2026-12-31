-- Community challenges that count: a goal for a challenge, and each member's own choice to show a count to the others in it.
--
--   * `social.challenges.target`: how many workouts, active days or kilometres the challenge asks for. Null = no goal.
--   * `social.challenge_participants.shares_count`: false until the member turns it on. While it is false only that member
--     sees their count. The count itself is never stored: the server reads it from the member's own workouts each time.
--   * `social.challenge_participants.shares_key`: changes with each of these choices. A request to show the count names the key
--     that the member's screen had, so one that arrives late never undoes a later choice to hide it.
--
-- Live-safe: three columns on small tables. The key is different for each row, so `challenge_participants` is written again once,
-- within the limits below. Safe to re-run.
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
alter table social.challenge_participants add column if not exists shares_key uuid not null default gen_random_uuid();

comment on column social.challenges.target is
  'How much the challenge asks for, in the unit of metric_kind. Null = no goal.';
comment on column social.challenge_participants.shares_count is
  'The member shows their count to the others in this challenge. Off until they turn it on.';
comment on column social.challenge_participants.shares_key is
  'Changes with each choice in shares_count, so that a late request cannot undo a newer choice.';
