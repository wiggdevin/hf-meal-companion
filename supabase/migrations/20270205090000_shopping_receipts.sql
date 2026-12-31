-- Prices from a receipt (docs/plans/2026-12-11-meal-shopping-assist/02-budgeting.md, B5).
--
-- A person takes a photo of a grocery receipt, checks the lines, and the app keeps the prices in
-- the price book (user_price_quotes, 20270111090000). The photo is never kept. Stored are only the
-- food names, the prices, the store name, the chain, the US state and the day.
--
--   * New nullable columns on user_price_quotes, filled only for a receipt: receipt_id groups its
--     lines; chain is the name of a known chain; region the two letters of the US state;
--     average_key the published US average the food was compared with, and average_ratio what was
--     paid next to it (0.88 is 12% less), both null when no average fits.
--   * shopping_receipt_record saves all lines of a receipt at once, or none. It is idempotent by
--     (user, receipt_id) with a fingerprint check, like shopping_price_quote_record: a repeat
--     answers 'existing', also after the receipt was removed, and never brings it back.
--   * shopping_receipt_remove wipes one receipt of the account: the foods, prices, store, state and
--     day are overwritten. The empty rows stay soft-deleted, so that a late repeat finds them.
-- Both functions run for service_role only. The owner policy and the grants of the table do not
-- change: a signed-in person reads their own rows and writes none.
--
-- Live-safe: nullable columns with no default on a small table, one partial index, two new
-- functions. No data change, and the functions of 20270111090000 are not touched.
-- Must reach production before RECEIPT_SCAN_ENABLED is set; until then nothing calls it.
-- Down: supabase/migrations/down/20270205090000_shopping_receipts.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.user_price_quotes
  add column if not exists receipt_id uuid,
  add column if not exists chain text check (chain is null or char_length(chain) between 1 and 60),
  add column if not exists region text check (region is null or region ~ '^[A-Z]{2}$'),
  add column if not exists average_key text check (average_key is null or char_length(average_key) between 1 and 120),
  add column if not exists average_ratio numeric check (average_ratio is null or (average_ratio > 0 and average_ratio <= 100));
alter table public.user_price_quotes
  drop constraint if exists user_price_quotes_receipt_source,
  drop constraint if exists user_price_quotes_average_pair,
  add constraint user_price_quotes_receipt_source check (receipt_id is null or source = 'receipt'),
  add constraint user_price_quotes_average_pair check ((average_key is null) = (average_ratio is null));
create index if not exists user_price_quotes_receipt
  on public.user_price_quotes (user_id, receipt_id) where receipt_id is not null;
comment on column public.user_price_quotes.average_ratio is
  'What was paid next to the published US average for the same amount, on the day it was saved: 0.88 is 12% less.';

-- Answers {status: 'created' | 'existing' | 'idempotency_conflict', saved, removed}: how many lines
-- the receipt has, and whether the person removed it.
create or replace function public.shopping_receipt_record(
  p_user_id uuid, p_receipt_id uuid, p_fingerprint text, p_store_name text, p_chain text,
  p_region text, p_currency text, p_observed_at timestamptz, p_lines jsonb
) returns jsonb
  language plpgsql security invoker set search_path = '' as $$
declare
  v_saved integer;
  v_same boolean;
  v_removed boolean;
begin
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'the lines of a receipt are an array' using errcode = '22023';
  elsif jsonb_array_length(p_lines) not between 1 and 60 then
    raise exception 'a receipt has 1 to 60 lines' using errcode = '22023';
  end if;
  -- Two sends of one receipt at a time: the second waits, and then finds the first.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('receipt:' || p_user_id::text || ':' || p_receipt_id::text, 0));
  select count(*), bool_and(q.request_fingerprint = p_fingerprint), bool_and(q.deleted_at is not null)
    into v_saved, v_same, v_removed
    from public.user_price_quotes q where q.user_id = p_user_id and q.receipt_id = p_receipt_id;
  if v_saved > 0 then
    return jsonb_build_object('status', case when v_same then 'existing' else 'idempotency_conflict' end,
      'saved', v_saved, 'removed', v_removed);
  end if;
  insert into public.user_price_quotes (user_id, request_id, request_fingerprint, receipt_id, food_key,
    name, store_name, chain, region, basis, amount, quantity, unit, grams_per_unit, currency, source,
    average_key, average_ratio, observed_at)
  select p_user_id, gen_random_uuid(), p_fingerprint, p_receipt_id, l.food_key, l.name, p_store_name,
    p_chain, p_region, l.basis, l.amount, l.quantity, l.unit, l.grams_per_unit, p_currency, 'receipt',
    l.average_key, l.average_ratio, p_observed_at
  from jsonb_to_recordset(p_lines) as l(food_key text, name text, basis text, amount numeric,
    quantity numeric, unit text, grams_per_unit numeric, average_key text, average_ratio numeric);
  get diagnostics v_saved = row_count;
  return jsonb_build_object('status', 'created', 'saved', v_saved, 'removed', false);
end $$;
comment on function public.shopping_receipt_record(uuid, uuid, text, text, text, text, text, timestamptz, jsonb) is
  'Saves the checked lines of one receipt in the price book, all or none, idempotent by (user_id, receipt_id).';
revoke all on function public.shopping_receipt_record(uuid, uuid, text, text, text, text, text, timestamptz, jsonb)
  from public, anon, authenticated;
grant execute on function public.shopping_receipt_record(uuid, uuid, text, text, text, text, text, timestamptz, jsonb)
  to service_role;

-- Returns how many lines the receipt has, 0 when the account has no such receipt. Removing it again
-- changes nothing. What stays of a line is its receipt_id, the fingerprint and the times.
create or replace function public.shopping_receipt_remove(p_user_id uuid, p_receipt_id uuid)
  returns integer
  language plpgsql security invoker set search_path = '' as $$
declare
  v_lines integer;
begin
  -- A save of this receipt that is still running ends first, so that it is found and wiped too.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('receipt:' || p_user_id::text || ':' || p_receipt_id::text, 0));
  update public.user_price_quotes q set deleted_at = now(), food_key = 'removed', name = 'removed',
      store_name = null, chain = null, region = null, basis = 'package', amount = 1, quantity = 1,
      unit = 'g', grams_per_unit = null, average_key = null, average_ratio = null,
      observed_at = q.created_at
    where q.user_id = p_user_id and q.receipt_id = p_receipt_id and q.deleted_at is null;
  select count(*) into v_lines from public.user_price_quotes q
    where q.user_id = p_user_id and q.receipt_id = p_receipt_id;
  return v_lines;
end $$;
comment on function public.shopping_receipt_remove(uuid, uuid) is
  'Wipes the price book lines of one receipt of the account and marks them deleted.';
revoke all on function public.shopping_receipt_remove(uuid, uuid) from public, anon, authenticated;
grant execute on function public.shopping_receipt_remove(uuid, uuid) to service_role;
