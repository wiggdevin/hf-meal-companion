-- `_sync_upsert` never wrote `user_settings.activity_prompt_dismissed_until` (column: 20261024093300),
-- so a phone's dismissal of the activity-level prompt was lost on the server and the next pull
-- brought the prompt back.
--
-- Patches the user_settings branch by anchor (the pattern of 20270107090000) rather than redefining
-- the whole function; nothing else in it changes. Semantics are those of `onboarded_at`: an omitted
-- key keeps the stored value (a phone that does not send it cannot clear it), a JSON null clears it,
-- and a value that is not a timestamp fails the op.
--
-- Safe to apply before or after any code: phones already send the key. Function replace only, no
-- table lock, no data change.
-- Down: supabase/migrations/down/20270203090000_sync_activity_prompt_dismissal.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- plpgsql does not check column names when a function is created, so check before patching.
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public'
                  and table_name = 'user_settings' and column_name = 'activity_prompt_dismissed_until') then
    raise exception 'sync_activity_prompt_dismissal: apply 20261024093300_activity_prompt_dismissal first';
  end if;
end $$;

do $migration$
declare
  definition text;
  -- `froms[i]` is replaced by `tos[i]`; every `froms[i]` must occur exactly once before anything
  -- is replaced.
  froms text[] := array[
    $a$diet_prefs, onboarded_at,$a$,
    $a$(p_payload->>'onboarded_at')::timestamptz,$a$,
    $a$else user_settings.onboarded_at end,$a$];
  tos text[] := array[
    $a$diet_prefs, onboarded_at, activity_prompt_dismissed_until,$a$,
    $a$(p_payload->>'onboarded_at')::timestamptz,
            (p_payload->>'activity_prompt_dismissed_until')::timestamptz,$a$,
    $a$else user_settings.onboarded_at end,
      activity_prompt_dismissed_until = case when p_payload ? 'activity_prompt_dismissed_until'
        then (p_payload->>'activity_prompt_dismissed_until')::timestamptz
        else user_settings.activity_prompt_dismissed_until end,$a$];
  done_count integer := 0;
  i integer;
  occurrences integer;
begin
  select pg_get_functiondef('public._sync_upsert(uuid,text,text,jsonb,integer)'::regprocedure)
    into definition;
  -- All patched texts present exactly once: already applied, a no-op. Some: refuse.
  for i in 1 .. array_length(tos, 1) loop
    if (length(definition) - length(replace(definition, tos[i], ''))) / length(tos[i]) = 1 then
      done_count := done_count + 1;
    end if;
  end loop;
  if done_count = array_length(tos, 1) then return; end if;
  if done_count > 0 then
    raise exception 'sync_activity_prompt_dismissal (_sync_upsert): % of % parts already patched; refusing a partial function',
      done_count, array_length(tos, 1);
  end if;
  for i in 1 .. array_length(froms, 1) loop
    occurrences := (length(definition) - length(replace(definition, froms[i], ''))) / length(froms[i]);
    if occurrences <> 1 then
      raise exception 'sync_activity_prompt_dismissal (_sync_upsert): anchor % occurs % times, expected once', i, occurrences;
    end if;
  end loop;
  for i in 1 .. array_length(froms, 1) loop
    definition := replace(definition, froms[i], tos[i]);
  end loop;
  execute definition;
end;
$migration$;
revoke execute on function public._sync_upsert(uuid, text, text, jsonb, integer)
  from public, anon, authenticated;
grant execute on function public._sync_upsert(uuid, text, text, jsonb, integer) to service_role;
