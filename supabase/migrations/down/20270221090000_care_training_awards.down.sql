-- Reverses 20270221090000_care_training_awards.sql: restores the care_accolades_sync body of 20270104090000
-- verbatim, then drops the helper that it no longer calls. Awards that were given stay given.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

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

drop function if exists public._care_workout_days(uuid);

update public.care_accolade_defs set evidence_window = 'not computed: no workout log yet' where key in ('workout-pair', 'workout-10');
update public.care_accolade_defs set rule = 'the first saved note', evidence_window = 'not computed: no note table yet'
 where key = 'first-note';
