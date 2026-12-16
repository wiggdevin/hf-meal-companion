-- JADOS 05b: private workout GPS tracks attached to health_workouts.
--
--   * workout_tracks: keyed by (user_id, workout_id) with unique (user_id, source, id), so two
--     accounts never collide on or reveal each other's track UUIDs, and each workout carries at
--     most one track.
--   * Owner-only RLS for authenticated (select, insert). No update or delete grant; no anon
--     access. Tracks are immutable once saved; hiding follows soft-deleting the workout.
--   * save_workout_track runs SECURITY INVOKER with fixed empty search_path and auth.uid()
--     ownership checks. One transaction attaches or creates the workout and stores the track.
--
-- Live-safe: one new empty table and one new function; no existing table or function changes.
-- Idempotent: can run again over an earlier copy of itself.
-- Must reach production before the code that calls it merges; until then /api/training/tracks answers 503.
-- Down: supabase/migrations/down/20270122090000_jados_workout_tracks.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.workout_tracks (
  user_id uuid not null references auth.users(id) on delete cascade,
  workout_id uuid not null references public.health_workouts(id) on delete cascade,
  source text not null check (source in ('healthkit', 'recorder')),
  id uuid not null,
  start_time timestamptz not null check (pg_catalog.isfinite(start_time)),
  track jsonb not null check (
    pg_catalog.jsonb_typeof(track) = 'object'
    and track ->> 'version' = '1'
    and track ->> 'source' = source
    and track ->> 'id' = id::text
    and track ->> 'sport' in ('run', 'ride')
    and pg_catalog.jsonb_typeof(track -> 'segments') = 'array'
  ),
  created_at timestamptz not null default now(),
  primary key (user_id, workout_id),
  unique (user_id, source, id)
);

comment on table public.workout_tracks is
  'JADOS 05b: account-scoped private route tracks linked to health_workouts. Owner select/insert.';

create index if not exists workout_tracks_user_recent
  on public.workout_tracks (user_id, start_time desc, created_at desc, workout_id desc);

create index if not exists workout_tracks_workout_idx
  on public.workout_tracks (workout_id);

alter table public.workout_tracks enable row level security;

drop policy if exists workout_tracks_owner_read on public.workout_tracks;
create policy workout_tracks_owner_read on public.workout_tracks
  for select to authenticated
  using (
    user_id = (select auth.uid()) and exists (
      select 1 from public.health_workouts w
       where w.id = workout_id and w.user_id = (select auth.uid()) and w.deleted_at is null
    )
  );

drop policy if exists workout_tracks_owner_insert on public.workout_tracks;
create policy workout_tracks_owner_insert on public.workout_tracks
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.health_workouts w
       where w.id = workout_id
         and w.user_id = (select auth.uid())
         and w.deleted_at is null
    )
  );

revoke all on table public.workout_tracks from public, anon, authenticated;
grant select, insert on table public.workout_tracks to authenticated;
grant all privileges on table public.workout_tracks to service_role;

-- Atomically saves a private track and creates or attaches its health_workouts row.
--   * Idempotent under concurrent identical replays: serializes on (user_id, source, id)
--     with a transaction-scoped advisory lock and returns the single stored row.
--   * Refuses with P0001 domain errors (mapped to 409) on changed payload, deleted workout,
--     ambiguous/mismatched HealthKit workout, or missing/ambiguous active HealthKit source.
--   * Never echoes coordinates or track JSON in exception messages.
create or replace function public.save_workout_track(
  p_user_id uuid,
  p_source text,
  p_track_id uuid,
  p_sport text,
  p_start_time timestamptz,
  p_end_time timestamptz,
  p_tz text,
  p_distance_m numeric,
  p_track jsonb
) returns table (saved_workout_id uuid, saved_track jsonb)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_existing_workout_id uuid;
  v_existing_track jsonb;
  v_deleted_at timestamptz;
  v_workout_id uuid;
  v_title text;
  v_request_id text;
  v_vendor_id text;
  v_found_match boolean := false;
  v_match record;
  v_source_ids uuid[];
  v_source_id uuid;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id <> v_uid then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_source is null or p_source not in ('healthkit', 'recorder')
     or p_track_id is null
     or p_sport is null or p_sport not in ('run', 'ride')
     or p_start_time is null or p_end_time is null
     or not pg_catalog.isfinite(p_start_time) or not pg_catalog.isfinite(p_end_time)
     or p_end_time <= p_start_time
     or p_end_time - p_start_time > interval '1440 minutes'
     or p_tz is null or pg_catalog.char_length(p_tz) not between 1 and 64
     or p_distance_m is null
     or p_distance_m = 'NaN'::numeric
     or p_distance_m < 0
     or p_distance_m > 1000000000
     or p_track is null or pg_catalog.jsonb_typeof(p_track) <> 'object'
     or p_track ->> 'version' <> '1'
     or p_track ->> 'source' <> p_source
     or p_track ->> 'id' <> p_track_id::text
     or p_track ->> 'sport' <> p_sport
     or p_track ->> 'tz' <> p_tz
     or p_track ->> 'start' is null
     or p_track ->> 'end' is null
     or (p_track ->> 'start')::timestamptz <> p_start_time
     or (p_track ->> 'end')::timestamptz <> p_end_time
     or pg_catalog.jsonb_typeof(p_track -> 'segments') <> 'array' then
    raise exception 'invalid_track' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      v_uid::text || ':' || p_source || ':' || p_track_id::text,
      2026121301
    )
  );

  select wt.workout_id, wt.track, w.deleted_at
    into v_existing_workout_id, v_existing_track, v_deleted_at
    from public.workout_tracks wt
    join public.health_workouts w
      on w.id = wt.workout_id and w.user_id = wt.user_id
   where wt.user_id = v_uid
     and wt.source = p_source
     and wt.id = p_track_id;

  if found then
    if v_deleted_at is not null then
      raise exception 'workout_deleted' using errcode = 'P0001';
    end if;
    if v_existing_track = p_track then
      saved_workout_id := v_existing_workout_id;
      saved_track := v_existing_track;
      return next;
      return;
    end if;
    raise exception 'track_conflict' using errcode = 'P0001';
  end if;

  v_title := case p_sport when 'run' then 'Run' else 'Ride' end;

  if p_source = 'recorder' then
    v_request_id := 'workout-track:' || p_track_id::text;

    select w.id, w.deleted_at
      into v_workout_id, v_deleted_at
      from public.health_workouts w
     where w.user_id = v_uid
       and w.request_id = v_request_id;

    if found then
      if v_deleted_at is not null then
        raise exception 'workout_deleted' using errcode = 'P0001';
      end if;
      raise exception 'workout_conflict' using errcode = 'P0001';
    end if;

    insert into public.health_workouts (
      user_id, source_id, request_id, modality, title,
      start_time, end_time, tz, distance_m
    )
    values (
      v_uid, null, v_request_id, 'endurance', v_title,
      p_start_time, p_end_time, p_tz, p_distance_m
    )
    on conflict (user_id, request_id) where request_id is not null do nothing
    returning id into v_workout_id;

    if v_workout_id is null then
      select w.deleted_at
        into v_deleted_at
        from public.health_workouts w
       where w.user_id = v_uid
         and w.request_id = v_request_id;
      if v_deleted_at is not null then
        raise exception 'workout_deleted' using errcode = 'P0001';
      end if;
      raise exception 'workout_conflict' using errcode = 'P0001';
    end if;
  else
    begin
      select w.id, w.modality, w.start_time, w.end_time, w.deleted_at
        into strict v_match
        from public.health_workouts w
        join public.health_sources s
          on s.id = w.source_id and s.user_id = w.user_id
       where w.user_id = v_uid
         and s.kind = 'apple_healthkit'
         and w.vendor_workout_id is not null
         and pg_catalog.lower(w.vendor_workout_id) = p_track_id::text
         for update of w;
      v_found_match := true;
    exception
      when no_data_found then
        v_found_match := false;
      when too_many_rows then
        raise exception 'workout_ambiguous' using errcode = 'P0001';
    end;

    if v_found_match then
      if v_match.deleted_at is not null then
        raise exception 'workout_deleted' using errcode = 'P0001';
      end if;
      if v_match.modality <> 'endurance'
         or v_match.start_time < p_start_time - interval '1 second'
         or v_match.start_time > p_start_time + interval '1 second'
         or v_match.end_time < p_end_time - interval '1 second'
         or v_match.end_time > p_end_time + interval '1 second' then
        raise exception 'workout_mismatch' using errcode = 'P0001';
      end if;
      v_workout_id := v_match.id;
    else
      select pg_catalog.array_agg(s.id)
        into v_source_ids
        from public.health_sources s
       where s.user_id = v_uid
         and s.kind = 'apple_healthkit'
         and s.revoked_at is null;

      if v_source_ids is null or pg_catalog.cardinality(v_source_ids) = 0 then
        raise exception 'healthkit_source_missing' using errcode = 'P0001';
      end if;
      if pg_catalog.cardinality(v_source_ids) > 1 then
        raise exception 'healthkit_source_ambiguous' using errcode = 'P0001';
      end if;

      v_source_id := v_source_ids[1];
      v_vendor_id := pg_catalog.upper(p_track_id::text);

      insert into public.health_workouts (
        user_id, source_id, vendor_workout_id, modality, title,
        start_time, end_time, tz, distance_m
      )
      values (
        v_uid, v_source_id, v_vendor_id, 'endurance', v_title,
        p_start_time, p_end_time, p_tz, p_distance_m
      )
      on conflict (user_id, source_id, vendor_workout_id)
        where vendor_workout_id is not null and source_id is not null
      do nothing
      returning id into v_workout_id;

      if v_workout_id is null then
        select w.id, w.modality, w.start_time, w.end_time, w.deleted_at
          into v_match
          from public.health_workouts w
         where w.user_id = v_uid
           and w.source_id = v_source_id
           and w.vendor_workout_id = v_vendor_id
           for update;
        if not found then
          raise exception 'workout_conflict' using errcode = 'P0001';
        end if;
        if v_match.deleted_at is not null then
          raise exception 'workout_deleted' using errcode = 'P0001';
        end if;
        if v_match.modality <> 'endurance'
           or v_match.start_time < p_start_time - interval '1 second'
           or v_match.start_time > p_start_time + interval '1 second'
           or v_match.end_time < p_end_time - interval '1 second'
           or v_match.end_time > p_end_time + interval '1 second' then
          raise exception 'workout_mismatch' using errcode = 'P0001';
        end if;
        v_workout_id := v_match.id;
      end if;
    end if;
  end if;

  insert into public.workout_tracks (
    user_id, workout_id, source, id, start_time, track
  )
  values (
    v_uid, v_workout_id, p_source, p_track_id, p_start_time, p_track
  )
  on conflict (user_id, workout_id) do nothing;

  if not found then
    raise exception 'track_conflict' using errcode = 'P0001';
  end if;

  saved_workout_id := v_workout_id;
  saved_track := p_track;
  return next;
end;
$$;

comment on function public.save_workout_track(
  uuid, text, uuid, text, timestamptz, timestamptz, text, numeric, jsonb
) is
  'JADOS 05b: security-invoker atomic save for private tracks and their health_workouts row.';

revoke all on function public.save_workout_track(
  uuid, text, uuid, text, timestamptz, timestamptz, text, numeric, jsonb
) from public, anon, authenticated;
grant execute on function public.save_workout_track(
  uuid, text, uuid, text, timestamptz, timestamptz, text, numeric, jsonb
) to authenticated;

notify pgrst, 'reload schema';
