-- JADOS 05a: the shared training session record (GAP-01, GAP-02).
--
--   * training_sessions: one row per lift or run, live or finished. Phone and web read and write the
--     same row. `pauses`, `sets`, `rest` and `history` are JSON documents the app validates
--     on every read and write (lib/training/schema.ts). They sit in the row on purpose:
--     one conditional update on `rev` then stores a change, its edit history and its operation
--     receipt together, so a lost answer can be retried without a second effect.
--   * One live session per account: the partial unique index refuses a second active or paused row,
--     so two devices that start at the same moment cannot both win.
--   * The key is (user_id, id). The client makes the id, so another account's id is neither
--     readable nor a conflict that would reveal it exists.
--   * A finished session also owns one row in health_workouts (request_id 'training:<id>').
--     store_training_session writes the session and that row in one transaction, so neither is ever
--     stored without the other. No foreign key: the health_workouts table is not changed here.
--   * RLS: the owner may select, insert and update their own rows. No delete grant.
--
-- Live-safe: one new empty table and one new function; no existing table or function changes. The
-- file can run again over an earlier copy of itself.
-- Must reach production before the code that reads it merges; until then /api/training/* answers 503.
-- Down: supabase/migrations/down/20270116090000_jados_training_sessions.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.training_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('lift', 'run')),
  origin text not null check (origin in ('web', 'ios')),
  tz text not null check (char_length(tz) between 1 and 100),
  status text not null check (status in ('active', 'paused', 'finished', 'discarded')),
  started_at timestamptz not null,
  ended_at timestamptz,
  title text check (title is null or char_length(title) <= 120),
  notes text check (notes is null or char_length(notes) <= 500),
  rpe integer check (rpe is null or (rpe between 1 and 10)),
  active_kcal numeric check (active_kcal is null or (active_kcal >= 0 and active_kcal <= 10000)),
  distance_m numeric check (distance_m is null or distance_m >= 0),
  details_rev integer not null default 1 check (details_rev >= 1),
  pauses jsonb not null default '[]'::jsonb check (jsonb_typeof(pauses) = 'array'),
  sets jsonb not null default '[]'::jsonb check (jsonb_typeof(sets) = 'array'),
  rest jsonb check (rest is null or jsonb_typeof(rest) = 'object'),
  history jsonb not null default '[]'::jsonb check (jsonb_typeof(history) = 'array'),
  exercise_keys text[] not null default '{}',
  rev integer not null default 1 check (rev >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint training_sessions_ended check ((status = 'finished') = (ended_at is not null)),
  constraint training_sessions_window check (ended_at is null or ended_at > started_at),
  constraint training_sessions_lift_distance check (kind = 'run' or distance_m is null)
);
comment on table public.training_sessions is
  'JADOS 05a: one training session per row, live or finished, with pauses, sets and edit history. Owner select/insert/update.';

-- An earlier copy of this file, never applied outside a local database, had this column.
alter table public.training_sessions drop column if exists imports;

-- 'infinity' is a valid timestamptz that no client can convert to a date.
alter table public.training_sessions drop constraint if exists training_sessions_finite;
alter table public.training_sessions add constraint training_sessions_finite
  check (isfinite(started_at) and (ended_at is null or isfinite(ended_at)));

create unique index if not exists training_sessions_one_live on public.training_sessions (user_id)
  where status in ('active', 'paused');
create index if not exists training_sessions_user_started on public.training_sessions
  (user_id, started_at desc) where status = 'finished';

alter table public.training_sessions enable row level security;
drop policy if exists training_sessions_owner_read on public.training_sessions;
create policy training_sessions_owner_read on public.training_sessions for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists training_sessions_owner_insert on public.training_sessions;
create policy training_sessions_owner_insert on public.training_sessions for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists training_sessions_owner_update on public.training_sessions;
create policy training_sessions_owner_update on public.training_sessions for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
revoke all on table public.training_sessions from public, anon, authenticated;
grant select, insert, update on table public.training_sessions to authenticated;

-- Stores one session and what it changes in its workout: both, or neither.
--   p_session     the whole new row, with user_id. RLS decides whose it may be (security invoker).
--   p_base_rev    the rev the change was made on; null adds the session.
--   p_workout     the whole workout of a session that finishes with this write, or is added finished.
--   p_correction  of a session that had already finished: only the workout columns this write changes.
-- False when the session is no longer at p_base_rev, or is not the caller's: nothing was written.
-- A workout the person removed stays removed. Raises, and writes nothing:
--   workout_window  a corrected time leaves the workout as it is now (that row can be edited on its
--                   own) with no length, or one over 1,440 minutes (MAX_WORKOUT_MINUTES).
--   workout_taken   the account already has a workout under this session's request_id. This write is
--                   the first that may make one, so that row is not the session's.
--   22023           a finished session added without its workout, or a rev that does not move on.
create or replace function public.store_training_session(
  p_session jsonb, p_base_rev integer default null, p_workout jsonb default null, p_correction jsonb default null
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  s public.training_sessions := jsonb_populate_record(null::public.training_sessions, p_session);
  w public.health_workouts;
begin
  if s.rev is null or s.rev <= coalesce(p_base_rev, 0) then
    raise exception 'the new rev must come after the base rev' using errcode = '22023';
  end if;
  if p_base_rev is null and s.status = 'finished' and p_workout is null then
    raise exception 'a finished session needs its workout' using errcode = '22023';
  end if;

  if p_base_rev is null then
    insert into public.training_sessions (user_id, id, kind, origin, tz, status, started_at, ended_at, title,
      notes, rpe, active_kcal, distance_m, details_rev, pauses, sets, rest, history, exercise_keys,
      rev, updated_at)
    values (s.user_id, s.id, s.kind, s.origin, s.tz, s.status, s.started_at, s.ended_at, s.title,
      s.notes, s.rpe, s.active_kcal, s.distance_m, s.details_rev, s.pauses, s.sets, s.rest, s.history,
      s.exercise_keys, s.rev, s.updated_at);
  else
    update public.training_sessions t set status = s.status, started_at = s.started_at, ended_at = s.ended_at,
      title = s.title, notes = s.notes, rpe = s.rpe, active_kcal = s.active_kcal, distance_m = s.distance_m,
      details_rev = s.details_rev, pauses = s.pauses, sets = s.sets, rest = s.rest,
      history = s.history, exercise_keys = s.exercise_keys, rev = s.rev, updated_at = s.updated_at
    where t.user_id = s.user_id and t.id = s.id and t.rev = p_base_rev;
    if not found then return false; end if;
  end if;

  if p_workout is not null then
    w := jsonb_populate_record(null::public.health_workouts, p_workout);
    insert into public.health_workouts (user_id, request_id, modality, title, start_time, end_time, tz,
      active_kcal, distance_m, rpe, notes)
    values (s.user_id, 'training:' || s.id, w.modality, w.title, w.start_time, w.end_time, w.tz,
      w.active_kcal, w.distance_m, w.rpe, w.notes)
    on conflict (user_id, request_id) where request_id is not null do nothing;
    if not found then
      raise exception 'workout_taken' using errcode = 'P0001';
    end if;
  elsif p_correction is not null then
    select * into w from public.health_workouts h
      where h.user_id = s.user_id and h.request_id = 'training:' || s.id and h.deleted_at is null for update;
    if found then
      -- Over the row as it is: a column the correction does not name keeps its value.
      w := jsonb_populate_record(w, p_correction);
      if p_correction ?| array['start_time', 'end_time']
        and (w.end_time <= w.start_time or w.end_time - w.start_time > interval '1440 minutes') then
        raise exception 'workout_window' using errcode = 'P0001';
      end if;
      update public.health_workouts h set modality = w.modality, title = w.title, start_time = w.start_time,
        end_time = w.end_time, tz = w.tz, active_kcal = w.active_kcal, distance_m = w.distance_m, rpe = w.rpe,
        notes = w.notes, rev = h.rev + 1, updated_at = now()
      where h.user_id = s.user_id and h.request_id = 'training:' || s.id;
    end if;
  end if;
  return true;
end $$;
comment on function public.store_training_session(jsonb, integer, jsonb, jsonb) is
  'JADOS 05a: stores a training session and its health_workouts row in one transaction. False when the session moved.';
revoke all on function public.store_training_session(jsonb, integer, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.store_training_session(jsonb, integer, jsonb, jsonb) to authenticated;
