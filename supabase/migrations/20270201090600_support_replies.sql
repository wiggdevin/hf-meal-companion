-- Support replies: one row for each answer sent to a support case from an approved template.
-- Nothing writes here until membership is on and a template is approved.
--
--   * No address, account or text: a row names the case, the template and the state of the email.
--     The recipient is found through the case at the moment of sending.
--   * One case revision gets at most one reply, and operation_key names the request that asked for
--     it. A repeated request finds its row and never starts a second email.
--   * support_claim_reply checks the case and takes it out of "open" in the same transaction, so a
--     case that has changed since the approval is not answered.
--   * Server only: RLS is forced with no policy; public, anon and authenticated hold no grant.
--   * Deleting the case, its message or the account deletes the reply.
--
-- Live-safe: a new, empty table and new functions; no existing table is altered.
-- Apply order: after 20270201090200_support_cases.sql and BEFORE the code that carries it, even with
-- membership off: the nightly backup (lib/server/backup-tables.ts) reads this table and fails when
-- it is missing.
-- Down: supabase/migrations/down/20270201090600_support_replies.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.support_replies (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.support_cases(id) on delete cascade,
  case_revision integer not null check (case_revision > 0),
  operation_key text not null unique check (operation_key ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
  template text not null check (template ~ '^[a-z][a-z0-9_]{0,59}\.v[0-9]{1,4}$'),
  state text not null default 'sending' check (state in ('sending', 'sent', 'suppressed', 'failed', 'unknown')),
  attempts integer not null default 1 check (attempts > 0),
  lease_until timestamptz not null,
  provider_ref text unique,
  error_code text check (error_code ~ '^[a-z0-9_]{1,100}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (case_id, case_revision)
);
comment on table public.support_replies is
  'One row per reply to a support case, without address or text. "sending" may be tried again after lease_until; "unknown" was never confirmed and is not sent again.';

create index support_replies_sending on public.support_replies (created_at) where state = 'sending';

alter table public.support_replies enable row level security;
alter table public.support_replies force row level security;
revoke all on table public.support_replies from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.support_replies to service_role;

-- Starts or resumes one reply. The caller may send only after "claimed", with reply_id as the
-- provider's idempotency key, and then reports to support_settle_reply.
--   claimed       ours to send now; recipient is the account that wrote the message
--   held          this request has its row already: state says what became of it
--   key_reused    the key belongs to another case, revision or template
--   case_gone     no such case
--   case_changed  the case is not open at this revision any more
--   not_allowed   the template is not for this category of case, or the case is urgent
-- An unsettled reply can be claimed again after its lease, but only while nobody has changed the case
-- and only for 23 hours: the provider recognises a repeated idempotency key for 24 hours. Otherwise it
-- becomes "unknown", for a person.
create function public.support_claim_reply(
  p_case_id uuid, p_revision integer, p_category text, p_template text, p_operation_key text, p_lease_seconds integer
) returns table (outcome text, reply_id uuid, state text, attempts integer, recipient uuid)
  language plpgsql security invoker set search_path = '' as $$
#variable_conflict use_column
declare
  v_case public.support_cases;
  v_reply public.support_replies;
  v_user uuid;
begin
  if p_lease_seconds is null or p_lease_seconds not between 30 and 900 then
    raise exception 'support_reply_invalid' using errcode = '22023';
  end if;
  -- Locked first: of two equal requests the second one then sees the row of the first.
  select * into v_case from public.support_cases c where c.id = p_case_id for update;
  if not found then
    return query select 'case_gone', null::uuid, null::text, null::integer, null::uuid;
    return;
  end if;
  select f.user_id into v_user from public.feedback f where f.id = v_case.feedback_id;

  select * into v_reply from public.support_replies r where r.operation_key = p_operation_key;
  if found then
    if (v_reply.case_id, v_reply.case_revision, v_reply.template) is distinct from (p_case_id, p_revision, p_template) then
      return query select 'key_reused', null::uuid, null::text, null::integer, null::uuid;
      return;
    end if;
    if v_reply.state <> 'sending' or v_reply.lease_until > now() then
      return query select 'held', v_reply.id, v_reply.state, v_reply.attempts, null::uuid;
      return;
    end if;
    -- The first try may have gone out, so a reply that may not be repeated is "unknown". A case that somebody has
    -- taken over or sorted differently in the meantime stays as they left it.
    if v_reply.created_at <= now() - interval '23 hours'
       or (v_case.status, v_case.revision, v_case.category, v_case.priority)
          is distinct from ('waiting', p_revision + 1, p_category, 'normal') then
      update public.support_replies r set state = 'unknown', updated_at = now() where r.id = v_reply.id;
      update public.support_cases c set status = 'escalated'
       where c.id = p_case_id and c.status = 'waiting' and c.revision = p_revision + 1;
      return query select 'held', v_reply.id, 'unknown', v_reply.attempts, null::uuid;
      return;
    end if;
    return query update public.support_replies r
      set attempts = r.attempts + 1, lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
      where r.id = v_reply.id returning 'claimed', r.id, r.state, r.attempts, v_user;
    return;
  end if;

  if v_case.category in ('restricted', 'unknown') or v_case.category is distinct from p_category or v_case.priority <> 'normal' then
    return query select 'not_allowed', null::uuid, null::text, null::integer, null::uuid;
    return;
  end if;
  if v_case.status <> 'open' or v_case.revision is distinct from p_revision then
    return query select 'case_changed', null::uuid, null::text, null::integer, null::uuid;
    return;
  end if;
  update public.support_cases c set status = 'waiting' where c.id = p_case_id;
  return query insert into public.support_replies as r (case_id, case_revision, operation_key, template, lease_until)
    values (p_case_id, p_revision, p_operation_key, p_template, now() + make_interval(secs => p_lease_seconds))
    returning 'claimed', r.id, r.state, r.attempts, v_user;
end $$;
comment on function public.support_claim_reply(uuid, integer, text, text, text, integer) is
  'Starts or resumes one support reply for one approved case revision; concurrent callers never both get it. Service role only.';

-- Records what became of one attempt, and moves the case on with it: "resolved" when the email was
-- accepted, "escalated" to a person when it never will be. "sending" gives the claim back, so that
-- the same request may try again. An attempt that lost its claim changes nothing. Any attempt after
-- the first that ends without an email is "unknown", because an earlier one may have gone out; its
-- error_code still says why it ended. Returns the state.
create function public.support_settle_reply(
  p_reply_id uuid, p_attempts integer, p_state text, p_provider_ref text, p_error_code text
) returns text
  language plpgsql security invoker set search_path = '' as $$
declare
  v_reply public.support_replies;
begin
  select * into v_reply from public.support_replies r where r.id = p_reply_id;
  if not found then return null; end if;
  -- The same order of locks as in support_claim_reply.
  perform 1 from public.support_cases c where c.id = v_reply.case_id for update;
  update public.support_replies r
     set state = case when p_attempts > 1 and p_state in ('failed', 'suppressed') then 'unknown' else p_state end,
         provider_ref = p_provider_ref, error_code = p_error_code, lease_until = now(), updated_at = now()
   where r.id = p_reply_id and r.attempts = p_attempts and r.state = 'sending';
  if found and p_state <> 'sending' then
    update public.support_cases c set status = case when p_state = 'sent' then 'resolved' else 'escalated' end
     where c.id = v_reply.case_id and c.status = 'waiting' and c.revision = v_reply.case_revision + 1;
  end if;
  return (select r.state from public.support_replies r where r.id = p_reply_id);
end $$;
comment on function public.support_settle_reply(uuid, integer, text, text, text) is
  'Records the result of one attempt to send a support reply and moves its case on. Service role only.';

-- Ends the replies that nobody asked about again: 23 hours after the first try, and with no attempt
-- under way, a reply is "unknown" and its case goes to a person. A case that somebody has changed
-- stays as it is. Returns how many it ended. One that is locked right now waits for the next run.
create function public.support_end_replies() returns integer
  language plpgsql security invoker set search_path = '' as $$
declare
  v_reply record;
  v_ended integer := 0;
begin
  for v_reply in
    select r.id, r.case_id, r.case_revision from public.support_replies r
     where r.state = 'sending' and r.lease_until <= now() and r.created_at <= now() - interval '23 hours'
     order by r.created_at limit 200
  loop
    -- The same order of locks as in support_claim_reply.
    perform 1 from public.support_cases c where c.id = v_reply.case_id for update skip locked;
    continue when not found;
    update public.support_replies r set state = 'unknown', updated_at = now()
     where r.id = v_reply.id and r.state = 'sending' and r.lease_until <= now();
    continue when not found;
    update public.support_cases c set status = 'escalated'
     where c.id = v_reply.case_id and c.status = 'waiting' and c.revision = v_reply.case_revision + 1;
    v_ended := v_ended + 1;
  end loop;
  return v_ended;
end $$;
comment on function public.support_end_replies() is
  'Hands support cases to a person when their reply was never confirmed. Service role only; run by the billing-events job.';

revoke all on function public.support_end_replies() from public, anon, authenticated;
grant execute on function public.support_end_replies() to service_role;
revoke all on function public.support_claim_reply(uuid, integer, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.support_settle_reply(uuid, integer, text, text, text) from public, anon, authenticated;
grant execute on function public.support_claim_reply(uuid, integer, text, text, text, integer) to service_role;
grant execute on function public.support_settle_reply(uuid, integer, text, text, text) to service_role;
