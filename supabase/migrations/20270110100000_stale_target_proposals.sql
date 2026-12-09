-- Audit 2026-12-08 L5-1 (BLOCK) and L5-2 (WARN): a pending target proposal outlived the revision it
-- was built on.
--
-- The weekly job builds a proposal from the revision in force when it runs. Since W006
-- (20261231130000) an approval is dated on the account's today, so approving a proposal after a
-- newer revision came into force replaced that revision's numbers with the old proposal's:
--   - a pace hold wrote a 0-pace maintenance revision, and approving a deficit proposal made before
--     it served the deficit again (L5-1; W007's "applying a hold rejects pending proposals" was
--     never built);
--   - a manual edit was undone by approving the older card, and its protein pin was cleared (L5-2);
--   - the same holds for a revision scheduled earlier that comes into force on a later date.
--
-- The rule: a proposal may be approved only while the revision it was built on is still the
-- revision in force on the account's day.
--
-- 1. target_proposals.base_target_profile_id: the id of the revision the job built the proposal
--    on (no FK: it is compared, never followed, and a revision is never deleted by the app).
-- 2. write_target_proposal takes it as p_base_target_profile_id. After its row writes it takes the
--    per-user target lock and rejects the new row at once when the base is missing or is no longer
--    the revision in force (a revision landed while the job was building it).
-- 3. approve_target_proposal: under the per-user target lock that every revision writer takes, it
--    re-reads the revision in force on the account's day and refuses ({status: 'stale'}, the
--    proposal rejected) unless that is the proposal's base. A pace hold, a manual edit, or a
--    scheduled revision that came into force all fail this check; there is no time comparison.
-- 4. A new revision rejects the account's pending proposal in the same transaction (trigger), so
--    Today stops showing a card that can no longer be approved. Only the approval's own revision is
--    exempt: approve_target_proposal names its proposal in a transaction-local setting.
-- 5. One-time: pending proposals written before this migration have no base. They cannot be shown
--    to match the revision in force, so they are rejected; the next weekly pass builds new ones.
--
-- Lock order: approval holds its proposal row, then takes the settings lock and the target lock.
-- write_target_proposal touches proposal rows before it takes the target lock, and the trigger
-- (which runs under the target lock) skips locked proposal rows, so no cycle forms.
--
-- Deploy order: apply right after the app build that passes p_base_target_profile_id is live, and
-- not across the weekly job's run (Monday 01:00 UTC). New build first: its 5-argument call fails
-- until this applies, and the job retries those accounts. This first: the old build's 4-argument
-- call resolves here with a null base, and that proposal is rejected at once (never approved
-- stale) but holds its week, so that account gets no proposal that week.
-- Live-safe: a nullable column with no default (no rewrite), function DDL, one trigger on
-- target_profiles, and one UPDATE of pending target_proposals rows (at most one per account);
-- lock_timeout bounds each lock.
-- Down: supabase/migrations/down/20270110100000_stale_target_proposals.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- 1. The revision a proposal was built on.
alter table public.target_proposals add column if not exists base_target_profile_id uuid;
comment on column public.target_proposals.base_target_profile_id is
  'The target_profiles revision in force when the weekly job built this proposal. Approval requires '
  'it to still be the revision in force on the account''s day (20270110100000).';

-- 2. The weekly job's writer records the base and refuses a base already replaced.
drop function if exists public.write_target_proposal(uuid, date, uuid, jsonb);
create or replace function public.write_target_proposal(p_user_id uuid, p_week_start date,
    p_based_on_estimate_id uuid, p_proposed jsonb, p_base_target_profile_id uuid default null)
  returns uuid
  language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_activity_context jsonb;
  v_in_force uuid;
begin
  if p_user_id is null then raise exception 'user_required' using errcode = '22023'; end if;

  select activity_context into v_activity_context from expenditure_estimates
    where id = p_based_on_estimate_id and user_id = p_user_id;

  update target_proposals set status = 'rejected', decided_at = now()
    where user_id = p_user_id and status = 'pending' and week_start <> p_week_start;

  insert into target_proposals (
      user_id, week_start, status, based_on_estimate_id, proposed, activity_context,
      base_target_profile_id)
  values (
      p_user_id, p_week_start, 'pending', p_based_on_estimate_id, p_proposed, v_activity_context,
      p_base_target_profile_id)
  on conflict (user_id, week_start) do nothing
  returning id into v_id;
  if v_id is null then return null; end if;

  -- 20270110100000: the base must still be in force. Taken after the row writes above, because an
  -- approval holds a proposal row while it waits on this lock.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select id into v_in_force from target_profiles
    where user_id = p_user_id and effective_from <= public._account_local_date(p_user_id)
    order by effective_from desc, rev desc limit 1;
  if p_base_target_profile_id is null or v_in_force is distinct from p_base_target_profile_id then
    update target_proposals set status = 'rejected', decided_at = now() where id = v_id;
    return null;
  end if;
  return v_id;
end; $$;
revoke execute on function public.write_target_proposal(uuid, date, uuid, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.write_target_proposal(uuid, date, uuid, jsonb, uuid) to service_role;

-- 3. The approval refuses a proposal whose base is no longer the revision in force.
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
  occurrences integer;
begin
  select pg_get_functiondef('public.approve_target_proposal(uuid,uuid)'::regprocedure)
    into definition;
  if position('20270110100000' in definition) > 0 then
    return;
  end if;
  occurrences := (length(definition) - length(replace(definition, anchor, ''))) / length(anchor);
  if occurrences <> 1 then
    raise exception 'stale proposals (approve_target_proposal): anchor occurs % times, expected once; refusing a partial function',
      occurrences;
  end if;
  execute replace(definition, anchor, backstop);
end;
$migration$;
revoke execute on function public.approve_target_proposal(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.approve_target_proposal(uuid, uuid) to service_role;

-- 4. A new revision rejects the pending proposal, except the one being approved.
create or replace function public._target_profiles_reject_pending_proposals()
returns trigger
language plpgsql security definer
set search_path = ''
as $fn$
begin
  -- Rows an approval holds are skipped (no deadlock); the approval's own base check refuses them.
  update public.target_proposals p set status = 'rejected', decided_at = pg_catalog.now()
    where p.id in (
      select q.id from public.target_proposals q
        where q.user_id = new.user_id and q.status = 'pending'
          and q.id::text is distinct from
            nullif(pg_catalog.current_setting('hf.approving_proposal', true), '')
        for update skip locked);
  return null;
end
$fn$;
revoke all on function public._target_profiles_reject_pending_proposals()
  from public, anon, authenticated;
comment on function public._target_profiles_reject_pending_proposals() is
  'Audit 2026-12-08 L5-1/L5-2: a new target revision rejects the account''s pending proposal, '
  'except the one approve_target_proposal is approving in this transaction.';

drop trigger if exists target_profiles_reject_pending_proposals on public.target_profiles;
create trigger target_profiles_reject_pending_proposals
  after insert on public.target_profiles
  for each row
  execute function public._target_profiles_reject_pending_proposals();

-- 5. Pending proposals from before this migration have no base: rejected.
update public.target_proposals set status = 'rejected', decided_at = now()
  where status = 'pending' and base_target_profile_id is null;
