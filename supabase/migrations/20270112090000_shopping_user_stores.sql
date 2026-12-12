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
--     lock and counts, so two concurrent saves cannot both pass the 12th. A save of a store that
--     is already saved is no new store: the trigger lets it through to the unique key.
--   * user_store_tombstones: one row per store a person removed, written by an after-delete trigger
--     in the same transaction as the delete. It does two jobs. The legacy browser-pick import skips
--     a tombstoned store, so a second phone cannot bring a removed store back; an explicit save
--     clears the tombstone. And a store saved again after removal starts its `rev` above the
--     removed row's, so an editor holding the old revision is refused instead of editing the
--     replacement. Service role only: a signed-in user has no grant on it.
--   * `suggested_at` is the identity of a suggestion: the touch trigger stamps it from the database
--     clock, strictly later than the row's previous stamp, so two suggestions never share it.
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

-- Removed stores. Written only by the after-delete trigger below (and read and cleared by the
-- before-insert trigger and the import route, all on service_role). No policy: no signed-in access.
create table if not exists public.user_store_tombstones (
  user_id uuid not null references auth.users(id) on delete cascade,
  place_id text not null check (char_length(place_id) between 1 and 200),
  rev integer not null check (rev >= 1),
  deleted_at timestamptz not null default now(),
  primary key (user_id, place_id)
);
comment on table public.user_store_tombstones is
  'Phase 20 S6: stores a person removed. The import skips them and a re-save continues their rev. Service role only.';
alter table public.user_store_tombstones enable row level security;
revoke all on table public.user_store_tombstones from public, anon, authenticated;
grant select, insert, update, delete on table public.user_store_tombstones to service_role;

-- The 12-store cap. The advisory lock serializes one account's inserts for the transaction, so the
-- count below sees every earlier insert of that account. A store that is already saved is not a new
-- one: the insert goes on to the unique key (a duplicate-key answer, or ON CONFLICT DO NOTHING).
-- A store saved again after removal continues its tombstone's revision and clears the tombstone.
create or replace function public.user_stores_cap()
returns trigger
  language plpgsql security invoker set search_path = '' as $$
declare
  prior integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('user_stores:' || new.user_id::text, 0));
  if exists (select 1 from public.user_stores
             where user_id = new.user_id and place_id = new.place_id) then
    return new;
  end if;
  if (select count(*) from public.user_stores where user_id = new.user_id) >= 12 then
    raise exception 'user_stores_cap' using errcode = 'P0001',
      detail = 'An account may save at most 12 stores.';
  end if;
  delete from public.user_store_tombstones
    where user_id = new.user_id and place_id = new.place_id returning rev into prior;
  if prior is not null then
    new.rev := greatest(new.rev, prior + 1);
  end if;
  return new;
end;
$$;
revoke all on function public.user_stores_cap() from public, anon, authenticated;

drop trigger if exists user_stores_cap on public.user_stores;
create trigger user_stores_cap before insert on public.user_stores
  for each row execute function public.user_stores_cap();

-- `rev` rises on every write and the row's own clock moves with it. A new or changed suggestion is
-- stamped from the database clock, never earlier than one microsecond after the row's previous
-- stamp, so a suggestion's `suggested_at` names that suggestion alone.
create or replace function public.user_stores_touch()
returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  new.rev := old.rev + 1;
  new.updated_at := now();
  if new.suggested_order is not null
     and (new.suggested_order is distinct from old.suggested_order
          or new.suggested_at is distinct from old.suggested_at) then
    new.suggested_at := greatest(clock_timestamp(),
      coalesce(old.suggested_at, '-infinity'::timestamptz) + interval '1 microsecond');
  end if;
  return new;
end;
$$;
revoke all on function public.user_stores_touch() from public, anon, authenticated;

drop trigger if exists user_stores_touch on public.user_stores;
create trigger user_stores_touch before update on public.user_stores
  for each row execute function public.user_stores_touch();

-- Removing a store records a tombstone in the same transaction. Not when the account itself is
-- being deleted (the auth.users row is already gone, and the foreign key would refuse it).
create or replace function public.user_stores_tombstone()
returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from auth.users where id = old.user_id) then
    insert into public.user_store_tombstones (user_id, place_id, rev)
    values (old.user_id, old.place_id, old.rev)
    on conflict (user_id, place_id) do update
      set rev = greatest(excluded.rev, public.user_store_tombstones.rev), deleted_at = now();
  end if;
  return old;
end;
$$;
revoke all on function public.user_stores_tombstone() from public, anon, authenticated;

drop trigger if exists user_stores_tombstone on public.user_stores;
create trigger user_stores_tombstone after delete on public.user_stores
  for each row execute function public.user_stores_tombstone();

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
