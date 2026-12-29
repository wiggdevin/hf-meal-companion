-- Reverse of 20270203090000_sync_activity_prompt_dismissal.sql: takes the three parts back out of
-- _sync_upsert. The column and every stored dismissal stay (20261024093300 owns them).
set local lock_timeout = '3s';
set local statement_timeout = '30s';

do $migration$
declare
  definition text;
  froms text[] := array[
    $a$diet_prefs, onboarded_at, activity_prompt_dismissed_until,$a$,
    $a$(p_payload->>'onboarded_at')::timestamptz,
            (p_payload->>'activity_prompt_dismissed_until')::timestamptz,$a$,
    $a$else user_settings.onboarded_at end,
      activity_prompt_dismissed_until = case when p_payload ? 'activity_prompt_dismissed_until'
        then (p_payload->>'activity_prompt_dismissed_until')::timestamptz
        else user_settings.activity_prompt_dismissed_until end,$a$];
  tos text[] := array[
    $a$diet_prefs, onboarded_at,$a$,
    $a$(p_payload->>'onboarded_at')::timestamptz,$a$,
    $a$else user_settings.onboarded_at end,$a$];
  i integer;
  occurrences integer;
  found_count integer := 0;
begin
  select pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure)
    into definition;
  if position('activity_prompt_dismissed_until' in definition) = 0 then return; end if;
  -- Every patched part must be there exactly once, or the function is left as it is and this raises.
  for i in 1 .. array_length(froms, 1) loop
    occurrences := (length(definition) - length(replace(definition, froms[i], ''))) / length(froms[i]);
    if occurrences = 1 then found_count := found_count + 1; end if;
  end loop;
  if found_count <> array_length(froms, 1) then
    raise exception 'sync_activity_prompt_dismissal down (_sync_upsert): % of % parts found; refusing a partial function',
      found_count, array_length(froms, 1);
  end if;
  for i in 1 .. array_length(froms, 1) loop
    definition := replace(definition, froms[i], tos[i]);
  end loop;
  execute definition;
end;
$migration$;
revoke execute on function public._sync_upsert(uuid, text, text, jsonb, integer)
  from public, anon, authenticated;
grant execute on function public._sync_upsert(uuid, text, text, jsonb, integer) to service_role;
