-- Reverse of 20270203090200_favorite_food_tap_order: takes the three parts back out of
-- apply_sync_op, then drops favorites_foods.tapped_at (the stored tap times go with it; every
-- star stays as it is).
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $migration$
declare
  definition text;
  froms text[] := array[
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
  tos text[] := array[
    $a$  v_twin    jsonb;
$a$,
    $a$  v_current := _sync_current(p_user_id, v_entity, v_key);
$a$,
    $a$  v_seq := next_change_seq(p_user_id);
$a$];
  i integer;
  occurrences integer;
  found_count integer := 0;
begin
  select pg_get_functiondef('public.apply_sync_op(uuid,jsonb)'::regprocedure) into definition;
  if position('v_tap' in definition) > 0 then
    -- Every patched part must be there exactly once, or the function is left as it is and this raises.
    for i in 1 .. array_length(froms, 1) loop
      occurrences := (length(definition) - length(replace(definition, froms[i], ''))) / length(froms[i]);
      if occurrences = 1 then found_count := found_count + 1; end if;
    end loop;
    if found_count <> array_length(froms, 1) then
      raise exception 'favorite_food_tap_order down (apply_sync_op): % of % parts found; refusing a partial function',
        found_count, array_length(froms, 1);
    end if;
    for i in 1 .. array_length(froms, 1) loop
      definition := replace(definition, froms[i], tos[i]);
    end loop;
    execute definition;
  end if;
end;
$migration$;
revoke execute on function public.apply_sync_op(uuid, jsonb) from public, anon;
grant execute on function public.apply_sync_op(uuid, jsonb) to authenticated, service_role;

alter table public.favorites_foods drop column if exists tapped_at;
