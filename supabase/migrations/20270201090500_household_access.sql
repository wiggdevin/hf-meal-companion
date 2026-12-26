-- Households: who belongs together, and what one member lets another see. Nothing reads these tables
-- until membership is switched on, so applying this file changes nothing a person sees.
--
--   * Belonging gives no access. A row in household_grants does, one for each owner, viewer and kind of
--     thing. The organizer has no right to see more than anybody else.
--   * Only a meal plan or a shopping list can be granted. Health data, messages and spending cannot be
--     stored as a grant at all.
--   * A grant names two current members through foreign keys that cascade. Leaving, removal, closing the
--     household and deleting an account therefore end every grant in both directions in the same
--     transaction, whoever does it. Coming back starts with none.
--   * Rows are deleted when they end, so a row that is there always counts. household_grant_log keeps what
--     was given and taken back, for the owner. It is written by a trigger only and goes with the owner.
--   * An invitation stores one hash over its secret and the recipient's address, never the address. It
--     works once, for that address, for seven days. Removing a member withdraws the open invitations, so
--     nobody comes back with an older one.
--   * An account is in one household at a time. When the organizer leaves, the household closes.
--   * Server only. RLS is forced with no policy, and no user role holds a grant on a table or function here.
--
-- Live-safe: new, empty tables and new functions; no existing table is altered.
-- Apply order: BEFORE the code that carries it, even with membership off: the nightly backup
-- (lib/server/backup-tables.ts) reads three of these tables.
-- Down: supabase/migrations/down/20270201090500_household_access.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.households (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null unique references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
comment on table public.households is
  'One household per organizer. The organizer invites and removes members and sees nothing else of theirs.';

create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
comment on table public.household_members is
  'Current members only, the organizer included. A row here gives no access to anything.';

create table public.household_invitations (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  secret_hash text not null unique check (secret_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  check (expires_at > created_at and expires_at <= created_at + interval '7 days')
);
comment on table public.household_invitations is
  'Open invitations. secret_hash covers the secret and the recipient address together. Deleted when used.';
create index household_invitations_household on public.household_invitations (household_id);

create table public.household_grants (
  household_id uuid not null,
  owner_id uuid not null,
  viewer_id uuid not null,
  resource text not null check (resource in ('meal_plan', 'shopping_list')),
  granted_at timestamptz not null default now(),
  primary key (owner_id, viewer_id, resource),
  check (owner_id <> viewer_id),
  foreign key (household_id, owner_id) references public.household_members (household_id, user_id) on delete cascade,
  foreign key (household_id, viewer_id) references public.household_members (household_id, user_id) on delete cascade
);
comment on table public.household_grants is
  'What owner_id lets viewer_id see. Read only, and only between current members of one household.';
create index household_grants_owner on public.household_grants (household_id, owner_id);
create index household_grants_viewer on public.household_grants (household_id, viewer_id);

create table public.household_grant_log (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  viewer_id uuid references auth.users(id) on delete set null,
  resource text not null,
  event text not null check (event in ('granted', 'ended')),
  at timestamptz not null default clock_timestamp()
);
comment on table public.household_grant_log is
  'When access was given and when it ended. viewer_id becomes null when that account is deleted.';
create index household_grant_log_owner on public.household_grant_log (owner_id, at);
create index household_grant_log_viewer on public.household_grant_log (viewer_id);

do $$
declare t text;
begin
  foreach t in array array['households', 'household_members', 'household_invitations', 'household_grants',
    'household_grant_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to service_role', t);
  end loop;
end $$;
-- No update anywhere: a member, an invitation or a grant is made or ended, never turned into another one.
grant insert, delete on table public.households, public.household_members, public.household_invitations,
  public.household_grants to service_role;

-- Definer, because the server itself may not write the log. An account that is being deleted gets no new row.
create function public._household_grant_log() returns trigger
  language plpgsql security definer set search_path = '' as $$
declare
  v_grant public.household_grants%rowtype;
begin
  if tg_op = 'INSERT' then v_grant := new; else v_grant := old; end if;
  insert into public.household_grant_log (owner_id, viewer_id, resource, event)
  select o.id, (select v.id from auth.users v where v.id = v_grant.viewer_id), v_grant.resource,
         case tg_op when 'INSERT' then 'granted' else 'ended' end
    from auth.users o where o.id = v_grant.owner_id;
  return null;
end $$;
comment on function public._household_grant_log() is 'Records each grant and its end.';
create trigger household_grants_log after insert or delete on public.household_grants
  for each row execute function public._household_grant_log();

-- One lock for every change of a household, a member, an invitation or a grant, always taken before the first
-- row. Row locks alone deadlock here: a removal, a leaving member, a closing household and account deletion
-- reach the same members and grants in different orders. A statement trigger takes it, because a row trigger
-- runs when its row is locked already, and it covers plain statements, cascades and public.delete_account.
-- The functions below take the same lock before they read. Changes are rare and short; no read waits for it.
-- An account has to be deleted through public.delete_account. A delete straight from auth.users locks the
-- account first and gets here only by cascade, so it can still deadlock with a household change.
create function public._household_lock() returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('households', 0));
  return null;
end $$;
comment on function public._household_lock() is 'Puts every change of household rows in one order.';
do $$
declare t text;
begin
  foreach t in array array['households', 'household_members', 'household_invitations', 'household_grants'] loop
    execute format('create trigger household_lock before insert or delete on public.%I
      for each statement execute function public._household_lock()', t);
  end loop;
end $$;

-- The new household, or null when the account is in one already.
create function public.household_create(p_user_id uuid) returns uuid
  language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('households', 0));
  if exists (select 1 from public.household_members m where m.user_id = p_user_id) then return null; end if;
  insert into public.households (organizer_id) values (p_user_id) returning id into v_id;
  insert into public.household_members (household_id, user_id) values (v_id, p_user_id);
  return v_id;
end $$;
comment on function public.household_create(uuid) is 'Starts a household with its organizer as the only member.';

-- 'invited', 'not_organizer' or 'full'. An open invitation holds a seat.
create function public.household_invite(p_organizer_id uuid, p_secret_hash text, p_seats integer)
  returns table (status text, invitation_id uuid, expires_at timestamptz)
  language plpgsql security invoker set search_path = '' as $$
declare
  v_household uuid;
  v_new public.household_invitations%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended('households', 0));
  select h.id into v_household from public.households h where h.organizer_id = p_organizer_id;
  if not found then
    return query select 'not_organizer'::text, null::uuid, null::timestamptz;
    return;
  end if;
  delete from public.household_invitations i where i.household_id = v_household and i.expires_at <= now();
  if (select count(*) from public.household_members m where m.household_id = v_household)
     + (select count(*) from public.household_invitations i where i.household_id = v_household)
     >= coalesce(p_seats, 0) then
    return query select 'full'::text, null::uuid, null::timestamptz;
    return;
  end if;
  insert into public.household_invitations (household_id, secret_hash, expires_at)
  values (v_household, p_secret_hash, now() + interval '7 days') returning * into v_new;
  return query select 'invited'::text, v_new.id, v_new.expires_at;
end $$;
comment on function public.household_invite(uuid, text, integer) is
  'Stores one invitation of the organizer''s household. The caller hashes the secret with the recipient address.';

-- 'joined', 'unusable' (unknown, used, withdrawn, expired or for somebody else), 'already_member' or 'full'.
-- Only 'joined' uses the invitation up.
create function public.household_accept(p_user_id uuid, p_secret_hash text, p_seats integer) returns text
  language plpgsql security invoker set search_path = '' as $$
declare
  v_household uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('households', 0));
  select i.household_id into v_household from public.household_invitations i
   where i.secret_hash = p_secret_hash and i.expires_at > now();
  if not found then return 'unusable'; end if;
  if exists (select 1 from public.household_members m where m.user_id = p_user_id) then return 'already_member'; end if;
  if (select count(*) from public.household_members m where m.household_id = v_household) >= coalesce(p_seats, 0) then
    return 'full';
  end if;
  delete from public.household_invitations i where i.secret_hash = p_secret_hash;
  insert into public.household_members (household_id, user_id) values (v_household, p_user_id);
  return 'joined';
end $$;
comment on function public.household_accept(uuid, text, integer) is
  'Uses an invitation once and adds the member, without any grant.';

-- 'left', 'closed' (the organizer left, so the household is gone) or 'not_member'.
create function public.household_leave(p_user_id uuid) returns text
  language plpgsql security invoker set search_path = '' as $$
declare
  v_household uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('households', 0));
  select m.household_id into v_household from public.household_members m where m.user_id = p_user_id;
  if not found then return 'not_member'; end if;
  delete from public.households h where h.id = v_household and h.organizer_id = p_user_id;
  if found then return 'closed'; end if;
  delete from public.household_members m where m.household_id = v_household and m.user_id = p_user_id;
  return case when found then 'left' else 'not_member' end;
end $$;
comment on function public.household_leave(uuid) is 'Ends a membership and, by cascade, every grant to and from it.';

create function public.household_remove(p_organizer_id uuid, p_member_id uuid) returns boolean
  language plpgsql security invoker set search_path = '' as $$
declare
  v_household uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('households', 0));
  select h.id into v_household from public.households h where h.organizer_id = p_organizer_id;
  if not found or p_member_id = p_organizer_id then return false; end if;
  delete from public.household_members m where m.household_id = v_household and m.user_id = p_member_id;
  if not found then return false; end if;
  delete from public.household_invitations i where i.household_id = v_household;
  return true;
end $$;
comment on function public.household_remove(uuid, uuid) is
  'The organizer removes another member. Every open invitation is withdrawn too: which one is theirs is not stored.';

revoke all on function public._household_grant_log(), public._household_lock(),
  public.household_create(uuid), public.household_invite(uuid, text, integer),
  public.household_accept(uuid, text, integer), public.household_leave(uuid), public.household_remove(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.household_create(uuid), public.household_invite(uuid, text, integer),
  public.household_accept(uuid, text, integer), public.household_leave(uuid), public.household_remove(uuid, uuid)
  to service_role;
