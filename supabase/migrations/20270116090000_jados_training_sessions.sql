-- JADOS 05a: the shared training session record (GAP-01, GAP-02).
--
--   * training_sessions: one row per lift or run, live or finished. Phone and web read and write the
--     same row. `pauses`, `sets`, `rest`, `imports` and `history` are JSON documents the app
--     validates on every read and write (lib/training/schema.ts). They sit in the row on purpose:
--     one conditional update on `rev` then stores a change, its edit history and its operation
--     receipt together, so a lost answer can be retried without a second effect.
--   * One live session per account: the partial unique index refuses a second active or paused row,
--     so two devices that start at the same moment cannot both win.
--   * The key is (user_id, id). The client makes the id, so another account's id is neither
--     readable nor a conflict that would reveal it exists.
--   * A finished session also lands one row in health_workouts (request_id 'training:<id>'), written
--     by the app. No foreign key: health_workouts is not changed here.
--   * RLS: the owner may select, insert and update their own rows. No delete grant.
--
-- Live-safe: one new empty table; no existing table or function changes.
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
  imports jsonb not null default '[]'::jsonb check (jsonb_typeof(imports) = 'array'),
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
