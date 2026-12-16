-- Down migration for 20270125090000_jados_community_clubs_and_moderation.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop index if exists social.social_messages_sender_conv_created_idx;
drop table if exists social.moderation_reports;
drop table if exists social.dm_preferences;
drop table if exists social.challenge_participants;
drop table if exists social.challenges;
drop table if exists social.club_members;
drop table if exists social.clubs;
