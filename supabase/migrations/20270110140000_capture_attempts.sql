-- Audit 2026-12-08 L4-1, as reworked in the review of PR #297: one capture attempt per input.
--
-- Before this, the capture repeat guard (lib/server/capture.ts) refused any repeat of an input
-- that had an `ok` ai_calls row in the last ten minutes. A capture whose model answered but whose
-- draft was never built (a later step failed) locked that input out for ten minutes, and two
-- submissions at the same moment both paid, since neither had an ai_calls row yet.
--
--   * capture_attempts: one row per (account, capture purpose, input hash). `pending` while a
--     capture runs (the claim); `ready` with the built draft once it exists, kept ten minutes.
--   * capture_attempt_claim: ONE statement claims the input. Returns claimed = true (run it),
--     or the row that holds it: `ready` with its draft (the server returns that same draft, no
--     model call) or `pending` (a capture of this input is still running: 409). A pending claim
--     older than 90 s (past the 60 s maxDuration of every route that proposes) is taken over, so
--     a stopped function frees the input. Each call first deletes every account's rows older than
--     ten minutes, so a draft is never replayed after ten minutes. No job sweeps the table: a row
--     stays until the next capture by any account (or the account's deletion).
--   * The server releases its claim (deletes the row it holds, by claim_id) when the capture
--     fails before a draft exists, and stores the draft by claim_id, so a request whose stale
--     claim was taken over cannot touch the new holder's row.
--   * A commit of the draft (POST /api/log/commit) marks the row `saved` with its entry_id and
--     drops the draft. A repeat of the input then gets 409 again, as before this guard, and a
--     second commit of the same draft_id returns that entry instead of writing a second one.
--   * The draft is health data (foods and allergen verdicts): service_role only, as
--     ai_spend_reservations. RLS forced with no policy, client grants revoked, EXECUTE revoked from
--     public, anon and authenticated. The user_id key cascades on account delete.
--
-- Live-safe: a new, empty table and a new function; nothing existing changes. Until it is
-- applied the claim call errors and the server runs every capture unguarded (it fails open).
-- Down: supabase/migrations/down/20270110140000_capture_attempts.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.capture_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  purpose text not null,
  input_hash text not null,
  claim_id uuid not null,
  state text not null check (state in ('pending', 'ready', 'saved')),
  draft jsonb,
  draft_id text,
  entry_id uuid,
  updated_at timestamptz not null default now(),
  primary key (user_id, purpose, input_hash),
  check ((state = 'ready') = (draft is not null)),
  check ((state = 'saved') = (entry_id is not null)),
  check (state = 'pending' or draft_id is not null)
);
comment on table public.capture_attempts is
  'One capture per input for ten minutes (audit L4-1): the running claim, the built draft, then the entry it was saved as. Written only by lib/server/capture-claim.ts and capture_attempt_claim.';
create index if not exists capture_attempts_updated_at on public.capture_attempts (updated_at);

alter table public.capture_attempts enable row level security;
alter table public.capture_attempts force row level security;
revoke all on table public.capture_attempts from public, anon, authenticated;
grant select, insert, update, delete on table public.capture_attempts to service_role;

create or replace function public.capture_attempt_claim(
  p_user_id uuid, p_purpose text, p_input_hash text, p_claim_id uuid
) returns table (claimed boolean, state text, draft jsonb)
  language plpgsql security definer set search_path = '' as $$
begin
  delete from public.capture_attempts a where a.updated_at < now() - interval '10 minutes';
  insert into public.capture_attempts as a (user_id, purpose, input_hash, claim_id, state, draft, updated_at)
  values (p_user_id, p_purpose, p_input_hash, p_claim_id, 'pending', null, now())
  on conflict (user_id, purpose, input_hash) do update
    set claim_id = excluded.claim_id, state = 'pending', draft = null, updated_at = now()
    where a.state = 'pending' and a.updated_at < now() - interval '90 seconds';
  if found then
    return query select true, 'pending'::text, null::jsonb;
    return;
  end if;
  return query select false, a.state, a.draft from public.capture_attempts a
    where a.user_id = p_user_id and a.purpose = p_purpose and a.input_hash = p_input_hash;
end $$;
comment on function public.capture_attempt_claim(uuid, text, text, uuid) is
  'Claims one capture input (audit L4-1): claimed = true, else the pending, ready or saved row that holds it.';
revoke all on function public.capture_attempt_claim(uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.capture_attempt_claim(uuid, text, text, uuid) to service_role;
