-- Down for 20270110100000_stale_target_proposals. Removes the trigger and the approval backstop.
-- Proposals it rejected stay rejected: nothing records which ones they were, and a stale proposal
-- must not become approvable again.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

drop trigger if exists target_profiles_reject_pending_proposals on public.target_profiles;
drop function if exists public._target_profiles_reject_pending_proposals();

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
begin
  select pg_get_functiondef('public.approve_target_proposal(uuid,uuid)'::regprocedure)
    into definition;
  if position('20270110100000' in definition) = 0 then
    return;
  end if;
  if (length(definition) - length(replace(definition, backstop, ''))) / length(backstop) <> 1 then
    raise exception 'stale proposals down (approve_target_proposal): backstop block does not occur exactly once';
  end if;
  execute replace(definition, backstop, anchor);
end;
$migration$;
revoke execute on function public.approve_target_proposal(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.approve_target_proposal(uuid, uuid) to service_role;
