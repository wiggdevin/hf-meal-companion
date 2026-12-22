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
--     what to watch for. Audio lives at `coach-notes/<coach_id>/<note id>.m4a`: the server writes
--     it once, from an upload it checked (`<note id>.up.m4a`), so a posted note never changes.
--   * `coach_note_plays` is a listening receipt only. A coach never reads any client data.
--   * `create_coach_invite` and `post_coach_note` hold a per-coach lock, so the limits and "is
--     somebody still listening" are decided in the same transaction as the write.
--     `coach_note_heard` counts listeners. All three are `service_role`-only, SECURITY INVOKER.
--
-- Live-safe: three new empty service_role-only tables, three functions and one new private bucket. Safe to re-run.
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

create or replace function social.create_coach_invite(
  p_coach uuid, p_coach_name text, p_client_label text, p_token_hash text,
  p_now timestamptz, p_expires_at timestamptz, p_max integer
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coach:' || p_coach::text, 0));
  if (select pg_catalog.count(*) from social.coach_links l
      where l.coach_id = p_coach and l.ended_at is null
        and (l.client_id is not null or l.expires_at > p_now)) >= p_max then
    return null;
  end if;
  insert into social.coach_links (coach_id, coach_name, client_label, token_hash, expires_at)
  values (p_coach, p_coach_name, p_client_label, p_token_hash, p_expires_at)
  returning id into v_id;
  return v_id;
end;
$$;

-- 'posted' (also when it already was), 'deleted', 'conflict', 'too_many' or 'no_listener'.
create or replace function social.post_coach_note(
  p_id uuid, p_coach uuid, p_link uuid, p_day date, p_title text, p_seconds integer,
  p_words text, p_items jsonb, p_now timestamptz, p_max integer
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_note social.coach_notes%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('coach:' || p_coach::text, 0));
  select * into v_note from social.coach_notes n where n.id = p_id;
  if found then
    return case when v_note.coach_id <> p_coach then 'conflict'
      when v_note.deleted_at is not null then 'deleted' else 'posted' end;
  end if;
  -- Locks the link, so ending it waits for this note, or this note sees that it ended.
  perform 1 from social.coach_links l
    where l.coach_id = p_coach and l.client_id is not null and l.ended_at is null
      and (p_link is null or l.id = p_link)
    order by l.id for share;
  if not found then return 'no_listener'; end if;
  if (select pg_catalog.count(*) from social.coach_notes n
      where n.coach_id = p_coach and n.created_at >= p_now - interval '1 day') >= p_max then
    return 'too_many';
  end if;
  insert into social.coach_notes (id, coach_id, link_id, day, title, seconds, words, items, created_at)
  values (p_id, p_coach, p_link, p_day, p_title, p_seconds, p_words, p_items, p_now)
  on conflict (id) do nothing;
  return case when found then 'posted' else 'conflict' end;
end;
$$;

-- For the coach's own notes: how many people they still coach played it. For anyone else: 1 if they did.
create or replace function social.coach_note_heard(p_user uuid, p_notes uuid[])
returns table (note_id uuid, heard bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.note_id, pg_catalog.count(distinct p.listener_id)
  from social.coach_note_plays p
  join social.coach_notes n on n.id = p.note_id
  join social.coach_links l on l.coach_id = n.coach_id and l.client_id = p.listener_id
    and l.ended_at is null and l.accepted_at <= n.created_at
    and (n.link_id is null or n.link_id = l.id)
  where p.note_id = any (p_notes) and (n.coach_id = p_user or p.listener_id = p_user)
  group by p.note_id;
$$;

revoke all on function social.create_coach_invite(uuid, text, text, text, timestamptz, timestamptz, integer)
  from public, anon, authenticated;
revoke all on function social.post_coach_note(uuid, uuid, uuid, date, text, integer, text, jsonb, timestamptz, integer)
  from public, anon, authenticated;
revoke all on function social.coach_note_heard(uuid, uuid[]) from public, anon, authenticated;
grant execute on function social.create_coach_invite(uuid, text, text, text, timestamptz, timestamptz, integer)
  to service_role;
grant execute on function social.post_coach_note(uuid, uuid, uuid, date, text, integer, text, jsonb, timestamptz, integer)
  to service_role;
grant execute on function social.coach_note_heard(uuid, uuid[]) to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('coach-notes', 'coach-notes', false, 6291456, array['audio/mp4'])
on conflict (id) do update set
  name = excluded.name,
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;
