-- Reverse of 20270112090000_shopping_user_stores.sql. Deploy the code that no longer reads or
-- writes saved stores or a line's store first: with the table gone, the stores routes answer 503
-- and a line patch that names a store fails. Drops every saved store, walk order and line
-- assignment.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop index if exists public.shopping_lines_store_idx;
alter table public.shopping_lines drop constraint if exists shopping_lines_store_fk;
alter table public.shopping_lines drop column if exists store_place_id;
drop table if exists public.user_stores;
drop table if exists public.user_store_tombstones;
drop function if exists public.user_stores_tombstone();
drop function if exists public.user_stores_touch();
drop function if exists public.user_stores_cap();
