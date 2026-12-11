-- Reverse of 20270111090000_shopping_price_book.sql. Deploy the code that no longer reads or
-- writes section overrides and price quotes first: with the tables gone, the aisle and price
-- routes answer 503. Drops every saved override and price.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.shopping_price_quote_delete(uuid, uuid);
drop function if exists public.shopping_price_quote_record(uuid, uuid, text, text, text, text,
  text, text, numeric, numeric, text, numeric, text, timestamptz);
drop table if exists public.user_price_quotes;
drop table if exists public.user_aisle_overrides;
