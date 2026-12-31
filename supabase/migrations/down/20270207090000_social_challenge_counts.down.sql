-- Down migration for 20270207090000_social_challenge_counts.sql. Goals and the choices to show a count are lost.
-- Roll the app back first: the newer app reads these columns, and without them clubs answer 503.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table social.challenge_participants drop column if exists shares_key, drop column if exists shares_count;
alter table social.challenges drop constraint if exists challenges_target_range;
alter table social.challenges drop column if exists target;
