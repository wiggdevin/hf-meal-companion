-- ACC-15: one conditional target write for a weigh-in, single or pair.
--
-- lib/server/targets.ts writeTargetRevisionOver checked the revision in force and then wrote in a
-- second step for a first target, a revision with its Undo predecessor (two rows), and
-- when a later-dated or unreadable target existed. Another phone could write between the two.
--
-- WHAT IT ADDS (nothing existing is changed)
--   write_target_revision_over_checked(p_user_id, p_row, p_expected_id, p_predecessor)
-- Under the checked writer's two locks (settings, then target) it reads the revision in force on
-- p_row's effective date and writes through write_target_revision_checked, with every check that
-- function makes, only when
--   - that revision's id is p_expected_id (null = none is in force on that date yet), and
--   - it is not the person's own: target_source manual or proposal, or authored_by engine_proposal
--     (an approval from before rows carried target_source).
-- Otherwise it writes nothing and returns {"conflict": true, "active_id": ...}. A later-dated
-- revision is not a conflict: the app writes its own day under one.
-- The app also holds a revision made by another formula (lib/profile/derive.ts isOwnTarget). It
-- judges that on the row whose id it sends here, and no app path updates a stored revision.
-- A replay of a committed op meets the same check; with the id it was written over it is a
-- conflict, never a second row.
--
-- PRIVILEGES. service_role only, like its siblings (20261228090000).
--
-- ORDER OF APPLY: apply this file BEFORE merging the app build that calls the function (without it
-- that build's weigh-in target write fails). The previous build keeps working after it.
-- Down: supabase/migrations/down/20270203090100_target_write_over.down.sql.
set local lock_timeout = '3s';

create or replace function public.write_target_revision_over_checked(
  p_user_id uuid, p_row jsonb, p_expected_id uuid, p_predecessor jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_active uuid;
  v_source text;
  v_author text;
begin
  perform _sync_assert_caller(p_user_id);
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':user_settings:settings', 0));
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));
  select id, target_source, authored_by into v_active, v_source, v_author from target_profiles
    where user_id = p_user_id and effective_from <= (p_row->>'effective_from')::date
    order by effective_from desc, rev desc
    limit 1;
  if v_active is distinct from p_expected_id or coalesce(v_source in ('manual', 'proposal'), false)
     or v_author is not distinct from 'engine_proposal' then
    return jsonb_build_object('conflict', true, 'active_id', v_active);
  end if;
  return write_target_revision_checked(p_user_id, p_row, p_predecessor);
end;
$$;

revoke execute on function public.write_target_revision_over_checked(uuid, jsonb, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.write_target_revision_over_checked(uuid, jsonb, uuid, jsonb) to service_role;
