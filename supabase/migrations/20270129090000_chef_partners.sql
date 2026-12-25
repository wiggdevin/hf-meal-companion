-- Chef partners (docs/specs/chef-partners.md): a normal account that also cooks for other people.
--
--   chef_partners         one row an account. `listing` is what the chef edits; `live` is the copy a
--                         reviewer approved, and the only one other people ever see. `details` (legal
--                         name, phone) is for the review and never leaves the review.
--   chef_partner_checks   what was proven, one row a check and state. A paper sent to renew an old one
--                         waits next to it, so a chef stays listed while the new one is looked at.
--                         Numbers and dates only: no scan and no photo of an ID is ever stored.
--   chef_partner_events   who did what, append only.
--   chef_leads            who asked for a chef's contact, once a day. Contact details are in no list.
--   chef_reports          a problem with a chef. Illness, an allergy or safety takes the chef off the
--                         list at once when the person had asked for the contact before.
--
-- A chef is listed only while: a reviewer approved it, it is neither away nor held, and every check its
-- kind of service needs is verified and not past its date. The list asks that on every read, so an
-- insurance that ends takes the chef off without a job.
--
-- Who may read or write: the server only (service_role, with the session's user id), in the private `social`
-- schema like the other links between two accounts. RLS is on and forced with no policy, and `anon` and
-- `authenticated` hold no grant. A reviewer can never review their own row.
-- Nothing in lib/policy reads these tables: a chef's meal gets no allergy verdict from this app.
--
-- Live-safe: new empty tables and new functions; nothing existing changes. Idempotent.
-- Must reach production before the code that reads or writes it merges.
-- Down: supabase/migrations/down/20270129090000_chef_partners.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create schema if not exists social;
revoke all on schema social from public, anon, authenticated;
grant usage on schema social to service_role;

create table if not exists social.chef_partners (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'changes', 'approved', 'declined')),
  listing jsonb not null default '{}' check (jsonb_typeof(listing) = 'object' and octet_length(listing::text) <= 4000),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and octet_length(details::text) <= 1000),
  live jsonb check (jsonb_typeof(live) = 'object'),
  live_at timestamptz,
  live_name text, -- the last approved name. A person who asked this chef can still report them by it after a decline
  away boolean not null default false, -- the chef's own switch: takes no new customers now
  held text check (held in ('report', 'reviewer')), -- off the list until a reviewer releases it
  held_why text not null default '' check (char_length(held_why) <= 500), -- what a reviewer tells the chef about it
  -- pick: chosen by us. paid: the chef pays for the spot, and the list says so. The reason is shown with
  -- it, and so is any tie between the chef and the people who run the app.
  featured text check (featured in ('pick', 'paid')),
  featured_why text check (char_length(featured_why) between 1 and 160),
  note text not null default '' check (char_length(note) <= 500),
  terms text check (char_length(terms) between 1 and 40),
  terms_at timestamptz,
  submitted_at timestamptz,
  rev integer not null default 1 check (rev >= 1),
  reports integer not null default 0 check (reports >= 0), -- every report counts: a reviewer answers to rev + reports, the chef to rev
  created_at timestamptz not null default pg_catalog.now(),
  constraint chef_partners_live check ((live is null) = (live_at is null)),
  constraint chef_partners_featured check ((featured is null) = (featured_why is null) and (featured is null or live is not null)),
  constraint chef_partners_terms check ((terms is null) = (terms_at is null))
);
comment on table social.chef_partners is 'Chefs who cook for other people. Server only; other people see `live`, never `listing` or `details`.';
create index if not exists chef_partners_waiting on social.chef_partners (submitted_at) where status = 'submitted';
create index if not exists chef_partners_live_idx on social.chef_partners (featured, live_at) where live is not null;

create table if not exists social.chef_partner_checks (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  partner_id uuid not null references social.chef_partners(id) on delete cascade,
  kind text not null check (kind in ('identity', 'food_safety', 'kitchen', 'insurance', 'background', 'tasting')),
  state text not null check (state in ('given', 'refused', 'verified')),
  issuer text check (char_length(issuer) between 1 and 120),
  reference text check (char_length(reference) between 1 and 80),
  expires_on date,
  checked_by uuid,
  checked_at timestamptz,
  constraint chef_partner_checks_verified check (state = 'given' or (checked_by is not null and checked_at is not null)),
  constraint chef_partner_checks_ends check (state <> 'verified' or kind in ('identity', 'tasting') or expires_on is not null),
  constraint chef_partner_checks_paper check (kind not in ('food_safety', 'kitchen', 'insurance')
    or (issuer is not null and reference is not null))
);
comment on table social.chef_partner_checks is 'What a chef has proven: issuer, number and end date. Server only.';
create unique index if not exists chef_partner_checks_one
  on social.chef_partner_checks (partner_id, kind, (state = 'verified'));

create table if not exists social.chef_partner_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  partner_id uuid not null references social.chef_partners(id) on delete cascade,
  actor uuid, -- empty for a report: who reported is only in chef_reports
  action text not null check (char_length(action) between 1 and 40),
  detail jsonb not null default '{}',
  created_at timestamptz not null default pg_catalog.clock_timestamp()
);
comment on table social.chef_partner_events is 'Who did what to a chef''s row. Append only, server only.';
create index if not exists chef_partner_events_partner on social.chef_partner_events (partner_id, created_at);

create table if not exists social.chef_leads (
  user_id uuid not null references auth.users(id) on delete cascade,
  partner_id uuid not null references social.chef_partners(id) on delete cascade,
  day date not null,
  primary key (user_id, partner_id, day)
);
comment on table social.chef_leads is 'Who asked for a chef''s contact, once a day. The chef sees a count, never a person. Server only.';
create index if not exists chef_leads_partner on social.chef_leads (partner_id, day);

create table if not exists social.chef_reports (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  partner_id uuid not null references social.chef_partners(id) on delete cascade,
  kind text not null check (kind in ('illness', 'allergy', 'safety', 'other')),
  detail text not null default '' check (char_length(detail) <= 10000), -- one report is up to 1,000; later ones are added
  held boolean not null default false, -- this report took the chef off the list, which one person can do once
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz not null default pg_catalog.now(),
  constraint chef_reports_closed check ((closed_at is null) = (closed_by is null))
);
comment on table social.chef_reports is 'A problem a person had with a chef. Server only; the chef never sees who sent it.';
create unique index if not exists chef_reports_open on social.chef_reports (user_id, partner_id, kind) where closed_at is null;
create index if not exists chef_reports_partner on social.chef_reports (partner_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['chef_partners', 'chef_partner_checks', 'chef_partner_events', 'chef_leads', 'chef_reports'] loop
    execute format('alter table social.%I enable row level security', t);
    execute format('alter table social.%I force row level security', t);
    execute format('revoke all on table social.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table social.%I to service_role', t);
  end loop;
end $$;

-- The checks a kind of service needs that are not verified, or whose date has passed. A background check
-- counts only for the person whose ID was seen. An unknown kind of service never comes back empty, so it
-- is never listed. The app shows the same (`missingOf` in lib/server/chef-partners.ts).
create or replace function social.chef_partner_missing(p_partner_id uuid, p_service text) returns text[]
  language sql stable set search_path = '' as $$
  select coalesce(array_agg(k.kind order by k.at), '{}')
  from unnest(case p_service
    when 'home' then array['identity', 'food_safety', 'insurance', 'background', 'tasting']
    when 'delivery' then array['identity', 'food_safety', 'kitchen', 'insurance', 'tasting']
    else array['service'] end) with ordinality as k(kind, at)
  where not exists (
    select 1 from social.chef_partner_checks c
    where c.partner_id = p_partner_id and c.kind = k.kind and c.state = 'verified'
      and (c.expires_on is null or c.expires_on >= (pg_catalog.now() at time zone 'utc')::date)
      and (c.kind <> 'background' or exists (select 1 from social.chef_partner_checks i
        where i.partner_id = c.partner_id and i.kind = 'identity' and i.state = 'verified' and i.reference = c.reference)))
$$;

-- What other people see: the approved words, why a chef is featured, and what was checked with its dates
-- (no number, no issuer). Contact details are never in it. Only in the states that are open: no states, no chefs.
create or replace function social.chef_partners_shown(p_states text[], p_partner_id uuid default null)
  returns table (id uuid, live jsonb, featured text, featured_why text, checks jsonb)
  language sql stable set search_path = '' as $$
  select c.id, c.live - 'contact', c.featured, c.featured_why,
    (select jsonb_agg(jsonb_build_object('kind', k.kind, 'checkedOn', (k.checked_at at time zone 'utc')::date,
        'expiresOn', k.expires_on) order by k.kind)
      from social.chef_partner_checks k where k.partner_id = c.id and k.state = 'verified')
  from social.chef_partners c
  where c.live is not null and not c.away and c.held is null
    and c.live->>'state' = any(p_states) and (p_partner_id is null or c.id = p_partner_id)
    and cardinality(social.chef_partner_missing(c.id, c.live->>'service')) = 0
  order by (c.featured is null), c.live_at, c.id limit 200
$$;

-- The chef writes: a draft, or with p_submit the whole application. p_rev 0 makes the row. A paper that
-- did not change keeps its answer; a new one waits next to the verified one it replaces, and goes when the
-- chef sends the verified one again.
create or replace function social.chef_partner_save(p_user_id uuid, p_rev integer, p_listing jsonb, p_details jsonb,
  p_papers jsonb, p_terms text, p_submit boolean) returns integer
  language plpgsql set search_path = '' as $$
declare
  v_row social.chef_partners%rowtype;
  v_paper jsonb;
  v_new social.chef_partner_checks%rowtype;
  v_today date := (pg_catalog.now() at time zone 'utc')::date;
begin
  if p_rev = 0 then
    insert into social.chef_partners (user_id) values (p_user_id) on conflict (user_id) do nothing;
  end if;
  select * into v_row from social.chef_partners where user_id = p_user_id for update;
  if not found then raise exception 'chef_not_found'; end if;
  if v_row.status = 'declined' then raise exception 'chef_declined'; end if;
  if v_row.rev <> p_rev and not (p_rev = 0 and v_row.rev = 1 and v_row.listing = '{}') then
    raise exception 'chef_changed';
  end if;

  delete from social.chef_partner_checks c where c.partner_id = v_row.id and c.state <> 'verified'
    and c.kind in ('food_safety', 'kitchen', 'insurance')
    and not exists (select 1 from jsonb_array_elements(p_papers) p where p->>'kind' = c.kind);
  for v_paper in select value from jsonb_array_elements(p_papers) loop
    if v_paper->>'kind' not in ('food_safety', 'kitchen', 'insurance') then raise exception 'chef_invalid'; end if;
    v_new.kind := v_paper->>'kind'; v_new.issuer := v_paper->>'issuer';
    v_new.reference := v_paper->>'reference'; v_new.expires_on := (v_paper->>'expiresOn')::date;
    delete from social.chef_partner_checks c where c.partner_id = v_row.id and c.kind = v_new.kind and c.state <> 'verified'
      and (c.issuer, c.reference, c.expires_on) is distinct from (v_new.issuer, v_new.reference, v_new.expires_on);
    continue when exists (select 1 from social.chef_partner_checks c where c.partner_id = v_row.id and c.kind = v_new.kind
      and (c.issuer, c.reference, c.expires_on) is not distinct from (v_new.issuer, v_new.reference, v_new.expires_on));
    insert into social.chef_partner_checks (partner_id, kind, state, issuer, reference, expires_on)
      values (v_row.id, v_new.kind, 'given', v_new.issuer, v_new.reference, v_new.expires_on);
  end loop;

  if p_submit then
    if p_terms is null then raise exception 'chef_terms'; end if;
    if exists (
      select 1 from unnest(array['food_safety', 'insurance']
          || case when p_listing->>'service' = 'delivery' then array['kitchen'] else '{}' end) k(kind)
      where not exists (select 1 from social.chef_partner_checks c where c.partner_id = v_row.id and c.kind = k.kind
        and c.state <> 'refused' and c.expires_on >= v_today)) then
      raise exception 'chef_papers';
    end if;
  end if;
  update social.chef_partners set listing = p_listing, details = p_details, rev = v_row.rev + 1,
      status = case when p_submit then 'submitted' else 'draft' end,
      note = case when p_submit then '' else note end, -- answered with what was sent
      submitted_at = case when p_submit then pg_catalog.now() else submitted_at end,
      terms = case when p_submit then p_terms else terms end,
      terms_at = case when p_submit then pg_catalog.now() else terms_at end
    where id = v_row.id;
  if p_submit then
    insert into social.chef_partner_events (partner_id, actor, action, detail)
      values (v_row.id, p_user_id, 'submit', jsonb_build_object('listing', p_listing, 'terms', p_terms));
  end if;
  return v_row.rev + 1;
end $$;

create or replace function social.chef_partner_away(p_user_id uuid, p_away boolean) returns integer
  language plpgsql set search_path = '' as $$
declare v_rev integer;
begin
  update social.chef_partners set away = p_away, rev = rev + 1
    where user_id = p_user_id and live is not null returning rev into v_rev;
  if v_rev is null then raise exception 'chef_not_found'; end if;
  return v_rev;
end $$;

-- Ends a pause and closes the reports. Every report raises `reports`, so a reviewer closes only what was on the screen.
create or replace function social.chef_partner_release(p_partner_id uuid, p_reviewer uuid) returns void
  language sql set search_path = '' as $$
  update social.chef_partners set held = null, held_why = '' where id = p_partner_id;
  update social.chef_reports set closed_at = pg_catalog.now(), closed_by = p_reviewer
    where partner_id = p_partner_id and closed_at is null;
$$;

-- The reviewer acts. p_rev is what the reviewer had on the screen (rev + reports): a newer row or report changes nothing.
create or replace function social.chef_partner_review(p_reviewer uuid, p_partner_id uuid, p_rev integer,
  p_action text, p_data jsonb) returns integer language plpgsql set search_path = '' as $$
declare
  v_row social.chef_partners%rowtype;
  v_check social.chef_partner_checks%rowtype;
  v_kind text := p_data->>'kind';
  v_paper boolean := v_kind in ('food_safety', 'kitchen', 'insurance');
  v_until date := (p_data->>'expiresOn')::date;
  v_note text := coalesce(p_data->>'note', '');
begin
  select * into v_row from social.chef_partners where id = p_partner_id for update;
  if not found then raise exception 'chef_not_found'; end if;
  if v_row.user_id = p_reviewer then raise exception 'chef_own'; end if;
  if v_row.rev + v_row.reports is distinct from p_rev then raise exception 'chef_changed'; end if;

  if p_action = 'verify' then
    if v_paper then
      select * into v_check from social.chef_partner_checks c
        where c.partner_id = v_row.id and c.kind = v_kind and c.state <> 'verified';
      if not found then raise exception 'chef_no_paper'; end if;
      v_until := coalesce(v_until, v_check.expires_on);
    elsif v_kind in ('identity', 'background') then
      v_check.reference := nullif(v_row.details->>'legalName', ''); -- the person this answer is about
    end if;
    delete from social.chef_partner_checks c where c.partner_id = v_row.id and c.kind = v_kind;
    insert into social.chef_partner_checks (partner_id, kind, state, issuer, reference, expires_on, checked_by, checked_at)
      values (v_row.id, v_kind, 'verified', v_check.issuer, v_check.reference, v_until, p_reviewer, pg_catalog.now());
  elsif p_action = 'refuse' then
    -- The paper that waits; without one, the verified one that turned out to be wrong.
    select * into v_check from social.chef_partner_checks c where c.partner_id = v_row.id and c.kind = v_kind
      and c.state <> 'refused' order by (c.state = 'given') desc limit 1;
    if not found and v_paper then raise exception 'chef_no_paper'; end if;
    delete from social.chef_partner_checks c where c.partner_id = v_row.id and c.kind = v_kind
      and (c.state = 'refused' or c.id = v_check.id);
    insert into social.chef_partner_checks (partner_id, kind, state, issuer, reference, expires_on, checked_by, checked_at)
      values (v_row.id, v_kind, 'refused', v_check.issuer, v_check.reference, v_check.expires_on, p_reviewer, pg_catalog.now());
  elsif p_action = 'approve' then
    if v_row.status <> 'submitted' then raise exception 'chef_not_waiting'; end if;
    if cardinality(social.chef_partner_missing(v_row.id, v_row.listing->>'service')) > 0 then
      raise exception 'chef_unchecked';
    end if;
    if exists (select 1 from social.chef_partner_checks c where c.partner_id = v_row.id and c.state = 'verified'
        and (c.kind = 'identity' or (c.kind = 'background' and v_row.listing->>'service' = 'home'))
        and c.reference is distinct from v_row.details->>'legalName') then
      raise exception 'chef_other_name'; -- another legal name since the check: that person was never checked
    end if;
    update social.chef_partners set status = 'approved', live = listing, live_name = listing->>'name', live_at = coalesce(live_at, pg_catalog.now()),
      note = '' where id = v_row.id;
  elsif p_action = 'changes' then
    if v_note = '' then raise exception 'chef_note'; end if;
    update social.chef_partners set status = 'changes', note = v_note where id = v_row.id;
  elsif p_action = 'decline' then
    if v_note = '' then raise exception 'chef_note'; end if;
    update social.chef_partners set status = 'declined', note = v_note, live = null, live_at = null, featured = null,
      featured_why = null where id = v_row.id;
    perform social.chef_partner_release(v_row.id, p_reviewer); -- a chef who is gone needs no pause
  elsif p_action = 'hold' then
    update social.chef_partners set held = 'reviewer', held_why = v_note where id = v_row.id;
  elsif p_action = 'release' then
    perform social.chef_partner_release(v_row.id, p_reviewer);
  elsif p_action = 'feature' then
    if v_row.live is null then raise exception 'chef_not_live'; end if;
    update social.chef_partners set featured = p_data->>'as', featured_why = p_data->>'why' where id = v_row.id;
  else
    raise exception 'chef_invalid';
  end if;
  update social.chef_partners set rev = rev + 1 where id = v_row.id;
  insert into social.chef_partner_events (partner_id, actor, action, detail) values (v_row.id, p_reviewer, p_action, p_data);
  return p_rev + 1;
end $$;

-- The contact of a listed chef, and a note that this person asked for it today.
create or replace function social.chef_partner_contact(p_user_id uuid, p_partner_id uuid, p_states text[]) returns jsonb
  language plpgsql set search_path = '' as $$
declare v_contact jsonb;
begin
  if not exists (select 1 from social.chef_partners_shown(p_states, p_partner_id)) then raise exception 'chef_not_found'; end if;
  select c.live->'contact' into v_contact from social.chef_partners c where c.id = p_partner_id;
  insert into social.chef_leads (user_id, partner_id, day)
    select p_user_id, p_partner_id, (pg_catalog.now() at time zone 'utc')::date
    where not exists (select 1 from social.chef_partners c where c.id = p_partner_id and c.user_id = p_user_id)
    on conflict do nothing;
  return v_contact;
end $$;

-- A person reports a chef. Who asked for the contact can do that later too, whatever became of the chef. True when it took
-- the chef off the list. The same person cannot take the same chef off twice: a later report still reaches the reviewer,
-- and so do the words of every report. It leaves `rev` alone: the chef who is typing is not stopped and learns nothing.
create or replace function social.chef_partner_report(p_user_id uuid, p_partner_id uuid, p_kind text, p_detail text)
  returns boolean language plpgsql set search_path = '' as $$
declare
  v_row social.chef_partners%rowtype;
  v_asked boolean := exists (select 1 from social.chef_leads l where l.user_id = p_user_id and l.partner_id = p_partner_id);
  v_hold boolean;
begin
  select * into v_row from social.chef_partners where id = p_partner_id for update;
  if not found or v_row.user_id = p_user_id or (v_row.live is null and not v_asked) then raise exception 'chef_not_found'; end if;
  v_hold := p_kind in ('illness', 'allergy', 'safety') and v_row.held is null and v_row.live is not null and v_asked
    and not exists (select 1 from social.chef_reports r
      where r.user_id = p_user_id and r.partner_id = p_partner_id and r.held);
  insert into social.chef_reports as r (user_id, partner_id, kind, detail, held)
    values (p_user_id, p_partner_id, p_kind, p_detail, v_hold)
    on conflict (user_id, partner_id, kind) where closed_at is null do update set held = r.held or excluded.held,
      detail = right(concat_ws(E'\n', nullif(r.detail, ''), nullif(excluded.detail, '')), 10000);
  update social.chef_partners set reports = reports + 1, held = case when v_hold then 'report' else held end where id = p_partner_id;
  if v_hold then
    insert into social.chef_partner_events (partner_id, actor, action, detail)
      values (p_partner_id, null, 'report', jsonb_build_object('kind', p_kind));
  end if;
  return v_hold;
end $$;

do $$
declare f text;
begin
  foreach f in array array['chef_partner_missing(uuid, text)', 'chef_partners_shown(text[], uuid)',
    'chef_partner_save(uuid, integer, jsonb, jsonb, jsonb, text, boolean)', 'chef_partner_away(uuid, boolean)',
    'chef_partner_release(uuid, uuid)', 'chef_partner_review(uuid, uuid, integer, text, jsonb)', 'chef_partner_contact(uuid, uuid, text[])',
    'chef_partner_report(uuid, uuid, text, text)'] loop
    execute 'revoke all on function social.' || f || ' from public, anon, authenticated';
    execute 'grant execute on function social.' || f || ' to service_role';
  end loop;
end $$;
