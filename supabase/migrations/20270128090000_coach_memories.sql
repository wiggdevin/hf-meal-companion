-- The coach's memory of a person (docs/specs/coach-account-memory.md).
--
--   coach_memories          one row a fact, per account, used by every chat. A newer fact replaces an
--                           older one in place and keeps that older text in `previous`, for one Undo.
--                           A pattern from the logs is a row only once the person confirmed it, or
--                           turned it down (`dismissed`, which holds the key and no words).
--   coach_memory_settings   the off switch. No row means on.
--   coach_memory_write      every write, one account under one lock: add (idempotent by id, no
--                           duplicates, at most 60), replace, remove, dismiss, undo. A stale `rev`
--                           changes nothing. Answers one { id, op, status, rev, body } for each op.
--   coach_save_turn_memory  coach_save_turn plus the facts of that turn, in ONE transaction. The
--                           answer to each fact is written on the coach's message, so the chat shows
--                           "Remembered" only for what was stored. A failed fact never costs the turn.
--
-- Who may write: the server only (service_role, with the session's user id). The words are checked
-- there (lib/coach/account-memory.ts): no allergy or food rule, no target number, no instruction.
-- The owner may read. Nothing in lib/policy reads these tables: a memory never decides what is safe.
--
-- Live-safe: two new empty tables and two new functions; no existing table or function changes.
-- Idempotent. Must reach production before the code that reads or writes it merges.
-- Down: supabase/migrations/down/20270128090000_coach_memories.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.coach_memories (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  topic text not null check (topic in
    ('food', 'schedule', 'training', 'goal', 'budget', 'style', 'life', 'health', 'people')),
  body text not null check (char_length(body) <= 140 and body = btrim(body) and body !~ '[[:cntrl:]]'),
  -- said: the person said it in a chat. typed: they wrote it in Settings. pattern: seen in their logs.
  basis text not null check (basis in ('said', 'typed', 'pattern')),
  pattern_key text check (char_length(pattern_key) between 1 and 80),
  dismissed boolean not null default false,
  previous jsonb check (jsonb_typeof(previous) = 'object'),
  learned_at timestamptz not null default now(),
  rev integer not null default 1 check (rev >= 1),
  primary key (user_id, id),
  constraint coach_memories_pattern check (basis <> 'pattern' or pattern_key is not null),
  constraint coach_memories_dismissed check (
    case when dismissed then pattern_key is not null and body = '' and previous is null else body <> '' end)
);
comment on table public.coach_memories is
  'What the coach remembers about a person, one fact a row. Owner select; written only by the server.';
create unique index if not exists coach_memories_user_pattern
  on public.coach_memories (user_id, pattern_key) where pattern_key is not null;

create table if not exists public.coach_memory_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  learning boolean not null default true,
  updated_at timestamptz not null default now()
);
comment on table public.coach_memory_settings is
  'Off switch of the coach''s memory: false means it neither reads nor writes facts. No row means on.';

alter table public.coach_memories enable row level security;
alter table public.coach_memory_settings enable row level security;
drop policy if exists coach_memories_owner_read on public.coach_memories;
create policy coach_memories_owner_read on public.coach_memories
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists coach_memory_settings_owner_read on public.coach_memory_settings;
create policy coach_memory_settings_owner_read on public.coach_memory_settings
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on table public.coach_memories, public.coach_memory_settings from public, anon, authenticated;
grant select on table public.coach_memories, public.coach_memory_settings to authenticated;
grant select, insert, update, delete on table public.coach_memories, public.coach_memory_settings to service_role;

-- Ops: { op: 'add', id, topic, body, basis, pattern_key? } · { op: 'replace', id, rev, topic, body, basis }
--      { op: 'remove', id, rev? } · { op: 'dismiss', id, pattern_key } · { op: 'undo', id, rev }
-- Status: kept (done) · known (the same words, or this pattern, are there already) · full · changed
--         (another write came first, or nothing is left to undo) · gone (no such fact now) · undone.
-- `body` in the answer is the words the op was about. To undo a removal, add the fact again.
create or replace function public.coach_memory_write(p_user_id uuid, p_ops jsonb) returns jsonb
  language plpgsql security definer set search_path = '' set lock_timeout = '500ms' as $$
declare
  v_op jsonb;
  v_id uuid;
  v_key text;
  v_body text;
  v_row public.coach_memories%rowtype;
  v_found boolean;
  v_twin uuid;
  v_full boolean;
  v_status text;
  v_rev int;
  v_out jsonb := '[]'::jsonb;
begin
  if p_user_id is null or p_ops is null or jsonb_typeof(p_ops) <> 'array'
     or jsonb_array_length(p_ops) > 8 then
    raise exception 'coach_memory_invalid' using errcode = 'P0001';
  end if;
  -- A wait here ends as lock_not_available, which the saved turn survives; a statement timeout it would not.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coach_memories:' || p_user_id::text, 0));
  for v_op in select value from jsonb_array_elements(p_ops) loop
    v_id := (v_op->>'id')::uuid;
    v_key := v_op->>'pattern_key';
    v_body := v_op->>'body';
    v_rev := null;
    if v_id is null then raise exception 'coach_memory_invalid' using errcode = 'P0001'; end if;
    select * into v_row from public.coach_memories m where m.user_id = p_user_id and m.id = v_id;
    v_found := found;
    select m.id into v_twin from public.coach_memories m
     where m.user_id = p_user_id and m.id <> v_id and not m.dismissed and lower(m.body) = lower(v_body) limit 1;

    if v_op->>'op' = 'add' then
      v_full := (select count(*) from public.coach_memories m where m.user_id = p_user_id and not m.dismissed) >= 60;
      if v_found and v_row.dismissed and v_row.pattern_key = v_key and v_twin is null and not v_full then
        -- The undo of a removed pattern.
        update public.coach_memories m set topic = v_op->>'topic', body = v_body, basis = v_op->>'basis',
               dismissed = false, learned_at = pg_catalog.now(), rev = v_row.rev + 1
         where m.user_id = p_user_id and m.id = v_id returning m.rev into v_rev;
        v_status := 'kept';
      elsif v_found and not v_row.dismissed then
        v_status := case when v_row.body = v_body then 'kept' else 'changed' end;
        v_rev := v_row.rev;
      elsif v_twin is not null then
        -- The pattern says what is known: keep its key, so it is not offered again.
        update public.coach_memories m set pattern_key = v_key
         where m.user_id = p_user_id and m.id = v_twin and m.pattern_key is null and v_key is not null
           and not exists (select 1 from public.coach_memories k where k.user_id = p_user_id and k.pattern_key = v_key);
        v_status := 'known';
      elsif exists (select 1 from public.coach_memories m where m.user_id = p_user_id and m.id <> v_id and m.pattern_key = v_key) then
        v_status := 'known';
      elsif v_found and not v_full then v_status := 'changed'; v_rev := v_row.rev; -- a removed pattern, under another key
      elsif v_full then
        v_status := 'full';
      else
        insert into public.coach_memories (user_id, id, topic, body, basis, pattern_key)
        values (p_user_id, v_id, v_op->>'topic', v_body, v_op->>'basis', v_key);
        v_status := 'kept'; v_rev := 1;
      end if;

    elsif v_op->>'op' = 'replace' then
      if not v_found or v_row.dismissed then v_status := 'gone';
      elsif v_row.rev is distinct from (v_op->>'rev')::int then
        v_status := case when v_row.body = v_body then 'kept' else 'changed' end;
        v_rev := v_row.rev;
      elsif v_twin is not null then
        -- Another fact holds the new words, so the older one, no longer true, only goes.
        delete from public.coach_memories m where m.user_id = p_user_id and m.id = v_id;
        v_status := 'known';
      else
        update public.coach_memories m set topic = v_op->>'topic', body = v_body, basis = v_op->>'basis',
               previous = jsonb_build_object('topic', v_row.topic, 'body', v_row.body, 'basis', v_row.basis,
                 'learned_at', v_row.learned_at),
               learned_at = pg_catalog.now(), rev = v_row.rev + 1
         where m.user_id = p_user_id and m.id = v_id returning m.rev into v_rev;
        v_status := 'kept';
      end if;

    elsif v_op->>'op' = 'remove' then
      v_body := v_row.body;
      if not v_found or v_row.dismissed then v_status := 'gone'; v_body := null;
      elsif v_op ? 'rev' and v_row.rev is distinct from (v_op->>'rev')::int then v_status := 'changed'; v_rev := v_row.rev;
      elsif v_row.pattern_key is not null then
        -- A removed pattern keeps its key without words, so it is not offered again.
        update public.coach_memories m set body = '', previous = null, dismissed = true, rev = v_row.rev + 1
         where m.user_id = p_user_id and m.id = v_id returning m.rev into v_rev;
        v_status := 'kept';
      else
        delete from public.coach_memories m where m.user_id = p_user_id and m.id = v_id;
        v_status := 'kept';
      end if;

    elsif v_op->>'op' = 'dismiss' then
      if exists (select 1 from public.coach_memories m where m.user_id = p_user_id
          and (m.id = v_id or m.pattern_key = v_key)) then
        v_status := 'known';
      else
        insert into public.coach_memories (user_id, id, topic, body, basis, pattern_key, dismissed)
        values (p_user_id, v_id, 'life', '', 'pattern', v_key, true);
        v_status := 'kept'; v_rev := 1;
      end if;

    elsif v_op->>'op' = 'undo' then
      v_body := v_row.body;
      if not v_found or v_row.dismissed then v_status := 'gone'; v_body := null;
      elsif v_row.rev is distinct from (v_op->>'rev')::int or (v_row.previous is null and v_row.rev > 1) then
        v_status := 'changed'; v_rev := v_row.rev;
      elsif v_row.previous is null or exists (select 1 from public.coach_memories m where m.user_id = p_user_id
          and m.id <> v_id and lower(m.body) = lower(v_row.previous->>'body')) then
        delete from public.coach_memories m where m.user_id = p_user_id and m.id = v_id;
        v_status := 'undone';
      else
        update public.coach_memories m set topic = v_row.previous->>'topic', body = v_row.previous->>'body',
               basis = v_row.previous->>'basis', learned_at = (v_row.previous->>'learned_at')::timestamptz,
               previous = null, rev = v_row.rev + 1
         where m.user_id = p_user_id and m.id = v_id returning m.rev, m.body into v_rev, v_body;
        v_status := 'undone';
      end if;

    else
      raise exception 'coach_memory_invalid' using errcode = 'P0001';
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', v_id, 'op', v_op->>'op', 'status', v_status, 'rev', v_rev, 'body', v_body));
  end loop;
  return v_out;
end $$;

-- The last row of p_rows is the coach's message. Its tool_calls gets `memory`: what became of each
-- fact. Only this function writes that key: one that came with the row is dropped.
create or replace function public.coach_save_turn_memory(
  p_user_id uuid, p_thread_id uuid, p_kind text, p_new_title text, p_rows jsonb, p_summary text, p_ops jsonb
) returns jsonb
  language plpgsql security definer set search_path = '' as $$
declare
  v_memory jsonb := null;
  v_last int := case when jsonb_typeof(p_rows) = 'array' then jsonb_array_length(p_rows) - 1 end;
  v_at text[] := array[v_last::text, 'tool_calls', 'memory'];
begin
  if jsonb_typeof(p_rows->v_last->'tool_calls') = 'object' and p_rows->v_last->>'role' = 'assistant' then
    p_rows := p_rows #- v_at;
    if not exists (select 1 from public.coach_memory_settings s where s.user_id = p_user_id and not s.learning) then
      begin
        v_memory := public.coach_memory_write(p_user_id, p_ops);
        p_rows := jsonb_set(p_rows, v_at, v_memory);
      exception when others then
        raise warning 'coach_memory_write failed: %', sqlstate;
        v_memory := null;
      end;
    end if;
  end if;
  return jsonb_build_object('memory', v_memory,
    'rows', public.coach_save_turn(p_user_id, p_thread_id, p_kind, p_new_title, p_rows, p_summary));
end $$;

revoke all on function public.coach_memory_write(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.coach_save_turn_memory(uuid, uuid, text, text, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.coach_memory_write(uuid, jsonb) to service_role;
grant execute on function public.coach_save_turn_memory(uuid, uuid, text, text, jsonb, text, jsonb) to service_role;
