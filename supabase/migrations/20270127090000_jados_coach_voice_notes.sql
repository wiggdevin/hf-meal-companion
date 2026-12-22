-- JADOS coach voice notes (`social.coach_links`, `social.coach_notes`, `social.coach_note_plays`)
-- and their private `coach-notes` storage bucket.
--
--   * Stored in the private `social` schema, accessed ONLY by `service_role`. RLS is enabled and
--     forced with zero client policies; `public`, `anon` and `authenticated` have no grants.
--   * A link starts as an invite (`client_id` null, a hashed single-use token and an expiry). The
--     person who opens it accepts it with one conditional update. Either side ends it with
--     `ended_at`; every read of a note goes through a live link, so ending it stops all access.
--   * A note goes to one link (`link_id`) or, with `link_id` null, to everyone the coach coaches.
--     The composite foreign key keeps a note from pointing at another coach's link.
--   * `items` are the exercises the coach chose: name, the second they start talking about it, and
--     what to watch for. Audio lives at `coach-notes/<coach_id>/<note id>.m4a`.
--   * `coach_note_plays` is a listening receipt only. A coach never reads any client data.
--
-- Live-safe: three new empty service_role-only tables and one new private bucket. Safe to re-run.
-- Deploy order: apply BEFORE merging app code (the routes answer 503 until it is applied).
-- Down: supabase/migrations/down/20270127090000_jados_coach_voice_notes.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

create schema if not exists social;
revoke all on schema social from public, anon, authenticated;
grant usage on schema social to service_role;

create table if not exists social.coach_links (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  coach_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid references auth.users(id) on delete cascade,
  coach_name text not null check (pg_catalog.char_length(coach_name) between 1 and 60),
  client_label text not null check (pg_catalog.char_length(client_label) between 1 and 60),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default pg_catalog.now(),
  unique (id, coach_id),
  check (client_id is null or client_id <> coach_id),
  check ((client_id is null) = (accepted_at is null))
);

comment on table social.coach_links is
  'JADOS coach and client links, and the invites they start as. Accessed exclusively via service_role.';

create unique index if not exists coach_links_live_pair_uidx
  on social.coach_links (coach_id, client_id)
  where ended_at is null and client_id is not null;

create index if not exists coach_links_coach_idx
  on social.coach_links (coach_id, created_at desc) where ended_at is null;

create index if not exists coach_links_client_idx
  on social.coach_links (client_id);

create table if not exists social.coach_notes (
  id uuid primary key,
  coach_id uuid not null references auth.users(id) on delete cascade,
  link_id uuid,
  day date not null,
  title text not null check (pg_catalog.char_length(title) between 1 and 80),
  seconds integer not null check (seconds between 1 and 200),
  words text check (pg_catalog.char_length(words) between 1 and 1000),
  items jsonb not null default '[]'::jsonb check (
    case when pg_catalog.jsonb_typeof(items) = 'array'
      then pg_catalog.jsonb_array_length(items) <= 8 else false end
  ),
  created_at timestamptz not null default pg_catalog.now(),
  deleted_at timestamptz,
  foreign key (link_id, coach_id) references social.coach_links (id, coach_id) on delete cascade
);

comment on table social.coach_notes is
  'JADOS coach voice notes. link_id null means everyone the coach coaches. Accessed exclusively via service_role.';

create index if not exists coach_notes_coach_idx
  on social.coach_notes (coach_id, created_at desc) where deleted_at is null;

create index if not exists coach_notes_link_idx
  on social.coach_notes (link_id, coach_id);

create table if not exists social.coach_note_plays (
  note_id uuid not null references social.coach_notes(id) on delete cascade,
  listener_id uuid not null references auth.users(id) on delete cascade,
  heard_at timestamptz not null default pg_catalog.now(),
  primary key (note_id, listener_id)
);

comment on table social.coach_note_plays is
  'JADOS listening receipts for coach voice notes. Accessed exclusively via service_role.';

create index if not exists coach_note_plays_listener_idx
  on social.coach_note_plays (listener_id);

alter table social.coach_links enable row level security;
alter table social.coach_links force row level security;
alter table social.coach_notes enable row level security;
alter table social.coach_notes force row level security;
alter table social.coach_note_plays enable row level security;
alter table social.coach_note_plays force row level security;

revoke all on table social.coach_links, social.coach_notes, social.coach_note_plays
  from public, anon, authenticated;
grant select, insert, update, delete
  on table social.coach_links, social.coach_notes, social.coach_note_plays to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('coach-notes', 'coach-notes', false, 6291456, array['audio/mp4'])
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
