-- Down migration for 20270208090000_social_club_events.sql. Events and who goes to them are lost.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists social.club_event_guests;
drop table if exists social.club_events;
