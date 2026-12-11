-- Reverse of 20270112090100_food_recalls.sql. Deploy the code that no longer reads or writes
-- food_recalls first: with the table gone the recalls route answers 503 (nothing shown) and the
-- cron route fails without writing. Drops every stored recall report; the next daily run of the
-- up migration's code refetches the last 365 days.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.upsert_food_recalls(jsonb);
drop table if exists public.food_recalls;
drop function if exists public.food_recalls_gtins_ok(text[]);
