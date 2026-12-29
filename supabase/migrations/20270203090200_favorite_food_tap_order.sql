-- LOG-15: a food star or unstar tapped offline could undo a later tap made on another phone.
-- `favorites_foods.tapped_at` keeps when the last star or unstar was tapped (`updated_at` and
-- `deleted_at` are when the server processed it). A phone sends its tap time as `payload.tap_at`.
--
-- The rule lives in apply_sync_op because an unstar or re-star never reaches _sync_upsert (it goes
-- through _sync_tombstone, which gets no payload). Patched by anchor, the pattern of 20270203090000;
-- nothing else in it changes, and _sync_upsert is not touched.
-- * Ignored: a favorites_foods op whose tap time is older than the stored one, whatever its
--   base_rev. The answer is a 'conflict' with `stale_tap`, which writes nothing; only a phone that
--   sends `tap_at` can receive it.
-- * A tap time ahead of the server's clock is taken as now.
-- * A phone that sends no `tap_at` behaves as before. A write of its own clears the stored time,
--   which no longer describes the row.
-- Avoid marks and every other food-safety record are in other tables and paths.
--
-- Safe to apply before the code: nothing sends `tap_at` yet. A nullable column with no default and
-- a function replace; no data change.
-- Run the down migration before any client rollback: an older client does not know `stale_tap`.
-- Down: supabase/migrations/down/20270203090200_favorite_food_tap_order.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.favorites_foods add column if not exists tapped_at timestamptz;

do $migration$
declare
  definition text;
  -- `froms[i]` is replaced by `tos[i]`; every `froms[i]` must occur exactly once before anything
  -- is replaced.
  froms text[] := array[
    $a$  v_twin    jsonb;
$a$,
    $a$  v_current := _sync_current(p_user_id, v_entity, v_key);
$a$,
    $a$  v_seq := next_change_seq(p_user_id);
$a$];
  tos text[] := array[
    $a$  v_twin    jsonb;
  v_tap     timestamptz;
$a$,
    $a$  v_current := _sync_current(p_user_id, v_entity, v_key);

  if v_entity = 'favorites_foods' and p_op->'payload'->>'tap_at' is not null then
    v_tap := least((p_op->'payload'->>'tap_at')::timestamptz, now());
    if v_tap < (v_current->>'tapped_at')::timestamptz then
      return jsonb_build_object('op_id', v_op_id, 'status', 'conflict', 'entity', v_entity,
                                'current_rev', (v_current->>'rev')::integer, 'current', v_current,
                                'stale_tap', true);
    end if;
    -- A tap that agrees with the row writes nothing below, but it is still the latest one.
    if v_current is not null and (v_kind = 'delete') = (v_current->>'deleted_at' is not null) then
      update public.favorites_foods set tapped_at = greatest(v_tap, tapped_at)
        where user_id = p_user_id and food_ref_id = v_key::uuid
          and tapped_at is distinct from greatest(v_tap, tapped_at);
    end if;
  end if;
$a$,
    $a$  if v_entity = 'favorites_foods' then
    update public.favorites_foods
       set tapped_at = case when v_tap is not null then greatest(v_tap, tapped_at) end
     where user_id = p_user_id and food_ref_id = v_key::uuid
       and tapped_at is distinct from case when v_tap is not null then greatest(v_tap, tapped_at) end;
    if v_kind <> 'delete' then v_after := _sync_current(p_user_id, v_entity, v_key); end if;
  end if;

  v_seq := next_change_seq(p_user_id);
$a$];
  done_count integer := 0;
  i integer;
  occurrences integer;
begin
  select pg_get_functiondef('public.apply_sync_op(uuid,jsonb)'::regprocedure) into definition;
  -- All patched texts present exactly once: already applied, a no-op. Some: refuse.
  for i in 1 .. array_length(tos, 1) loop
    if (length(definition) - length(replace(definition, tos[i], ''))) / length(tos[i]) = 1 then
      done_count := done_count + 1;
    end if;
  end loop;
  if done_count = array_length(tos, 1) then return; end if;
  if done_count > 0 then
    raise exception 'favorite_food_tap_order (apply_sync_op): % of % parts already patched; refusing a partial function',
      done_count, array_length(tos, 1);
  end if;
  for i in 1 .. array_length(froms, 1) loop
    occurrences := (length(definition) - length(replace(definition, froms[i], ''))) / length(froms[i]);
    if occurrences <> 1 then
      raise exception 'favorite_food_tap_order (apply_sync_op): anchor % occurs % times, expected once', i, occurrences;
    end if;
  end loop;
  for i in 1 .. array_length(froms, 1) loop
    definition := replace(definition, froms[i], tos[i]);
  end loop;
  execute definition;
end;
$migration$;
revoke execute on function public.apply_sync_op(uuid, jsonb) from public, anon;
grant execute on function public.apply_sync_op(uuid, jsonb) to authenticated, service_role;
