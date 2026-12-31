-- Down for 20270211090000_social_report_club_plans.sql: the reports on events and challenges are deleted, because the older app cannot show
-- them. An event that was taken down is cancelled and loses its guests, because the older app still shows a cancelled event to who goes.
-- A challenge that was taken down stays hidden, and the older app cannot put it back. The record of the decisions stays: the older app shows
-- one about an event or a challenge as if it were about the profile of who made it.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

delete from social.moderation_reports where target_kind in ('event', 'challenge');
alter table social.moderation_reports drop constraint if exists moderation_reports_target_kind_check;
alter table social.moderation_reports add constraint moderation_reports_target_kind_check
  check (target_kind in ('post', 'comment', 'message', 'club', 'profile'));

delete from social.club_event_guests g using social.club_events e where e.id = g.event_id and not e.is_active;
update social.club_events set cancelled_at = coalesce(cancelled_at, pg_catalog.now()) where not is_active;
alter table social.club_events drop column if exists is_active;
