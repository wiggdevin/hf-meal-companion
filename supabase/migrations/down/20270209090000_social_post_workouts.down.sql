-- Reverses 20270209090000_social_post_workouts.sql. The posts stay; the workouts in them are lost.
-- Deploy order: first take back the app code that reads this column.
set local lock_timeout = '3s';
set local statement_timeout = '30s';
alter table social.posts drop constraint if exists posts_workout_check;
alter table social.posts drop column if exists workout;
