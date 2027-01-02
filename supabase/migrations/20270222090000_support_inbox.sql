-- The messages from Settings get a reader: who closed a message and when, and who read it.
-- Nothing writes here until the server names somebody (SUPPORT_REVIEWER_USER_IDS).
--
--   * public.feedback gets closed_at and closed_by. A message without closed_at is open. closed_by is
--     empty when an email from a template answered its case: the trigger below closes it then.
--   * support_message_log gets one row each time a message was shown to a reviewer, closed or opened
--     again. No words. The server adds and reads rows, and cannot change or delete one.
--   * closed_by and actor name an account without a reference: the record stays when that account goes.
--   * support_close_message changes the message, its case (with membership on) and the log together.
--   * Server only: RLS is forced with no policy; public, anon and authenticated hold no grant.
--   * Deleting the message or the account that wrote it deletes its log.
--
-- Live-safe: two empty columns, a new, empty table and new functions.
-- Apply order: after 20270201090600_support_replies.sql and BEFORE the code that carries it: the nightly
-- backup (lib/server/backup-tables.ts) reads the new table and fails when it is missing.
-- Down: supabase/migrations/down/20270222090000_support_inbox.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

alter table public.feedback add column closed_at timestamptz, add column closed_by uuid,
  add constraint feedback_closed_by_check check (closed_by is null or closed_at is not null);
grant update (closed_at, closed_by) on table public.feedback to service_role;

create table public.support_message_log (
  id uuid primary key default gen_random_uuid(),
  feedback_id uuid not null references public.feedback(id) on delete cascade,
  actor uuid not null,
  action text not null check (action in ('read', 'closed', 'reopened')),
  created_at timestamptz not null default clock_timestamp()
);
comment on table public.support_message_log is
  'Who was shown, closed or reopened a message from public.feedback, and when. Append only, server only, no words.';
create index support_message_log_message on public.support_message_log (feedback_id, created_at);

alter table public.support_message_log enable row level security;
alter table public.support_message_log force row level security;
revoke all on table public.support_message_log from public, anon, authenticated, service_role;
grant select, insert (feedback_id, actor, action) on table public.support_message_log to service_role;

-- A case that an email has answered needs nobody any more.
create function public._support_case_answered() returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  update public.feedback f set closed_at = now() where f.id = new.feedback_id and f.closed_at is null;
  return null;
end $$;
revoke all on function public._support_case_answered() from public, anon, authenticated;
create trigger support_case_answered after update of status on public.support_cases
  for each row when (new.status = 'resolved' and old.status <> 'resolved') execute function public._support_case_answered();
update public.feedback f set closed_at = c.updated_at
  from public.support_cases c where c.feedback_id = f.id and c.status = 'resolved';

-- Closes a message or opens it again. False when there is no such message. Of two reviewers who close it at
-- the same time, the first one stays on record.
create function public.support_close_message(p_reviewer uuid, p_message uuid, p_closed boolean) returns boolean
  language plpgsql security invoker set search_path = '' as $$
declare
  v_case public.support_cases;
  v_message public.feedback;
begin
  -- The same order of locks as in support_settle_reply: the case first.
  select * into v_case from public.support_cases c where c.feedback_id = p_message for update;
  select * into v_message from public.feedback f where f.id = p_message for update;
  if not found then return false; end if;
  if (v_message.closed_at is not null) = p_closed then return true; end if;

  update public.feedback f set closed_at = case when p_closed then now() end, closed_by = case when p_closed then p_reviewer end
   where f.id = p_message;
  -- Opened again, a case may get a template only when it could before and no reply was ever started for it.
  -- Everything else waits for a person.
  update public.support_cases c set status = case when p_closed then 'resolved'
      when v_case.category in ('restricted', 'unknown') or v_case.priority = 'urgent'
        or exists (select 1 from public.support_replies r where r.case_id = v_case.id) then 'escalated'
      else 'open' end
   where c.id = v_case.id;
  insert into public.support_message_log (feedback_id, actor, action)
    values (p_message, p_reviewer, case when p_closed then 'closed' else 'reopened' end);
  return true;
end $$;
comment on function public.support_close_message(uuid, uuid, boolean) is
  'Closes or reopens one message with its case and writes who did it. Service role only; lib/server/support/inbox.ts.';
revoke all on function public.support_close_message(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.support_close_message(uuid, uuid, boolean) to service_role;
