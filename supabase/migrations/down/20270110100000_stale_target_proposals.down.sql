-- Down for 20270110100000_stale_target_proposals. Removes the trigger, the approval's base check
-- and base_target_profile_id, and restores the 4-argument write_target_proposal (20261024093200).
-- Proposals it rejected stay rejected: nothing records which ones they were, and a stale proposal
-- must not become approvable again.
-- Roll back the app build that passes p_base_target_profile_id first: the 4-argument function does
-- not accept it.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop trigger if exists target_profiles_reject_pending_proposals on public.target_profiles;
drop function if exists public._target_profiles_reject_pending_proposals();

do $migration$
declare
  definition text;
  anchor constant text := 'perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));';
  backstop constant text := anchor || $block$
  -- 20270110100000 (audit 2026-12-08 L5-1, L5-2): the proposal's base must still be the revision in
  -- force on the account's day. Both read again here, under the target lock every revision writer
  -- takes (the day too: a time-zone change may have committed while this call waited).
  v_day := public._account_local_date(p_user_id);
  select * into v_active from target_profiles
    where user_id = p_user_id and effective_from <= v_day
    order by effective_from desc, rev desc limit 1;
  if v_prop.base_target_profile_id is null
     or v_active.id is distinct from v_prop.base_target_profile_id then
    update target_proposals set status = 'rejected', decided_at = now()
      where id = p_proposal_id returning * into v_prop;
    return jsonb_build_object('status', 'stale', 'current', to_jsonb(v_prop));
  end if;
  -- The revision this approval writes must not reject its own proposal (trigger below).
  perform pg_catalog.set_config('hf.approving_proposal', p_proposal_id::text, true);$block$;
begin
  select pg_get_functiondef('public.approve_target_proposal(uuid,uuid)'::regprocedure)
    into definition;
  if position('20270110100000' in definition) = 0 then
    return;
  end if;
  if (length(definition) - length(replace(definition, backstop, ''))) / length(backstop) <> 1 then
    raise exception 'stale proposals down (approve_target_proposal): base check does not occur exactly once';
  end if;
  execute replace(definition, backstop, anchor);
end;
$migration$;
revoke execute on function public.approve_target_proposal(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.approve_target_proposal(uuid, uuid) to service_role;

drop function if exists public.write_target_proposal(uuid, date, uuid, jsonb, uuid);
create or replace function public.write_target_proposal(p_user_id uuid, p_week_start date,
    p_based_on_estimate_id uuid, p_proposed jsonb)
  returns uuid
  language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_activity_context jsonb;
begin
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;

  select activity_context into v_activity_context from expenditure_estimates
    where id = p_based_on_estimate_id and user_id = p_user_id;

  update target_proposals set status = 'rejected', decided_at = now()
    where user_id = p_user_id and status = 'pending' and week_start <> p_week_start;

  insert into target_proposals (
      user_id, week_start, status, based_on_estimate_id, proposed, activity_context)
  values (
      p_user_id, p_week_start, 'pending', p_based_on_estimate_id, p_proposed, v_activity_context)
  on conflict (user_id, week_start) do nothing
  returning id into v_id;

  return v_id;
end; $$;
revoke execute on function public.write_target_proposal(uuid, date, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.write_target_proposal(uuid, date, uuid, jsonb) to service_role;

alter table public.target_proposals drop column if exists base_target_profile_id;
