-- Reverse of 20270130090000_training_plans.sql. Deploy the code that no longer reads or writes
-- training_plans first. Drops the account's copy of every plan; the phones keep theirs.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop table if exists public.training_plans;
