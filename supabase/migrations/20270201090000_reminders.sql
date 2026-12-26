-- Reminders that a person asks for, and the phones that get them (docs/specs/reminders.md).
--
--   reminders              one row a reminder: their words, a time of day, and one date or the days of
--                          the week, in the time zone where they set it. `next_at` is the next moment
--                          to send it, or null when nothing is left to send.
--   notification_devices   the address that a browser gives out after the person allows notifications
--                          there, with its keys. Whoever holds these can send to that phone, so no
--                          client reads them, not even the owner's.
--   reminder_set           adds or changes a reminder, at most 20 waiting an account.
--   reminders_claim        what is due now. It moves each one on in the same statement, so two runs at
--                          once never take the same reminder, and a run that breaks loses one message
--                          and never repeats it. More than an hour late is not sent any more. One with a
--                          time zone that the database does not know (any more) ends as failed, alone.
--   notification_device_save  keeps the address of a browser for the account that is signed in there now.
--
-- Who may write: the server only (service_role, with the user id of the session). The owner may read
-- the reminders. Nothing here is sent until the VAPID_* variables are set.
--
-- Live-safe: two new empty tables and five new functions; nothing that exists changes. It can run again.
-- Must reach production before the code that reads it merges.
-- Down: supabase/migrations/down/20270201090000_reminders.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.reminders (
  user_id uuid not null references auth.users(id) on delete cascade,
  id uuid not null,
  body text not null check (char_length(body) between 1 and 140 and body = btrim(body) and body !~ '[[:cntrl:]]'),
  at_time time(0) not null,
  on_date date,
  on_days smallint[] check (cardinality(on_days) between 1 and 7 and on_days <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]),
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  next_at timestamptz,
  last_at timestamptz,
  -- sent: a phone took it. no_phone: none was there to send to. failed: none took it. missed: it was too late.
  last_result text check (last_result in ('sent', 'no_phone', 'failed', 'missed')),
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint reminders_once_or_days check ((on_date is null) <> (on_days is null))
);
comment on table public.reminders is
  'Reminders that a person asked for. on_days: 1 is Monday. Owner select; written only by the server.';
create index if not exists reminders_due on public.reminders (next_at) where next_at is not null;
create index if not exists reminders_done on public.reminders (last_at) where next_at is null;

create table if not exists public.notification_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  -- Off: the lock screen says only that there is a reminder. On: it shows their words.
  show_words boolean not null default false,
  -- The service says that this address has ended. The row stays 90 days, so that its phone can come back with
  -- a new address. A phone that a person turned off has no row, and stays off.
  gone_at timestamptz,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
comment on table public.notification_devices is
  'Where to send the reminders of an account. Read and written by the server alone.';
create index if not exists notification_devices_user on public.notification_devices (user_id, seen_at desc);

alter table public.reminders enable row level security;
alter table public.notification_devices enable row level security;
drop policy if exists reminders_owner_read on public.reminders;
create policy reminders_owner_read on public.reminders
  for select to authenticated using (user_id = (select auth.uid()));
revoke all on table public.reminders, public.notification_devices from public, anon, authenticated;
grant select on table public.reminders to authenticated;
grant select, insert, update, delete on table public.reminders, public.notification_devices to service_role;

-- The first moment after p_after. A time that the clock skips in spring is taken an hour later.
create or replace function public.reminder_next_at(
  p_time time, p_date date, p_days smallint[], p_zone text, p_after timestamptz
) returns timestamptz language sql stable set search_path = '' as $$
  select min(d.at) from (
    select (p_date + p_time) at time zone p_zone as at where p_date is not null
    union all
    select (g.day + p_time) at time zone p_zone from (
      select (p_after at time zone p_zone)::date + n as day from generate_series(0, 8) n) g
     where extract(isodow from g.day)::smallint = any (p_days)
  ) d where d.at > p_after
$$;

-- Answers { status, next_at }. set: it is stored. past: that moment is over. full: 20 are waiting.
-- The same reminder a second time (an answer that was lost) changes nothing, also when it was sent.
create or replace function public.reminder_set(
  p_user_id uuid, p_id uuid, p_body text, p_time time, p_date date, p_days smallint[], p_zone text
) returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare
  v_old public.reminders%rowtype;
  v_days smallint[] := (select pg_catalog.array_agg(distinct d order by d) from pg_catalog.unnest(p_days) d);
  v_next timestamptz;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('reminders:' || p_user_id::text, 0));
  select * into v_old from public.reminders r where r.user_id = p_user_id and r.id = p_id;
  if found and v_old.body = p_body and v_old.at_time = p_time and v_old.time_zone = p_zone
     and v_old.on_date is not distinct from p_date and v_old.on_days is not distinct from v_days then
    return pg_catalog.jsonb_build_object('status', 'set', 'next_at', v_old.next_at);
  end if;
  v_next := public.reminder_next_at(p_time, p_date, v_days, p_zone, pg_catalog.now());
  if v_next is null then return pg_catalog.jsonb_build_object('status', 'past', 'next_at', null); end if;
  if (select count(*) from public.reminders r where r.user_id = p_user_id and r.id <> p_id and r.next_at is not null) >= 20 then
    return pg_catalog.jsonb_build_object('status', 'full', 'next_at', null);
  end if;
  insert into public.reminders as r (user_id, id, body, at_time, on_date, on_days, time_zone, next_at)
  values (p_user_id, p_id, p_body, p_time, p_date, v_days, p_zone, v_next)
  on conflict (user_id, id) do update set body = excluded.body, at_time = excluded.at_time, on_date = excluded.on_date,
    on_days = excluded.on_days, time_zone = excluded.time_zone, next_at = excluded.next_at, last_at = null, last_result = null;
  return pg_catalog.jsonb_build_object('status', 'set', 'next_at', v_next);
end $$;

-- When a repeating one comes again, or null when that cannot be told: one bad row must not stop all the others.
create or replace function public.reminder_comes_again(p_time time, p_days smallint[], p_zone text)
returns timestamptz language plpgsql stable set search_path = '' as $$
begin
  return public.reminder_next_at(p_time, null, p_days, p_zone, pg_catalog.now());
exception when others then return null;
end $$;

create or replace function public.reminders_claim(p_max integer)
returns table (user_id uuid, id uuid, body text, at_time time, time_zone text, due_at timestamptz, late boolean)
  language plpgsql security invoker set search_path = '' as $$
begin
  -- One that is done stays a week, so that the person can still see that it came.
  delete from public.reminders r where r.next_at is null and r.last_at < pg_catalog.now() - interval '7 days';
  delete from public.notification_devices d where d.gone_at < pg_catalog.now() - interval '90 days';
  return query
    with due as (
      select r.user_id, r.id, r.next_at, r.on_days is not null as repeats,
             public.reminder_comes_again(r.at_time, r.on_days, r.time_zone) as again
        from public.reminders r
       where r.next_at <= pg_catalog.now() order by r.next_at limit p_max for update skip locked)
    update public.reminders r set
      last_at = due.next_at,
      last_result = case when due.repeats and due.again is null then 'failed'
                         when due.next_at < pg_catalog.now() - interval '1 hour' then 'missed' end,
      next_at = due.again
    from due where r.user_id = due.user_id and r.id = due.id
    returning r.user_id, r.id, r.body, r.at_time, r.time_zone, due.next_at, r.last_result is not null;
end $$;

-- Another account in the same browser takes the address over, and its words stay off the lock screen.
-- An account keeps the ten browsers that were used last. Answers show_words.
create or replace function public.notification_device_save(
  p_user_id uuid, p_endpoint text, p_p256dh text, p_auth text, p_show_words boolean
) returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_words boolean;
begin
  insert into public.notification_devices as d (user_id, endpoint, p256dh, auth, show_words)
  values (p_user_id, p_endpoint, p_p256dh, p_auth, coalesce(p_show_words, false))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    seen_at = pg_catalog.now(), gone_at = null, show_words = coalesce(p_show_words, d.user_id = excluded.user_id and d.show_words)
  returning d.show_words into v_words;
  delete from public.notification_devices d where d.user_id = p_user_id and d.id in (
    select o.id from public.notification_devices o where o.user_id = p_user_id order by o.seen_at desc, o.id offset 10);
  return v_words;
end $$;

revoke all on function public.reminder_next_at(time, date, smallint[], text, timestamptz) from public, anon, authenticated;
revoke all on function public.reminder_set(uuid, uuid, text, time, date, smallint[], text) from public, anon, authenticated;
revoke all on function public.reminder_comes_again(time, smallint[], text) from public, anon, authenticated;
revoke all on function public.reminders_claim(integer) from public, anon, authenticated;
revoke all on function public.notification_device_save(uuid, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.reminder_next_at(time, date, smallint[], text, timestamptz) to service_role;
grant execute on function public.reminder_set(uuid, uuid, text, time, date, smallint[], text) to service_role;
grant execute on function public.reminder_comes_again(time, smallint[], text) to service_role;
grant execute on function public.reminders_claim(integer) to service_role;
grant execute on function public.notification_device_save(uuid, text, text, text, boolean) to service_role;
