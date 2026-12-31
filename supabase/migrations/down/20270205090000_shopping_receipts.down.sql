-- Reverse of 20270205090000_shopping_receipts.sql. Unset RECEIPT_SCAN_ENABLED first: with the
-- functions gone, saving a receipt answers 503. The prices of receipts stay in the price book as
-- plain rows with source 'receipt'; which receipt, chain, state and average they had is dropped.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop function if exists public.shopping_receipt_remove(uuid, uuid);
drop function if exists public.shopping_receipt_record(uuid, uuid, text, text, text, text, text, timestamptz, jsonb);
drop index if exists public.user_price_quotes_receipt;
alter table public.user_price_quotes
  drop constraint if exists user_price_quotes_average_pair,
  drop constraint if exists user_price_quotes_receipt_source,
  drop column if exists average_ratio,
  drop column if exists average_key,
  drop column if exists region,
  drop column if exists chain,
  drop column if exists receipt_id;
