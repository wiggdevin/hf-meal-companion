-- Phase 20 2a (docs/specs/phase-20-meal-shopping-assist-2a.md, D2): saved stores, per-store walk
-- order and the store a shopping line is assigned to.
--
--   * user_stores: the stores a person saved, one row per (account, place id). `aisle_order` is the
--     person's own section order for that store; `suggested_order` is the order the last trip
--     implied, offered to them and never applied unasked. Both hold shopping section ids only
--     (the same twelve as user_aisle_overrides.section). `rev` rises on every write, so a stale
--     hand edit is refused. The owner may select their own rows; a signed-in user has no insert,
--     update or delete grant (like user_price_quotes), so every write goes through the gated
--     /api/shopping/stores routes on the service client with an explicit user id.
--   * At most 12 saved stores per account: a before-insert trigger takes a per-account advisory
--     lock and counts, so two concurrent saves cannot both pass the 12th.
--   * shopping_lines.store_place_id: the saved store a line is assigned to. The composite foreign
--     key (user_id, store_place_id) means a line can only name its own account's store; removing a
--     store sets the column to null on its lines (Postgres 15+ column-list ON DELETE SET NULL).
--
-- Live-safe: one new, empty table and one new nullable column; nothing existing changes. Until it
-- is applied the stores routes answer 503 and every other shopping path is unchanged.
-- Must reach production before the code that calls it merges.
-- Down: supabase/migrations/down/20270112090000_shopping_user_stores.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.user_stores (
  user_id uuid not null references auth.users(id) on delete cascade,
  place_id text not null check (char_length(place_id) between 1 and 200),
  name text not null check (char_length(name) between 1 and 120),
  lat double precision check (lat is null or (lat between -90 and 90)),
  lon double precision check (lon is null or (lon between -180 and 180)),
  aisle_order text[] check (aisle_order is null or (cardinality(aisle_order) between 1 and 12
    and aisle_order <@ array['produce', 'bakery', 'protein', 'dairy_eggs', 'grains', 'pantry',
      'spices_condiments', 'snacks', 'drinks', 'frozen', 'household', 'other'])),
  suggested_order text[] check (suggested_order is null or (cardinality(suggested_order) between 1 and 12
    and suggested_order <@ array['produce', 'bakery', 'protein', 'dairy_eggs', 'grains', 'pantry',
      'spices_condiments', 'snacks', 'drinks', 'frozen', 'household', 'other'])),
  suggested_at timestamptz,
  rev integer not null default 1 check (rev >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, place_id),
  check ((lat is null) = (lon is null)),
  check ((suggested_order is null) = (suggested_at is null))
);
comment on table public.user_stores is
  'Phase 20 S6/S7: the stores a person saved and their walk order. Owner select only; written by the gated /api/shopping/stores routes (service_role).';

alter table public.user_stores enable row level security;
create policy user_stores_owner_read on public.user_stores for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on table public.user_stores from public, anon, authenticated;
grant select on table public.user_stores to authenticated;
grant select, insert, update, delete on table public.user_stores to service_role;

-- The 12-store cap. The advisory lock serializes one account's inserts for the transaction, so the
-- count below sees every earlier insert of that account.
create or replace function public.user_stores_cap()
returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('user_stores:' || new.user_id::text, 0));
  if (select count(*) from public.user_stores where user_id = new.user_id) >= 12 then
    raise exception 'user_stores_cap' using errcode = 'P0001',
      detail = 'An account may save at most 12 stores.';
  end if;
  return new;
end;
$$;
revoke all on function public.user_stores_cap() from public, anon, authenticated;

drop trigger if exists user_stores_cap on public.user_stores;
create trigger user_stores_cap before insert on public.user_stores
  for each row execute function public.user_stores_cap();

-- `rev` rises on every write and the row's own clock moves with it.
create or replace function public.user_stores_touch()
returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  new.rev := old.rev + 1;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.user_stores_touch() from public, anon, authenticated;

drop trigger if exists user_stores_touch on public.user_stores;
create trigger user_stores_touch before update on public.user_stores
  for each row execute function public.user_stores_touch();

alter table public.shopping_lines
  add column if not exists store_place_id text check (store_place_id is null
    or char_length(store_place_id) between 1 and 200);
alter table public.shopping_lines drop constraint if exists shopping_lines_store_fk;
alter table public.shopping_lines add constraint shopping_lines_store_fk
  foreign key (user_id, store_place_id) references public.user_stores (user_id, place_id)
  on delete set null (store_place_id);
create index if not exists shopping_lines_store_idx
  on public.shopping_lines (user_id, store_place_id);
comment on column public.shopping_lines.store_place_id is
  'Phase 20 S8: the saved store (user_stores.place_id) this line is assigned to, or null.';
