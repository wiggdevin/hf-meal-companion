-- Lane 4: `health_ingest_record_v2`, the HealthKit ingest in ONE transaction: the dedupe event, the
-- samples, the workouts upsert and the vendor deletes. PostgREST runs one call as one transaction,
-- so a failure anywhere rolls the event back and the client's identical retry is applied in full
-- (the same reasoning as `health_ingest_record`, 20261230091000).
--
--   * Samples go through the existing `health_ingest_apply` (basal_energy included; the contract
--     decides which types a source may send).
--   * Workouts upsert on (user_id, source_id, vendor_workout_id). A re-send moves the row only when
--     it is newer (vendor_updated_at, as the sample upsert does). It never clears `deleted_at`: a
--     workout deleted on the phone or by the vendor stays deleted, so a stale copy cannot bring it
--     back. A payload that repeats a vendor id keeps only its newest entry.
--   * `p_deleted` names vendor ids the vendor reported deleted ({kind: 'sample'|'workout',
--     vendor_id}). A workout is soft-deleted (`deleted_at`). A sample row is removed:
--     health_samples has no deleted_at column and every reader (daily_health, weigh_ins, the
--     estimator) would have to learn one; the vendor withdrew the reading, so no reader should see
--     it. Both are scoped to this account AND this source, so a vendor delete can never reach
--     another source's rows.
--   * The source must be the caller's own and not revoked (checked by health_ingest_event and
--     health_ingest_apply, which this function calls first).
--
-- `health_ingest_record` is unchanged: legacy Shortcut and Health Auto Export payloads keep using
-- it (lib/server/health-ingest.ts picks v2 only for a payload that has workouts, deletes or
-- version 2).
--
-- Grants: service_role only. Live-safe: one new function. Order: after
-- 20270113090000_healthkit_workouts; before the code that calls it merges.
-- Down: supabase/migrations/down/20270113090100_health_ingest_v2.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create index if not exists health_samples_vendor_delete_idx on public.health_samples
  (user_id, source_id, vendor_sample_id) where vendor_sample_id is not null;

create or replace function public.health_ingest_record_v2(p_user_id uuid, p_source_id uuid,
    p_payload_hash bytea, p_samples jsonb, p_workouts jsonb, p_deleted jsonb)
  returns table (event_id uuid, is_new boolean, accepted int, updated int, skipped int,
                 workouts_written int, workouts_skipped int, deleted int)
  language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_event uuid; v_new boolean; v_total int; v_written int; v_samples int; v_workouts int;
begin
  select e.id, e.is_new into v_event, v_new
    from public.health_ingest_event(p_user_id, p_source_id, p_payload_hash, 'applied') e;
  event_id := v_event;
  is_new := v_new;
  accepted := 0; updated := 0; skipped := 0;
  workouts_written := 0; workouts_skipped := 0; deleted := 0;
  if not v_new then
    return next;
    return;
  end if;

  -- Also re-checks that the source is this account's own and not revoked.
  select a.accepted, a.updated, a.skipped into accepted, updated, skipped
    from public.health_ingest_apply(p_user_id, p_source_id, v_event,
                                    coalesce(p_samples, '[]'::jsonb)) a;

  select count(*) into v_total from jsonb_array_elements(coalesce(p_workouts, '[]'::jsonb));
  with parsed as (
    select * from jsonb_to_recordset(coalesce(p_workouts, '[]'::jsonb)) as x(
      vendor_workout_id text, modality text, title text, start_time timestamptz,
      end_time timestamptz, tz text, active_kcal numeric, distance_m numeric, avg_hr_bpm numeric,
      vendor_updated_at timestamptz)
    where x.vendor_workout_id is not null
  ),
  incoming as (
    select distinct on (p.vendor_workout_id) p.*
      from parsed p
     order by p.vendor_workout_id, p.vendor_updated_at desc nulls last
  ),
  written as (
    insert into public.health_workouts (user_id, source_id, vendor_workout_id, modality, title,
                                        start_time, end_time, tz, active_kcal, distance_m,
                                        avg_hr_bpm, vendor_updated_at)
    select p_user_id, p_source_id, i.vendor_workout_id, i.modality, i.title, i.start_time,
           i.end_time, coalesce(i.tz, 'UTC'), i.active_kcal, i.distance_m, i.avg_hr_bpm,
           i.vendor_updated_at
      from incoming i
    on conflict (user_id, source_id, vendor_workout_id)
      where vendor_workout_id is not null and source_id is not null
    do update
       set modality = excluded.modality, title = excluded.title,
           start_time = excluded.start_time, end_time = excluded.end_time, tz = excluded.tz,
           active_kcal = excluded.active_kcal, distance_m = excluded.distance_m,
           avg_hr_bpm = excluded.avg_hr_bpm, vendor_updated_at = excluded.vendor_updated_at,
           rev = health_workouts.rev + 1, updated_at = now()
     where health_workouts.deleted_at is null
       and (excluded.vendor_updated_at is null
            or health_workouts.vendor_updated_at is null
            or excluded.vendor_updated_at > health_workouts.vendor_updated_at)
    returning 1
  )
  select count(*)::int into v_written from written;
  workouts_written := coalesce(v_written, 0);
  workouts_skipped := v_total - workouts_written;

  with gone as (
    select x.kind, x.vendor_id
      from jsonb_to_recordset(coalesce(p_deleted, '[]'::jsonb)) as x(kind text, vendor_id text)
     where x.vendor_id is not null
  ),
  samples_gone as (
    delete from public.health_samples hs
     using gone g
     where g.kind = 'sample' and hs.user_id = p_user_id and hs.source_id = p_source_id
       and hs.vendor_sample_id = g.vendor_id
    returning 1
  )
  select count(*)::int into v_samples from samples_gone;

  with gone as (
    select x.kind, x.vendor_id
      from jsonb_to_recordset(coalesce(p_deleted, '[]'::jsonb)) as x(kind text, vendor_id text)
     where x.vendor_id is not null
  ),
  workouts_gone as (
    update public.health_workouts w
       set deleted_at = now(), rev = w.rev + 1, updated_at = now()
      from gone g
     where g.kind = 'workout' and w.user_id = p_user_id and w.source_id = p_source_id
       and w.vendor_workout_id = g.vendor_id and w.deleted_at is null
    returning 1
  )
  select count(*)::int into v_workouts from workouts_gone;
  deleted := coalesce(v_samples, 0) + coalesce(v_workouts, 0);
  return next;
end; $$;
revoke all on function public.health_ingest_record_v2(uuid, uuid, bytea, jsonb, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.health_ingest_record_v2(uuid, uuid, bytea, jsonb, jsonb, jsonb)
  to service_role;
