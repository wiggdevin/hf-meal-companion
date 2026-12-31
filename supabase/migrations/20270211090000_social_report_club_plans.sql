-- Community reports: a member can report an event or a challenge of a club, and a reviewer can take it down.
--
--   * `social.moderation_reports.target_kind` takes 'event' and 'challenge' too.
--   * `social.club_events.is_active`: false after a reviewer took the event down. `social.challenges` has this column already.
--
-- Live-safe: the new column has a constant default, so no row is rewritten. `moderation_reports` is locked while its rows are checked once,
-- which is short: they are few, and all of them fit the longer list. Safe to re-run.
-- Both tables stay `service_role` only; nothing about their access changes.
-- Deploy order: after 20270208090000_social_club_events.sql, and BEFORE merging the app code that reads the column (without it, the page
-- of a club opens without its events, and the screen for reports answers 503).
-- Down: supabase/migrations/down/20270211090000_social_report_club_plans.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table social.club_events add column if not exists is_active boolean not null default true;
comment on column social.club_events.is_active is 'False after a reviewer took the event down. Then nobody in the club sees it.';

alter table social.moderation_reports drop constraint if exists moderation_reports_target_kind_check;
alter table social.moderation_reports add constraint moderation_reports_target_kind_check
  check (target_kind in ('post', 'comment', 'message', 'club', 'profile', 'event', 'challenge'));
