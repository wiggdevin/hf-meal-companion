-- JADOS private 1-to-1 activity shares (`social.activity_shares`).
--
--   * Stored in the private `social` schema (`social.activity_shares`), accessed ONLY by
--     `service_role`. RLS is enabled and forced with zero client policies; `public`, `anon`, and
--     `authenticated` have no schema, table, or function grants.
--   * `owner_id` and `viewer_id` are `auth.users(id)` UUIDs (not public profile ids).
--   * At most one active (non-revoked) card per `(owner_id, viewer_id, source_kind, source_id)`.
--   * `save_activity_share`, `revoke_activity_share`, and `react_activity_share` are
--     `service_role`-only SECURITY INVOKER functions with `set search_path = ''`.
--   * `react_activity_share` inserts copied lift routines into `public.training_routines`
--     (requires `20270120090000_jados_training_routines.sql` to be applied first).
--   * Exceptions emit fixed domain tokens only — never handles, UUIDs, exercises, or geometry.
--
-- Live-safe: one new empty service_role-only table, three functions in `social`, and one idempotent
--   `service_role` SELECT grant on `public.health_workouts`. Safe to re-run.
-- Deploy order: apply AFTER 20270120090000_jados_training_routines.sql and BEFORE merging app code.
-- Down: supabase/migrations/down/20270123090000_jados_activity_shares.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

create schema if not exists social;
revoke all on schema social from public, anon, authenticated;
grant usage on schema social to service_role;

create table if not exists social.activity_shares (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  viewer_id uuid not null references auth.users(id) on delete cascade,
  source_kind text not null check (source_kind in ('lift', 'track')),
  source_id uuid not null,
  revision text not null check (revision ~ '^[a-f0-9]{64}$'),
  preview jsonb not null check (
    pg_catalog.jsonb_typeof(preview) = 'object'
    and preview ?& array['kind', 'owner', 'viewer', 'segments', 'exercises', 'distanceM']
    and (preview - array['kind', 'owner', 'viewer', 'segments', 'exercises', 'distanceM']) = '{}'::jsonb
    and (
      (source_kind = 'lift' and preview ->> 'kind' = 'lift')
      or (source_kind = 'track' and preview ->> 'kind' in ('run', 'ride'))
    )
    and preview ->> 'owner' ~ '^[a-z0-9_]{3,24}$'
    and preview ->> 'viewer' ~ '^[a-z0-9_]{3,24}$'
    and pg_catalog.jsonb_typeof(preview -> 'segments') = 'array'
    and (
      case
        when pg_catalog.jsonb_typeof(preview -> 'exercises') = 'array'
          then pg_catalog.jsonb_array_length(preview -> 'exercises') <= 12
        else false
      end
    )
    and (
      (preview -> 'distanceM') = 'null'::jsonb
      or (
        case
          when pg_catalog.jsonb_typeof(preview -> 'distanceM') = 'number'
            then (preview ->> 'distanceM')::numeric >= 0
          else false
        end
      )
    )
  ),
  kudos boolean not null default false,
  copied boolean not null default false,
  copied_routine_id uuid,
  revoked_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  check (owner_id <> viewer_id),
  check (source_kind = 'lift' or (not copied and copied_routine_id is null)),
  check (copied = (copied_routine_id is not null))
);

comment on table social.activity_shares is
  'JADOS private 1-to-1 activity share cards. Accessed exclusively via service_role; denied to anon and authenticated.';

create unique index if not exists activity_shares_active_source_uidx
  on social.activity_shares (owner_id, viewer_id, source_kind, source_id)
  where revoked_at is null;

create index if not exists activity_shares_owner_active_idx
  on social.activity_shares (owner_id, created_at desc, id desc)
  where revoked_at is null;

create index if not exists activity_shares_viewer_active_idx
  on social.activity_shares (viewer_id, created_at desc, id desc)
  where revoked_at is null;

alter table social.activity_shares enable row level security;
alter table social.activity_shares force row level security;

revoke all on table social.activity_shares from public, anon, authenticated;
grant select, insert, update, delete on table social.activity_shares to service_role;

-- JF-014: `requireLive()` checks `public.health_workouts` with `service_role`; hosted Supabase
-- projects may not grant `service_role` SELECT on new public tables by default
-- (matching 20270117090000_jados_social_server_read.sql).
grant select on table public.health_workouts to service_role;

-- Atomically saves a share card keyed by caller requestId (`p_id`).
--   * Serializes concurrent calls on both `p_id` and `(owner, viewer, source_kind, source_id)` in
--     deterministic lock-key order so identical concurrent replays converge without deadlocks.
--   * Refuses with P0001 domain errors (mapped to 409):
--       - `share_conflict`: same `id` with different owner or changed data.
--       - `share_revoked`: same `id` already revoked (cannot revive).
--       - `already_shared`: another active card already exists for `(owner, viewer, source_kind, source_id)`.
--   * Allows an intentional new `id` after an earlier card for the same source/viewer was revoked.
create or replace function social.save_activity_share(
  p_id uuid,
  p_owner_id uuid,
  p_viewer_id uuid,
  p_source_kind text,
  p_source_id uuid,
  p_revision text,
  p_preview jsonb
) returns table (
  out_id uuid,
  out_owner_id uuid,
  out_viewer_id uuid,
  out_source_kind text,
  out_source_id uuid,
  out_revision text,
  out_preview jsonb,
  out_kudos boolean,
  out_copied boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_lock_id bigint;
  v_lock_source bigint;
  v_row social.activity_shares%rowtype;
begin
  if p_id is null
     or p_owner_id is null
     or p_viewer_id is null
     or p_owner_id = p_viewer_id
     or p_source_kind is null
     or p_source_kind not in ('lift', 'track')
     or p_source_id is null
     or p_revision is null
     or p_revision !~ '^[a-f0-9]{64}$'
     or p_preview is null
     or pg_catalog.jsonb_typeof(p_preview) <> 'object'
     or not (p_preview ?& array['kind', 'owner', 'viewer', 'segments', 'exercises', 'distanceM'])
     or (p_preview - array['kind', 'owner', 'viewer', 'segments', 'exercises', 'distanceM']) <> '{}'::jsonb
     or not (
       (p_source_kind = 'lift' and p_preview ->> 'kind' = 'lift')
       or (p_source_kind = 'track' and p_preview ->> 'kind' in ('run', 'ride'))
     )
     or coalesce(p_preview ->> 'owner', '') !~ '^[a-z0-9_]{3,24}$'
     or coalesce(p_preview ->> 'viewer', '') !~ '^[a-z0-9_]{3,24}$'
     or pg_catalog.jsonb_typeof(p_preview -> 'segments') <> 'array'
     or not (
       case
         when pg_catalog.jsonb_typeof(p_preview -> 'exercises') = 'array'
           then pg_catalog.jsonb_array_length(p_preview -> 'exercises') <= 12
         else false
       end
     )
     or not (
       (p_preview -> 'distanceM') = 'null'::jsonb
       or (
         case
           when pg_catalog.jsonb_typeof(p_preview -> 'distanceM') = 'number'
             then (p_preview ->> 'distanceM')::numeric >= 0
           else false
         end
       )
     ) then
    raise exception 'invalid_share' using errcode = '22023';
  end if;

  v_lock_id := pg_catalog.hashtextextended(
    'activity-share:id:' || p_id::text,
    2026121302
  );
  v_lock_source := pg_catalog.hashtextextended(
    'activity-share:source:'
      || p_owner_id::text || ':'
      || p_viewer_id::text || ':'
      || p_source_kind || ':'
      || p_source_id::text,
    2026121303
  );

  if v_lock_id <= v_lock_source then
    perform pg_catalog.pg_advisory_xact_lock(v_lock_id);
    if v_lock_source <> v_lock_id then
      perform pg_catalog.pg_advisory_xact_lock(v_lock_source);
    end if;
  else
    perform pg_catalog.pg_advisory_xact_lock(v_lock_source);
    perform pg_catalog.pg_advisory_xact_lock(v_lock_id);
  end if;

  select s.*
    into v_row
    from social.activity_shares s
   where s.id = p_id
     for update;

  if found then
    if v_row.owner_id <> p_owner_id then
      raise exception 'share_conflict' using errcode = 'P0001';
    end if;
    if v_row.revoked_at is not null then
      raise exception 'share_revoked' using errcode = 'P0001';
    end if;
    if v_row.viewer_id = p_viewer_id
       and v_row.source_kind = p_source_kind
       and v_row.source_id = p_source_id
       and v_row.revision = p_revision
       and v_row.preview = p_preview then
      out_id := v_row.id;
      out_owner_id := v_row.owner_id;
      out_viewer_id := v_row.viewer_id;
      out_source_kind := v_row.source_kind;
      out_source_id := v_row.source_id;
      out_revision := v_row.revision;
      out_preview := v_row.preview;
      out_kudos := v_row.kudos;
      out_copied := v_row.copied;
      return next;
      return;
    end if;
    raise exception 'share_conflict' using errcode = 'P0001';
  end if;

  perform 1
    from social.activity_shares s
   where s.owner_id = p_owner_id
     and s.viewer_id = p_viewer_id
     and s.source_kind = p_source_kind
     and s.source_id = p_source_id
     and s.revoked_at is null
     for update;

  if found then
    raise exception 'already_shared' using errcode = 'P0001';
  end if;

  insert into social.activity_shares as s (
    id, owner_id, viewer_id, source_kind, source_id, revision, preview
  )
  values (
    p_id, p_owner_id, p_viewer_id, p_source_kind, p_source_id, p_revision, p_preview
  )
  returning s.* into v_row;

  out_id := v_row.id;
  out_owner_id := v_row.owner_id;
  out_viewer_id := v_row.viewer_id;
  out_source_kind := v_row.source_kind;
  out_source_id := v_row.source_id;
  out_revision := v_row.revision;
  out_preview := v_row.preview;
  out_kudos := v_row.kudos;
  out_copied := v_row.copied;
  return next;
end;
$$;

comment on function social.save_activity_share(
  uuid, uuid, uuid, text, uuid, text, jsonb
) is
  'JADOS: service_role-only atomic idempotent save for private 1-to-1 activity shares.';

revoke all on function social.save_activity_share(
  uuid, uuid, uuid, text, uuid, text, jsonb
) from public, anon, authenticated;
grant execute on function social.save_activity_share(
  uuid, uuid, uuid, text, uuid, text, jsonb
) to service_role;

-- Owner-only idempotent revocation. Serializes with concurrent reactions via FOR UPDATE.
create or replace function social.revoke_activity_share(
  p_user_id uuid,
  p_id uuid
) returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_revoked_at timestamptz;
begin
  if p_user_id is null or p_id is null then
    raise exception 'invalid_share' using errcode = '22023';
  end if;

  select s.revoked_at
    into v_revoked_at
    from social.activity_shares s
   where s.id = p_id
     and s.owner_id = p_user_id
     for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  if v_revoked_at is null then
    update social.activity_shares s
       set revoked_at = pg_catalog.now(),
           updated_at = pg_catalog.now()
     where s.id = p_id
       and s.owner_id = p_user_id
       and s.revoked_at is null;
  end if;
end;
$$;

comment on function social.revoke_activity_share(uuid, uuid) is
  'JADOS: service_role-only owner-scoped idempotent revocation for activity shares.';

revoke all on function social.revoke_activity_share(uuid, uuid) from public, anon, authenticated;
grant execute on function social.revoke_activity_share(uuid, uuid) to service_role;

-- Viewer-only atomic reaction (`kudos` or `copy`) on an active share.
--   * Locks the active share scoped to `viewer_id = p_user_id` via FOR UPDATE.
--   * `kudos` is idempotent.
--   * `copy` is refused on route (`track`) shares, idempotent after the first copy, and inserts
--     sanitized lift exercises into `public.training_routines` under a fresh independent UUID at
--     `rev = 1` without ever overwriting an existing routine.
create or replace function social.react_activity_share(
  p_user_id uuid,
  p_id uuid,
  p_action text
) returns table (
  out_id uuid,
  out_owner_id uuid,
  out_viewer_id uuid,
  out_source_kind text,
  out_source_id uuid,
  out_revision text,
  out_preview jsonb,
  out_kudos boolean,
  out_copied boolean
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row social.activity_shares%rowtype;
  v_elem jsonb;
  v_clean text;
  v_key text;
  v_exercises text[] := array[]::text[];
  v_seen_keys text[] := array[]::text[];
  v_owner_handle text;
  v_routine_name text;
  v_candidate_id uuid;
  v_routine_id uuid;
  v_attempt integer;
begin
  if p_user_id is null
     or p_id is null
     or p_action is null
     or p_action not in ('copy', 'kudos') then
    raise exception 'invalid_reaction' using errcode = '22023';
  end if;

  select s.*
    into v_row
    from social.activity_shares s
   where s.id = p_id
     and s.viewer_id = p_user_id
     and s.revoked_at is null
     for update;

  if not found then
    raise exception 'not_found' using errcode = 'P0001';
  end if;

  if p_action = 'kudos' then
    if not v_row.kudos then
      update social.activity_shares s
         set kudos = true,
             updated_at = pg_catalog.now()
       where s.id = v_row.id
         and s.viewer_id = p_user_id
         and s.revoked_at is null
       returning s.* into v_row;
    end if;
  else
    if v_row.source_kind <> 'lift' or coalesce(v_row.preview ->> 'kind', '') <> 'lift' then
      raise exception 'copy_not_supported' using errcode = 'P0001';
    end if;

    if not v_row.copied then
      if pg_catalog.jsonb_typeof(v_row.preview -> 'exercises') <> 'array' then
        raise exception 'no_exercises' using errcode = 'P0001';
      end if;

      for v_elem in
        select j.value from pg_catalog.jsonb_array_elements(v_row.preview -> 'exercises') as j(value)
      loop
        if pg_catalog.jsonb_typeof(v_elem) <> 'string' then
          continue;
        end if;
        v_clean := pg_catalog.btrim(
          pg_catalog.regexp_replace(v_elem #>> '{}', '[[:cntrl:][:space:]]+', ' ', 'g')
        );
        if v_clean = '' then
          continue;
        end if;
        if pg_catalog.char_length(v_clean) > 120 then
          v_clean := pg_catalog.btrim(pg_catalog.left(v_clean, 120));
        end if;
        if v_clean = '' then
          continue;
        end if;
        v_key := pg_catalog.lower(
          pg_catalog.btrim(
            pg_catalog.regexp_replace(
              pg_catalog.normalize(v_clean, 'NFKC'),
              '[[:space:]]+',
              ' ',
              'g'
            )
          )
        );
        if not (v_key = any(v_seen_keys)) then
          v_seen_keys := pg_catalog.array_append(v_seen_keys, v_key);
          v_exercises := pg_catalog.array_append(v_exercises, v_clean);
          exit when pg_catalog.cardinality(v_exercises) >= 12;
        end if;
      end loop;

      if pg_catalog.cardinality(v_exercises) < 1 then
        raise exception 'no_exercises' using errcode = 'P0001';
      end if;

      v_owner_handle := coalesce(v_row.preview ->> 'owner', '');
      if v_owner_handle ~ '^[a-z0-9_]{3,24}$' then
        v_routine_name := 'Shared by @' || v_owner_handle;
      else
        v_routine_name := 'Shared lift';
      end if;

      v_routine_id := null;
      for v_attempt in 1..5 loop
        v_candidate_id := pg_catalog.gen_random_uuid();
        if v_candidate_id = v_row.id or v_candidate_id = v_row.source_id then
          continue;
        end if;

        insert into public.training_routines as tr (
          user_id, id, name, exercises, rev, created_at, updated_at
        )
        values (
          p_user_id, v_candidate_id, v_routine_name, v_exercises, 1,
          pg_catalog.now(), pg_catalog.now()
        )
        on conflict (user_id, id) do nothing
        returning tr.id into v_routine_id;

        exit when v_routine_id is not null;
      end loop;

      if v_routine_id is null then
        raise exception 'copy_conflict' using errcode = 'P0001';
      end if;

      update social.activity_shares s
         set copied = true,
             copied_routine_id = v_routine_id,
             updated_at = pg_catalog.now()
       where s.id = v_row.id
         and s.viewer_id = p_user_id
         and s.revoked_at is null
       returning s.* into v_row;
    end if;
  end if;

  out_id := v_row.id;
  out_owner_id := v_row.owner_id;
  out_viewer_id := v_row.viewer_id;
  out_source_kind := v_row.source_kind;
  out_source_id := v_row.source_id;
  out_revision := v_row.revision;
  out_preview := v_row.preview;
  out_kudos := v_row.kudos;
  out_copied := v_row.copied;
  return next;
end;
$$;

comment on function social.react_activity_share(uuid, uuid, text) is
  'JADOS: service_role-only viewer reaction (idempotent kudos or lift routine copy into training_routines).';

revoke all on function social.react_activity_share(uuid, uuid, text) from public, anon, authenticated;
grant execute on function social.react_activity_share(uuid, uuid, text) to service_role;
