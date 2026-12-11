-- Phase 20 1a (docs/specs/phase-20-meal-shopping-assist-1a.md, D9 and D10): section overrides
-- and the price book.
--
--   * user_aisle_overrides: one row per (account, normalized full name) that moves a shopping
--     line to another store section. Owner-only RLS for every operation, like shopping_lines; an
--     override only orders the person's own list. The Shopping routes gate it, not the table.
--   * user_price_quotes: the prices a person saved. The owner may select their own rows; a
--     signed-in user has no insert, update or delete grant (like shopping_purchase_windows), so
--     no client can claim a receipt, api or crowd source. Writes go through two functions that
--     only service_role may run: shopping_price_quote_record (insert, idempotent by request id
--     with a fingerprint check) and shopping_price_quote_delete (soft delete). The routes call
--     them with the session user's id after the Shopping and price-book checks. There is no
--     update: a new price is a new row. A soft-deleted row keeps its request id used, so a late
--     retry of a deleted price answers with the deleted quote and never brings it back.
--
-- Live-safe: two new, empty tables and two new functions; nothing existing changes. Until it is
-- applied the aisle and price routes answer 503 and every other shopping path is unchanged.
-- Must reach production before the code that calls it merges.
-- Down: supabase/migrations/down/20270111090000_shopping_price_book.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.user_aisle_overrides (
  user_id uuid not null references auth.users(id) on delete cascade,
  name_key text not null check (char_length(name_key) between 1 and 200),
  section text not null check (section in ('produce', 'bakery', 'protein', 'dairy_eggs', 'grains',
    'pantry', 'spices_condiments', 'snacks', 'drinks', 'frozen', 'household', 'other')),
  updated_at timestamptz not null default now(),
  primary key (user_id, name_key)
);
comment on table public.user_aisle_overrides is
  'Phase 20 S2: the store section a person moved a shopping line to, by normalized full name (lib/shopping/name-key.ts).';

alter table public.user_aisle_overrides enable row level security;
create policy user_aisle_overrides_owner on public.user_aisle_overrides for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on table public.user_aisle_overrides from public, anon, authenticated;
grant select, insert, update, delete on table public.user_aisle_overrides to authenticated;
grant select, insert, update, delete on table public.user_aisle_overrides to service_role;

create table if not exists public.user_price_quotes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  request_fingerprint text not null check (char_length(request_fingerprint) between 1 and 128),
  food_key text not null check (char_length(food_key) between 1 and 400),
  name text not null check (char_length(name) between 1 and 160),
  store_id text check (store_id is null or char_length(store_id) between 1 and 200),
  store_name text check (store_name is null or char_length(store_name) between 1 and 120),
  basis text not null check (basis in ('package', 'per_weight', 'each')),
  amount numeric not null check (amount > 0 and amount <= 100000),
  quantity numeric not null check (quantity > 0),
  unit text not null check (unit in ('g', 'kg', 'oz', 'lb', 'ml', 'l', 'fl_oz', 'each')),
  grams_per_unit numeric check (grams_per_unit is null or grams_per_unit > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  source text not null default 'manual' check (source in ('manual', 'receipt', 'api', 'crowd')),
  observed_at timestamptz not null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (user_id, request_id),
  -- D3: package takes any unit but each; per_weight a mass unit; each only each.
  check ((basis = 'each') = (unit = 'each')),
  check (basis <> 'per_weight' or unit in ('g', 'kg', 'oz', 'lb')),
  check (basis <> 'each' or grams_per_unit is null),
  check (basis <> 'per_weight' or grams_per_unit is not null)
);
comment on table public.user_price_quotes is
  'Phase 20 B1: prices a person saved. Owner select only; written by shopping_price_quote_record and shopping_price_quote_delete (service_role).';
create index if not exists user_price_quotes_key_observed
  on public.user_price_quotes (user_id, food_key, observed_at desc);

alter table public.user_price_quotes enable row level security;
create policy user_price_quotes_owner_read on public.user_price_quotes for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on table public.user_price_quotes from public, anon, authenticated;
grant select on table public.user_price_quotes to authenticated;
grant select, insert, update, delete on table public.user_price_quotes to service_role;

-- Records one quote. Answers {status: 'created' | 'existing' | 'idempotency_conflict', quote}.
-- 'existing' is a repeat of the same request id with the same fingerprint (deleted or not).
create or replace function public.shopping_price_quote_record(
  p_user_id uuid, p_request_id uuid, p_fingerprint text, p_food_key text, p_name text,
  p_store_id text, p_store_name text, p_basis text, p_amount numeric, p_quantity numeric,
  p_unit text, p_grams_per_unit numeric, p_currency text, p_observed_at timestamptz
) returns jsonb
  language plpgsql security invoker set search_path = '' as $$
declare
  saved public.user_price_quotes;
begin
  insert into public.user_price_quotes as q (user_id, request_id, request_fingerprint, food_key,
    name, store_id, store_name, basis, amount, quantity, unit, grams_per_unit, currency, source,
    observed_at)
  values (p_user_id, p_request_id, p_fingerprint, p_food_key, p_name, p_store_id, p_store_name,
    p_basis, p_amount, p_quantity, p_unit, p_grams_per_unit, p_currency, 'manual', p_observed_at)
  on conflict (user_id, request_id) do nothing
  returning * into saved;
  if found then
    return jsonb_build_object('status', 'created', 'quote', to_jsonb(saved));
  end if;
  select * into saved from public.user_price_quotes q
    where q.user_id = p_user_id and q.request_id = p_request_id;
  if saved.request_fingerprint <> p_fingerprint then
    return jsonb_build_object('status', 'idempotency_conflict', 'quote', null);
  end if;
  return jsonb_build_object('status', 'existing', 'quote', to_jsonb(saved));
end $$;
comment on function public.shopping_price_quote_record(uuid, uuid, text, text, text, text, text,
  text, numeric, numeric, text, numeric, text, timestamptz) is
  'Phase 20 B1: records one manual price quote, idempotent by (user_id, request_id).';
revoke all on function public.shopping_price_quote_record(uuid, uuid, text, text, text, text,
  text, text, numeric, numeric, text, numeric, text, timestamptz) from public, anon, authenticated;
grant execute on function public.shopping_price_quote_record(uuid, uuid, text, text, text, text,
  text, text, numeric, numeric, text, numeric, text, timestamptz) to service_role;

-- Soft-deletes one of the account's quotes. Returns the row (already deleted stays deleted, with
-- its first deleted_at), or null when the account has no quote with that id.
create or replace function public.shopping_price_quote_delete(p_user_id uuid, p_id uuid)
  returns jsonb
  language plpgsql security invoker set search_path = '' as $$
declare
  saved public.user_price_quotes;
begin
  update public.user_price_quotes q set deleted_at = coalesce(q.deleted_at, now())
    where q.id = p_id and q.user_id = p_user_id
    returning * into saved;
  if not found then return null; end if;
  return to_jsonb(saved);
end $$;
comment on function public.shopping_price_quote_delete(uuid, uuid) is
  'Phase 20 B1: soft-deletes one price quote of the account.';
revoke all on function public.shopping_price_quote_delete(uuid, uuid) from public, anon, authenticated;
grant execute on function public.shopping_price_quote_delete(uuid, uuid) to service_role;
