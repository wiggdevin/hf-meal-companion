-- Support cases: one row beside each message sent from "Send feedback" while membership is on.
-- Nothing writes a case until then, so applying this file changes nothing a person sees.
--
--   * The words stay in public.feedback. A case has no column for text, an account, an email or a
--     screen, only a category, a status and a priority from closed lists. Its owner is the owner of
--     the message (feedback_id), so the two can never disagree.
--   * support_receive writes the message and its case in ONE transaction: neither exists alone.
--   * revision and updated_at are the database's own (trigger): every change raises both, so an
--     answer approved for revision n cannot be sent once the case has moved on, and a reader that
--     follows updated_at sees every change. updated_at has milliseconds, as the reader's cursor has.
--   * Server only: RLS is forced with no policy; public, anon and authenticated hold no grant.
--     service_role cannot write id, feedback_id after the insert, revision or the times.
--   * Deleting the message or the account deletes the case.
--
-- Live-safe: a new, empty table and new functions; no existing table is altered.
-- Apply order: after 20270108090000_feedback.sql and BEFORE the code that carries it, even with
-- membership off: the nightly backup (lib/server/backup-tables.ts) reads this table and fails when
-- it is missing.
-- Down: supabase/migrations/down/20270201090200_support_cases.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table public.support_cases (
  id uuid primary key default gen_random_uuid(),
  feedback_id uuid not null unique references public.feedback(id) on delete cascade,
  revision integer not null default 1 check (revision between 1 and 1000000000),
  category text not null check (category in
    ('account_access', 'billing', 'cancellation', 'technical', 'restricted', 'unknown')),
  status text not null check (status in ('open', 'waiting', 'resolved', 'escalated')),
  priority text not null check (priority in ('normal', 'urgent')),
  created_at timestamptz(3) not null default clock_timestamp(),
  updated_at timestamptz(3) not null default clock_timestamp()
);
comment on table public.support_cases is
  'One support case per message in public.feedback, without its words. Only id, revision, category, status and priority may leave the server.';
create index support_cases_changed on public.support_cases (updated_at, id);

alter table public.support_cases enable row level security;
alter table public.support_cases force row level security;
revoke all on table public.support_cases from public, anon, authenticated, service_role;
grant select, insert (feedback_id, category, status, priority), update (category, status, priority), delete
  on table public.support_cases to service_role;

create function public._support_case_changed() returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  new.revision := old.revision + 1;
  new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 millisecond');
  return new;
end $$;
revoke all on function public._support_case_changed() from public, anon, authenticated;
create trigger support_case_changed before update on public.support_cases
  for each row execute function public._support_case_changed();

-- Stores one message and its case. What nobody may answer from a template waits for a person.
create function public.support_receive(
  p_user_id uuid, p_message text, p_screen text, p_app_build text, p_category text, p_priority text
) returns void
  language plpgsql security invoker set search_path = '' as $$
declare
  v_feedback uuid;
begin
  insert into public.feedback (user_id, message, screen, app_build)
  values (p_user_id, p_message, p_screen, p_app_build) returning id into v_feedback;
  insert into public.support_cases (feedback_id, category, status, priority)
  values (v_feedback, p_category,
    case when p_category in ('restricted', 'unknown') then 'escalated' else 'open' end, p_priority);
end $$;
comment on function public.support_receive(uuid, text, text, text, text, text) is
  'Stores a message and its support case in one transaction. Service role only; lib/server/support/intake.ts.';
revoke all on function public.support_receive(uuid, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.support_receive(uuid, text, text, text, text, text) to service_role;
