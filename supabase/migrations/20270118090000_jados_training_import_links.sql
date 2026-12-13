-- JADOS 05a: explicit watch-workout import links for finished training sessions (JE-013, JE-014, JE-015).
--
--   * training_import_links: one row per (user_id, session_id, workout_id) recording the person's
--     explicit choice (`linked` or `unlinked`). Partial unique indexes allow each import to link to
--     at most one session and each session to link to at most one import. A later re-import updates
--     only `health_workouts` and never touches this table, and an explicit `unlinked` row tells the
--     automatic overlap pass not to merge that pair again.
--   * training_import_link_requests: immutable per-account receipts keyed by `(user_id, request_id)`
--     so a retried link or unlink does nothing twice (even if the user changed the link in between)
--     and reusing a request id for a different target or action is refused (`idempotency_conflict`).
--   * set_training_import_link: security invoker function that checks ownership, finished status,
--     import-only (`source_id is not null`), uniqueness and idempotency in one transaction.
--   * RLS: owner select/insert/update on `training_import_links` (same-owner workout check, no delete);
--     owner select/insert on `training_import_link_requests` (no update/delete).
--
-- Live-safe: two new empty tables and one new function; no existing table or function changes.
-- Idempotent: can run again over an earlier copy of itself.
-- Must reach production before the code that calls it merges; until then import-link routes answer 503.
-- Down: supabase/migrations/down/20270118090000_jados_training_import_links.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.training_import_links (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  workout_id uuid not null references public.health_workouts(id) on delete cascade,
  status text not null check (status in ('linked', 'unlinked')),
  request_id text not null check (char_length(request_id) between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, session_id, workout_id),
  foreign key (user_id, session_id) references public.training_sessions(user_id, id) on delete cascade
);
comment on table public.training_import_links is
  'JADOS 05a: explicit link or unlink between a finished training session and an imported workout. Owner select/insert/update.';

create index if not exists training_import_links_workout_idx
  on public.training_import_links (workout_id);
create unique index if not exists training_import_links_one_workout
  on public.training_import_links (user_id, workout_id)
  where status = 'linked';
create unique index if not exists training_import_links_one_session
  on public.training_import_links (user_id, session_id)
  where status = 'linked';

alter table public.training_import_links enable row level security;
drop policy if exists training_import_links_owner_read on public.training_import_links;
create policy training_import_links_owner_read on public.training_import_links for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists training_import_links_owner_insert on public.training_import_links;
create policy training_import_links_owner_insert on public.training_import_links for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.health_workouts w
     where w.id = workout_id and w.user_id = (select auth.uid())));
drop policy if exists training_import_links_owner_update on public.training_import_links;
create policy training_import_links_owner_update on public.training_import_links for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and exists (
    select 1 from public.health_workouts w
     where w.id = workout_id and w.user_id = (select auth.uid())));
revoke all on table public.training_import_links from public, anon, authenticated;
grant select, insert, update on table public.training_import_links to authenticated;

create table if not exists public.training_import_link_requests (
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id text not null check (char_length(request_id) between 1 and 100),
  session_id uuid not null,
  workout_id uuid not null,
  action text not null check (action in ('link', 'unlink')),
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);
comment on table public.training_import_link_requests is
  'JADOS 05a: idempotency receipts for explicit training import link and unlink operations. Owner select/insert.';

alter table public.training_import_link_requests enable row level security;
drop policy if exists training_import_link_requests_owner_read on public.training_import_link_requests;
create policy training_import_link_requests_owner_read on public.training_import_link_requests for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists training_import_link_requests_owner_insert on public.training_import_link_requests;
create policy training_import_link_requests_owner_insert on public.training_import_link_requests for insert to authenticated
  with check (user_id = (select auth.uid()));
revoke all on table public.training_import_link_requests from public, anon, authenticated;
grant select, insert on table public.training_import_link_requests to authenticated;

create or replace function public.set_training_import_link(
  p_session_id uuid, p_workout_id uuid, p_action text, p_request_id text
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  v_prev record;
  v_status text;
  v_source_id uuid;
  v_deleted_at timestamptz;
  v_constraint text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_session_id is null or p_workout_id is null
    or p_action is null or p_action not in ('link', 'unlink')
    or p_request_id is null or char_length(p_request_id) not between 1 and 100 then
    raise exception 'invalid link request' using errcode = '22023';
  end if;

  insert into public.training_import_link_requests (user_id, request_id, session_id, workout_id, action)
  values (v_uid, p_request_id, p_session_id, p_workout_id, p_action)
  on conflict (user_id, request_id) do nothing;
  if not found then
    select r.session_id, r.workout_id, r.action into v_prev
      from public.training_import_link_requests r
     where r.user_id = v_uid and r.request_id = p_request_id;
    if v_prev.session_id = p_session_id and v_prev.workout_id = p_workout_id and v_prev.action = p_action then
      return 'replayed';
    end if;
    raise exception 'idempotency_conflict' using errcode = 'P0001';
  end if;

  select s.status into v_status
    from public.training_sessions s
   where s.user_id = v_uid and s.id = p_session_id
     for share;
  if not found then
    raise exception 'session_not_found' using errcode = 'P0001';
  end if;
  if v_status <> 'finished' then
    raise exception 'session_not_finished' using errcode = 'P0001';
  end if;

  select w.source_id, w.deleted_at into v_source_id, v_deleted_at
    from public.health_workouts w
   where w.user_id = v_uid and w.id = p_workout_id
     for share;
  if not found then
    raise exception 'workout_not_found' using errcode = 'P0001';
  end if;
  if v_source_id is null then
    raise exception 'not_an_import' using errcode = 'P0001';
  end if;
  if p_action = 'link' and v_deleted_at is not null then
    raise exception 'workout_not_found' using errcode = 'P0001';
  end if;

  if p_action = 'link' then
    if exists (
      select 1 from public.training_import_links l
       where l.user_id = v_uid and l.workout_id = p_workout_id
         and l.status = 'linked' and l.session_id <> p_session_id
    ) then
      raise exception 'import_already_linked' using errcode = 'P0001';
    end if;
    -- A linked import that was later deleted shows no Unlink, so it must not hold the session.
    update public.training_import_links l
       set status = 'unlinked', updated_at = now()
     where l.user_id = v_uid and l.session_id = p_session_id
       and l.status = 'linked' and l.workout_id <> p_workout_id
       and exists (select 1 from public.health_workouts w
                    where w.id = l.workout_id and w.user_id = v_uid and w.deleted_at is not null);
    if exists (
      select 1 from public.training_import_links l
       where l.user_id = v_uid and l.session_id = p_session_id
         and l.status = 'linked' and l.workout_id <> p_workout_id
    ) then
      raise exception 'session_already_linked' using errcode = 'P0001';
    end if;
    begin
      insert into public.training_import_links (user_id, session_id, workout_id, status, request_id, updated_at)
      values (v_uid, p_session_id, p_workout_id, 'linked', p_request_id, now())
      on conflict (user_id, session_id, workout_id)
      do update set status = 'linked', request_id = excluded.request_id, updated_at = now();
    exception when unique_violation then
      get stacked diagnostics v_constraint = constraint_name;
      if v_constraint = 'training_import_links_one_workout' then
        raise exception 'import_already_linked' using errcode = 'P0001';
      elsif v_constraint = 'training_import_links_one_session' then
        raise exception 'session_already_linked' using errcode = 'P0001';
      end if;
      raise;
    end;
  else
    insert into public.training_import_links (user_id, session_id, workout_id, status, request_id, updated_at)
    values (v_uid, p_session_id, p_workout_id, 'unlinked', p_request_id, now())
    on conflict (user_id, session_id, workout_id)
    do update set status = 'unlinked', request_id = excluded.request_id, updated_at = now();
  end if;

  return 'applied';
end $$;
comment on function public.set_training_import_link(uuid, uuid, text, text) is
  'JADOS 05a: links or unlinks one imported workout and one finished training session for the caller, idempotently.';
revoke all on function public.set_training_import_link(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_training_import_link(uuid, uuid, text, text) to authenticated;
