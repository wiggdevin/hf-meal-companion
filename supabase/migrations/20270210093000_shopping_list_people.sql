-- One shopping list for the people of a home (docs/features.md, "Shop together").
--
--   * One account owns the lists. Others join it with a link and then see its lists from that day on,
--     tick, add and take off. They see nothing else of the owner, and the owner sees nothing of them
--     but the foods they put on the list.
--   * An account shops from one other list at a time, and somebody whose list others share cannot join
--     another one. So there is never a chain of lists.
--   * A link works once, for seven days, and the owner has one at a time: a new one ends the old one.
--     Only the hash of its code is stored. Taking a person off ends the open link too.
--   * Rows are deleted when they end, so a row that is there always counts. Deleting either account
--     ends it in the same transaction.
--   * Server only. RLS is forced with no policy, and no user role holds a grant on a table or function here.
--     The household tables (20270201090500) belong to the paid plan and stay as they are.
--
-- Live-safe: two new, empty tables and two new functions. The existing tables keep their columns and rows. The
-- server gets the grants on them that it needs for a guest: a hosted project gives them by default, and this says so.
-- Apply order: any. Without the tables the code shows each account its own lists only.
-- Down: supabase/migrations/down/20270210093000_shopping_list_people.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.shopping_list_people (
  user_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  check (user_id <> owner_id)
);
comment on table public.shopping_list_people is
  'user_id shops from the lists of owner_id that end on or after the day of joined_at. One row for each guest.';
create index if not exists shopping_list_people_owner on public.shopping_list_people (owner_id);

create table if not exists public.shopping_list_links (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  secret_hash text not null unique check (secret_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null
);
comment on table public.shopping_list_links is
  'The open link of an owner. Deleted when it is used, when a person is taken off, and when a new one is made.';

do $$
declare t text;
begin
  foreach t in array array['shopping_list_people', 'shopping_list_links'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    -- No update: somebody joins or leaves, and a link is made or ended.
    execute format('grant select, insert, delete on table public.%I to service_role', t);
  end loop;
end $$;

-- The server reads and writes the list of an owner for a guest, after it looked up whose guest they are. No delete:
-- a line that is taken off keeps its row.
grant select, insert, update on table public.shopping_periods, public.shopping_lines to service_role;
grant select on table public.shopping_purchase_windows, public.food_refs to service_role;

-- 'made', 'guest' (the account shops from another list) or 'full'. p_most counts the guests.
create or replace function public.shopping_list_link(p_owner_id uuid, p_secret_hash text, p_most integer)
  returns text
  language plpgsql security invoker set search_path = '' as $$
begin
  -- One lock for every link and every join, so two at once cannot make a chain or one person too many.
  perform pg_advisory_xact_lock(hashtextextended('shopping_list_people', 0));
  if exists (select 1 from public.shopping_list_people p where p.user_id = p_owner_id) then return 'guest'; end if;
  if (select count(*) from public.shopping_list_people p where p.owner_id = p_owner_id) >= p_most then return 'full'; end if;
  delete from public.shopping_list_links l where l.owner_id = p_owner_id;
  insert into public.shopping_list_links (owner_id, secret_hash, expires_at)
  values (p_owner_id, p_secret_hash, now() + interval '7 days');
  return 'made';
end $$;
comment on function public.shopping_list_link(uuid, text, integer) is
  'Makes the one open link of an owner. The caller hashes the code.';

-- 'joined', 'unusable' (unknown, used, ended or too old), 'own' (their own link), 'guest' (in another list
-- already), 'owner' (others share the list of this account) or 'full'. Only 'joined' uses the link up.
create or replace function public.shopping_list_join(p_user_id uuid, p_secret_hash text, p_most integer)
  returns text
  language plpgsql security invoker set search_path = '' as $$
declare
  v_owner uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('shopping_list_people', 0));
  select l.owner_id into v_owner from public.shopping_list_links l
   where l.secret_hash = p_secret_hash and l.expires_at > now();
  if not found then return 'unusable'; end if;
  if v_owner = p_user_id then return 'own'; end if;
  if exists (select 1 from public.shopping_list_people p where p.user_id = p_user_id) then return 'guest'; end if;
  if exists (select 1 from public.shopping_list_people p where p.owner_id = p_user_id) then return 'owner'; end if;
  if (select count(*) from public.shopping_list_people p where p.owner_id = v_owner) >= p_most then return 'full'; end if;
  delete from public.shopping_list_links l where l.owner_id in (v_owner, p_user_id);
  insert into public.shopping_list_people (user_id, owner_id) values (p_user_id, v_owner);
  return 'joined';
end $$;
comment on function public.shopping_list_join(uuid, text, integer) is
  'Uses a link once and lets the account shop from the lists of its owner.';

revoke all on function public.shopping_list_link(uuid, text, integer), public.shopping_list_join(uuid, text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.shopping_list_link(uuid, text, integer), public.shopping_list_join(uuid, text, integer)
  to service_role;
