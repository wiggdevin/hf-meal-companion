-- Audit 2026-12-08 L5-1 (BLOCK) and L5-2 (WARN): a pending target proposal outlived the revision it
-- was built on.
--
-- The weekly job builds a proposal from the revision in force when it runs. Since W006
-- (20261231130000) an approval is dated on the account's today, so approving a proposal after a
-- newer revision replaced that revision's numbers with the old proposal's:
--   - a pace hold (for example a pregnancy) wrote a 0-pace maintenance revision, and approving a
--     deficit proposal made before it served the deficit again (L5-1; W007's "applying a hold
--     rejects pending proposals" was never built);
--   - a manual edit (more protein, fewer kcal) was undone by approving the older card, and the
--     protein pin was cleared (L5-2).
--
-- 1. A new revision that is not itself an approval rejects the account's pending proposal, in the
--    same transaction (trigger target_profiles_reject_pending_proposals). This covers every writer:
--    the hold recompute, a manual edit, onboarding, the W060 checked writers and any later one.
--    A proposal row an approval holds locked is skipped (no deadlock: the approval holds the row
--    and waits on the per-user target lock this writer holds); check 2 refuses that approval.
-- 2. Backstop in approve_target_proposal: under the per-user target lock, a proposal created before
--    the account's newest revision (change_log 'create' rows of target_profiles) is stale. It is
--    rejected and the call returns {status: 'stale'}; the app answers 409 stale_proposal and the
--    card goes away. This also covers rows that were pending before this migration.
-- 3. One-time: pending proposals that are already stale this way are rejected now, so Today stops
--    showing them before anyone taps.
--
-- Patches approve_target_proposal(uuid, uuid) by anchor (the W006 / W060 pattern), refusing a
-- partial patch; the anchor is in the function both before and after W060. Signature and grants
-- are unchanged (create or replace keeps them). Live-safe: function DDL, one trigger on
-- target_profiles (a small table; CREATE TRIGGER takes a SHARE ROW EXCLUSIVE lock, bounded by
-- lock_timeout), and one UPDATE of pending target_proposals rows (at most one per account).
-- Down: supabase/migrations/down/20270110100000_stale_target_proposals.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- 1. A new revision supersedes the pending proposal.
create or replace function public._target_profiles_reject_pending_proposals()
returns trigger
language plpgsql security definer
set search_path = ''
as $fn$
begin
  -- An approval's own revision is not a supersede. Tested here, not in a WHEN clause, so the
  -- trigger does not pin the column (the 20261023090000 down migration drops it).
  if new.target_source is not distinct from 'proposal' then
    return null;
  end if;
  update public.target_proposals p set status = 'rejected', decided_at = pg_catalog.now()
    where p.id in (
      select q.id from public.target_proposals q
        where q.user_id = new.user_id and q.status = 'pending'
        for update skip locked);
  return null;
end
$fn$;
revoke all on function public._target_profiles_reject_pending_proposals()
  from public, anon, authenticated;
comment on function public._target_profiles_reject_pending_proposals() is
  'Audit 2026-12-08 L5-1/L5-2: a new target revision (not an approval) rejects the account''s '
  'pending proposal, which was built on the revision it replaces.';

drop trigger if exists target_profiles_reject_pending_proposals on public.target_profiles;
create trigger target_profiles_reject_pending_proposals
  after insert on public.target_profiles
  for each row
  execute function public._target_profiles_reject_pending_proposals();

-- 2. The approval refuses a proposal older than the newest revision.
do $migration$
declare
  definition text;
  anchor constant text := 'perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));';
  backstop constant text := anchor || $block$
  -- 20270110100000 (audit 2026-12-08 L5-1, L5-2): a revision written after this proposal was
  -- built (a pace hold, a manual edit) replaced its base. Approving it would undo that revision.
  if exists (select 1 from change_log c
      where c.user_id = p_user_id and c.entity = 'target_profiles' and c.op = 'create'
        and c.at > v_prop.created_at) then
    update target_proposals set status = 'rejected', decided_at = now()
      where id = p_proposal_id returning * into v_prop;
    return jsonb_build_object('status', 'stale', 'current', to_jsonb(v_prop));
  end if;$block$;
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

-- 3. Pending proposals a revision has already replaced.
update public.target_proposals p set status = 'rejected', decided_at = now()
  where p.status = 'pending'
    and exists (select 1 from public.change_log c
      where c.user_id = p.user_id and c.entity = 'target_profiles' and c.op = 'create'
        and c.at > p.created_at);
