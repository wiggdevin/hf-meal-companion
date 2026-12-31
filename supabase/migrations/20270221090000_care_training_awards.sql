-- F-176: three awards that the catalog has shown since 20261225090300 can now be earned.
--
--   workout-pair, workout-10   from health_workouts, which has every finished workout of the account: a
--                              session of Train owns a row there (20270116090000), next to what Body, the
--                              coach and Apple Health put in. A workout and its copy count once, by the
--                              rules of `withoutManualCopies` (lib/health/workouts.ts), of
--                              `oneRowPerWorkout` (lib/server/workouts.ts) and of the links that the
--                              person made (20270118090000). Its day is the day it began, in its
--                              own zone, as Body shows it. One that is not over yet, or was removed, does
--                              not count.
--   first-note                 the first note on a meal of the plan, on a logged meal or on a workout. A
--                              food's note does not count: the app writes its own there ("removed from
--                              Favored by ...").
--
-- weight-milestone stays not computed: a prize for weight loss is the owner's decision.
-- `evidence.day` says when a workout award was reached, as `earned_at` is only when the app looked.
--
-- Past rows count, so nothing is lost by the time this is applied. Live-safe: one new revoked function,
-- one function body replaced with the same signature and grants, three texts in the catalog; no lock on a
-- table that people write to. Apply before the code merges. The code runs without it as well: the three
-- awards then stay open in the list.
-- Down: supabase/migrations/down/20270221090000_care_training_awards.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

update public.care_accolade_defs set evidence_window = 'all time' where key in ('workout-pair', 'workout-10', 'first-note');
update public.care_accolade_defs set rule = 'the first note on a planned meal, a logged meal or a workout' where key = 'first-note';

-- The days with a finished workout, the earliest first, each once.
create function public._care_workout_days(p_user uuid) returns date[]
  language sql stable security definer set search_path = public as $fn$
    with done as (
      -- A phone that connects again sends its workouts again, in the zone it is in by then. One row of each
      -- counts, the one that Body picks (`oneRowPerWorkout` in lib/server/workouts.ts).
      select distinct on (coalesce(w.vendor_workout_id, w.id::text))
             coalesce(w.vendor_workout_id, w.id::text) as workout, w.source_id is null as by_hand, w.modality, w.start_time, w.end_time,
             case when w.source_id is null and w.request_id like 'training:%' then substr(w.request_id, 10) end as session_id,
             -- A zone that Postgres does not know would fail every award.
             (w.start_time at time zone case when w.tz in (select name from pg_timezone_names) then w.tz else 'UTC' end)::date as day
        from health_workouts w
       where w.user_id = p_user and w.deleted_at is null and w.end_time <= now()
       order by coalesce(w.vendor_workout_id, w.id::text), (w.rpe is not null or w.notes is not null) desc, w.created_at, w.id
    ), told as (
      -- What the person said about a session and a workout, whichever row of the workout they said it of.
      select coalesce(w.vendor_workout_id, w.id::text) as workout, l.session_id::text as session_id, bool_or(l.status = 'linked') as linked
        from training_import_links l
        join health_workouts w on w.id = l.workout_id and w.user_id = p_user and w.source_id is not null and w.deleted_at is null
       where l.user_id = p_user group by 1, 2
    )
    select coalesce(array_agg(distinct d.day order by d.day), '{}'::date[]) from done d
     where not d.by_hand or not (
       exists (select 1 from told t where t.linked and t.session_id = d.session_id)
       -- Where the person said nothing: half of the shorter one in common.
       or exists (select 1 from done o where not o.by_hand and d.modality = o.modality
            and least(d.end_time, o.end_time) - greatest(d.start_time, o.start_time)
              >= least(d.end_time - d.start_time, o.end_time - o.start_time) / 2
            and not exists (select 1 from told t where t.workout = o.workout and t.session_id = d.session_id)))
  $fn$;
revoke all on function public._care_workout_days(uuid) from public, anon, authenticated;

create or replace function public.care_accolades_sync(p_user_id uuid, p_local_date date, p_zone text)
  returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  v_today date;
  v_day date;
  v_active_dates integer;
  v_granted jsonb := '[]'::jsonb;
  v_row care_accolades%rowtype;
  v_monday date;
  v_week_dates integer;
  v_gap_start date;
  v_workout_days date[];
  v_pair_day date;
begin
  perform _sync_assert_caller(p_user_id);
  -- Sol review finding: this function used to trust p_local_date outright (and never read
  -- p_zone at all), so a direct caller naming a future Sunday with future-dated log rows could
  -- grant full-week before that week was real. The two date-gated checks below now run only
  -- when p_local_date is the account's own current day, anchored the same way
  -- care_points_sync is (the account's stored zone first; 20261225090100's _care_effective_zone).
  v_today := case when p_zone is not null and char_length(p_zone) between 1 and 64
    then (now() at time zone _care_effective_zone(p_user_id, p_zone))::date else null end;
  -- W067 (audit A108): the account's day for the two date-gated grants below. A phone day one date
  -- behind the stored zone's today is used as sent; any other date, a day ahead included, is
  -- clamped to that today, so neither grant ever reads a date the stored zone has not reached
  -- (care_points_sync's window also takes a day ahead, but only for pending Seeds that settle
  -- after a recheck; an accolade is permanent). A null p_local_date (or zone) keeps v_day null and
  -- skips both, as before.
  v_day := _care_accolade_day(p_local_date, v_today);

  if exists (select 1 from log_entries where user_id = p_user_id and deleted_at is null) then
    v_row := _care_accolade_grant(p_user_id, 'first-meal', '{}'::jsonb);
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;

  if exists (select 1 from plan_days where user_id = p_user_id and day_complete_at is not null) then
    v_row := _care_accolade_grant(p_user_id, 'first-complete-day', '{}'::jsonb);
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;

  if exists (select 1 from recipe_plan_selections where user_id = p_user_id) then
    v_row := _care_accolade_grant(p_user_id, 'first-recipe', '{}'::jsonb);
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;

  select count(distinct local_date) into v_active_dates from log_entries
   where user_id = p_user_id and deleted_at is null;
  if v_active_dates >= 7 then
    v_row := _care_accolade_grant(p_user_id, 'seven-days', jsonb_build_object('activeDates', v_active_dates));
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;
  if v_active_dates >= 30 then
    v_row := _care_accolade_grant(p_user_id, 'thirty-days', jsonb_build_object('activeDates', v_active_dates));
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;

  if (select count(distinct local_date) from care_points_ledger
       where user_id = p_user_id and kind = 'protein_goal' and status = 'settled') >= 5 then
    v_row := _care_accolade_grant(p_user_id, 'protein-5', '{}'::jsonb);
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;
  if (select count(distinct local_date) from care_points_ledger
       where user_id = p_user_id and kind = 'water_goal' and status = 'settled') >= 5 then
    v_row := _care_accolade_grant(p_user_id, 'water-5', '{}'::jsonb);
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;
  if (select count(distinct local_date) from care_points_ledger
       where user_id = p_user_id and kind in ('protein_goal', 'water_goal') and status = 'settled') >= 5 then
    v_row := _care_accolade_grant(p_user_id, 'goal-5', '{}'::jsonb);
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;
  if (select count(distinct local_date) from care_points_ledger
       where user_id = p_user_id and kind in ('protein_goal', 'water_goal') and status = 'settled') >= 20 then
    v_row := _care_accolade_grant(p_user_id, 'goal-20', '{}'::jsonb);
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;

  -- The two workout awards. The days are read only while one of the two is open.
  if exists (select 1 from care_accolade_defs d where d.key in ('workout-pair', 'workout-10') and not exists (
       select 1 from care_accolades a where a.user_id = p_user_id and a.key = d.key and a.version = d.version)) then
    v_workout_days := _care_workout_days(p_user_id);
    select min(day) into v_pair_day from unnest(v_workout_days) day where day - 1 = any(v_workout_days);
    if v_pair_day is not null then
      v_row := _care_accolade_grant(p_user_id, 'workout-pair', jsonb_build_object('day', v_pair_day));
      if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
    end if;
    if cardinality(v_workout_days) >= 10 then
      v_row := _care_accolade_grant(p_user_id, 'workout-10', jsonb_build_object('day', v_workout_days[10]));
      if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
    end if;
  end if;

  if exists (select 1 from plan_days where user_id = p_user_id and jsonb_path_exists(slot_notes, '$.* ? (@ like_regex "\\S")'))
     or exists (select 1 from log_entries where user_id = p_user_id and deleted_at is null and note ~ '\S')
     or exists (select 1 from health_workouts where user_id = p_user_id and deleted_at is null and notes ~ '\S') then
    v_row := _care_accolade_grant(p_user_id, 'first-note', '{}'::jsonb);
    if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
  end if;

  -- full-week (W067, audit A107): a retained meal on all seven dates of a local Monday-Sunday
  -- week that has closed. Any sync checks the week before the account's day (so a Monday-to-
  -- Saturday sync still grants it), and on a Sunday the week ending that day, as before. v_day is
  -- never past the stored zone's today, so both weeks end on or before it: a stored Saturday with
  -- a phone already on Sunday checks only the week before.
  if v_day is not null then
    foreach v_monday in array _care_full_week_mondays(v_day)
    loop
      select count(distinct local_date) into v_week_dates from log_entries
       where user_id = p_user_id and deleted_at is null and local_date between v_monday and v_monday + 6;
      if v_week_dates = 7 then
        v_row := _care_accolade_grant(p_user_id, 'full-week', jsonb_build_object('week', v_monday));
        if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
      end if;
    end loop;
  end if;

  -- welcome-back: active today, with a 7+ day silent gap right before it and at least one date
  -- before that gap. awards.ts's "at most once a month" is a weaker requirement than a grant
  -- ever earns only once (unique on user+key+version); this satisfies it without a time window.
  -- Only for the account's own day (v_day above: never past the stored zone's today).
  if v_day is not null
     and exists (select 1 from log_entries where user_id = p_user_id and local_date = v_day
                   and deleted_at is null) then
    select max(local_date) into v_gap_start from log_entries
     where user_id = p_user_id and deleted_at is null and local_date < v_day;
    if v_gap_start is not null and v_day - v_gap_start >= 8 then
      v_row := _care_accolade_grant(p_user_id, 'welcome-back', jsonb_build_object('gapStart', v_gap_start));
      if v_row.key is not null then v_granted := v_granted || to_jsonb(v_row.key); end if;
    end if;
  end if;

  return jsonb_build_object('granted', v_granted);
end $$;
revoke all on function public.care_accolades_sync(uuid, date, text) from public, anon, authenticated;
grant execute on function public.care_accolades_sync(uuid, date, text) to authenticated, service_role;
