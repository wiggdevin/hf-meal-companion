-- Prices that people share (docs/decisions/2026-12-31-shared-store-prices.md).
--
-- A person can share the prices of their receipts. Others then see about how a chain stands next to
-- the published US average, never whose price it was and never a single receipt.
--
--   * user_price_quotes.shared: false for every row, and true only for the lines of a receipt whose
--     person said yes.
--   * shopping_receipt_save saves a receipt (shopping_receipt_record, 20270205090000) and its yes or no
--     in one transaction. A yes only counts when the receipt is new: a late repeat of an old yes never
--     undoes a later no. A no always counts.
--   * shopping_receipts_share turns sharing on or off for one receipt, or for all of the account.
--   * shopping_shared_prices answers, for the chains asked for, in one state and in the whole country,
--     with what at least 3 different people paid in the last 180 days. Each person counts once,
--     whatever they bought, the middle person decides (a median), and accounts younger than 14 days
--     do not count. It gives the ratio to the average in steps of 0.05, the number of people as
--     "at least 3, 5, 10 or 25", and the newest month. For the whole country each price is first
--     brought to the US level with the price level of its state (p_levels, the US is 100).
--     No user id, receipt, store name, day, or exact ratio leaves it.
-- The functions run for service_role only. Nothing is copied: a price is gone from the answer when
-- its person removes the receipt, stops sharing, or deletes the account.
--
-- Live-safe: one boolean column with a constant default (no table rewrite), one partial index, three
-- new functions. Needs 20270205090000. Must reach production before the code that calls it merges:
-- until then saving and listing receipts answer 503. Older code works on it unchanged.
-- Down: supabase/migrations/down/20270206090000_shopping_shared_prices.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.user_price_quotes add column if not exists shared boolean not null default false;
alter table public.user_price_quotes
  drop constraint if exists user_price_quotes_shared_receipt,
  add constraint user_price_quotes_shared_receipt check (not shared or receipt_id is not null);
create index if not exists user_price_quotes_shared
  on public.user_price_quotes (chain, observed_at) where shared and deleted_at is null and average_ratio is not null;
comment on column public.user_price_quotes.shared is
  'The person lets this price of a receipt count in shopping_shared_prices. Never true by itself.';

-- p_receipt_id null: all receipts of the account. Returns how many lines are shared or not shared now.
create or replace function public.shopping_receipts_share(p_user_id uuid, p_receipt_id uuid, p_shared boolean)
  returns integer
  language plpgsql security invoker set search_path = '' as $$
declare
  v_lines integer;
begin
  update public.user_price_quotes q set shared = p_shared
    where q.user_id = p_user_id and q.receipt_id is not null and q.deleted_at is null
      and (p_receipt_id is null or q.receipt_id = p_receipt_id);
  get diagnostics v_lines = row_count;
  return v_lines;
end $$;
comment on function public.shopping_receipts_share(uuid, uuid, boolean) is
  'Turns sharing on or off for one receipt of the account, or for all of them.';
revoke all on function public.shopping_receipts_share(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.shopping_receipts_share(uuid, uuid, boolean) to service_role;

-- The answer of shopping_receipt_record, and `shared`: how it stands now. p_shared null: sharing is
-- not on offer, so a new receipt is not shared and an old one stays as it is.
create or replace function public.shopping_receipt_save(
  p_user_id uuid, p_receipt_id uuid, p_fingerprint text, p_store_name text, p_chain text,
  p_region text, p_currency text, p_observed_at timestamptz, p_lines jsonb, p_shared boolean
) returns jsonb
  language plpgsql security invoker set search_path = '' as $$
declare
  v_answer jsonb;
begin
  v_answer := public.shopping_receipt_record(p_user_id, p_receipt_id, p_fingerprint, p_store_name, p_chain,
    p_region, p_currency, p_observed_at, p_lines);
  if (p_shared and v_answer->>'status' = 'created') or (not p_shared and v_answer->>'status' = 'existing') then
    perform public.shopping_receipts_share(p_user_id, p_receipt_id, p_shared);
  end if;
  return v_answer || jsonb_build_object('shared', exists (select 1 from public.user_price_quotes q
    where q.user_id = p_user_id and q.receipt_id = p_receipt_id and q.shared and q.deleted_at is null));
end $$;
comment on function public.shopping_receipt_save(uuid, uuid, text, text, text, text, text, timestamptz, jsonb, boolean) is
  'Saves a receipt with its yes or no to sharing. A repeat can stop sharing and never start it.';
revoke all on function public.shopping_receipt_save(uuid, uuid, text, text, text, text, text, timestamptz, jsonb, boolean)
  from public, anon, authenticated;
grant execute on function public.shopping_receipt_save(uuid, uuid, text, text, text, text, text, timestamptz, jsonb, boolean)
  to service_role;

-- Security definer for one thing: the age of the account, which service_role cannot read by itself.
create or replace function public.shopping_shared_prices(p_chains text[], p_region text, p_levels jsonb)
  returns jsonb
  language sql stable security definer set search_path = '' as $$
  with priced as (
    select q.user_id, q.chain, q.region, q.average_key, ln(q.average_ratio::float8) as r, q.observed_at,
        ln((p_levels->>q.region)::float8 / 100) as level
      from public.user_price_quotes q
      join auth.users u on u.id = q.user_id and u.created_at < now() - interval '14 days'
      where q.chain = any (p_chains) and q.shared and q.deleted_at is null and q.average_ratio is not null
        and q.observed_at > now() - interval '180 days'
  ), scoped as (
    select 'state' as scope, chain, user_id, average_key, r, observed_at from priced where region = p_region
    union all
    -- A receipt that does not say its state has no level, and counts for nobody else.
    select 'us', chain, user_id, average_key, r - level, observed_at from priced where level is not null
  ), one_food as (
    select scope, chain, user_id, average_key, avg(r) as r, max(observed_at) as at
      from scoped group by scope, chain, user_id, average_key
  ), one_person as (
    -- Fewer than 3 foods say something about a food, and not about a chain.
    select scope, chain, user_id, avg(r) as r, max(at) as at
      from one_food group by scope, chain, user_id having count(*) >= 3
  ), cells as (
    select scope, chain, null::text as food, count(*) as people,
        percentile_cont(0.5) within group (order by r) as r, max(at) as at
      from one_person group by scope, chain having count(*) >= 3
    union all
    select scope, chain, average_key, count(*),
        percentile_cont(0.5) within group (order by r), max(at)
      from one_food group by scope, chain, average_key having count(*) >= 3
  )
  select coalesce(jsonb_agg(jsonb_build_object('scope', scope, 'chain', chain, 'food', food,
      'ratio', round((exp(r) * 20)::numeric) / 20,
      'people', case when people >= 25 then 25 when people >= 10 then 10 when people >= 5 then 5 else 3 end,
      'month', to_char(at at time zone 'UTC', 'YYYY-MM')) order by scope, chain, food nulls first), '[]'::jsonb)
    from cells
$$;
comment on function public.shopping_shared_prices(text[], text, jsonb) is
  'About how chains and foods stand next to the US average, from at least 3 people who share their receipts. No person, receipt, day or exact ratio.';
revoke all on function public.shopping_shared_prices(text[], text, jsonb) from public, anon, authenticated;
grant execute on function public.shopping_shared_prices(text[], text, jsonb) to service_role;
