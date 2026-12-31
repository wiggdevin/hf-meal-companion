-- Community posts: a routine post can hold a workout or a program that others can start.
--
--   * `social.posts.workout`: `{ name, days: [{ name, exercises }], program? }`. Names of days and exercises only: no weights, dates or notes.
--     Null for every other post, and for a routine post that is text only.
--
-- Live-safe: one new nullable column without a default, so no row is rewritten. The table is locked while its rows are checked once, which
-- is short: they are few and the column is empty. The limits below stop it if it is not. Safe to re-run.
-- `social.posts` stays `service_role` only; nothing about its access changes.
-- Deploy order: apply BEFORE merging the app code that reads this column (without it, the feed and every post answer 503).
-- Down: supabase/migrations/down/20270209090000_social_post_workouts.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table social.posts add column if not exists workout jsonb;

alter table social.posts drop constraint if exists posts_workout_check;
alter table social.posts add constraint posts_workout_check check (
  workout is null
  or (kind = 'routine' and pg_catalog.jsonb_typeof(workout) = 'object' and pg_catalog.octet_length(workout::text) <= 32768)
);

comment on column social.posts.workout is
  'The workout or program of a routine post: names of days and exercises, for others to start. Never weights, dates or notes.';
