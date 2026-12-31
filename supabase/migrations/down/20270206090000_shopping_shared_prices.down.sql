-- Reverse of 20270206090000_shopping_shared_prices.sql. Roll the code back first: saving and listing
-- receipts use what goes here. Who shared what is dropped, and no price is lost.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.shopping_shared_prices(text[], text, jsonb);
drop function if exists public.shopping_receipt_save(uuid, uuid, text, text, text, text, text, timestamptz, jsonb, boolean);
drop function if exists public.shopping_receipts_share(uuid, uuid, boolean);
drop index if exists public.user_price_quotes_shared;
alter table public.user_price_quotes
  drop constraint if exists user_price_quotes_shared_receipt,
  drop column if exists shared;
