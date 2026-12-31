-- Community reports: the text of what was reported, as it was at that moment. Its author can change it before anyone looks.
--
--   * `social.report_texts`: one copy for each report. It goes with the report, and it goes with the account of its author.
--     A review that finds nothing wrong deletes it too.
--
-- Live-safe: one new table, nothing that exists changes. Safe to re-run.
-- The table is `service_role` only: RLS enabled and forced, no client policies. The server shows it to the named reviewers.
-- Deploy order: apply BEFORE merging the app code that reads this table (without it, reports are taken but hold no text, and the
-- screen of the reviewers answers 503).
-- Down: supabase/migrations/down/20270210090000_social_report_texts.down.sql.

set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists social.report_texts (
  report_id uuid primary key references social.moderation_reports(id) on delete cascade,
  author_profile_id uuid not null references social.profiles(public_profile_id) on delete cascade,
  target_id uuid not null,
  body text not null check (char_length(body) between 1 and 60000),
  created_at timestamptz not null
);
comment on table social.report_texts is
  'What a reported thing said when it was reported. Accessed exclusively via service_role; denied to anon and authenticated.';
comment on column social.report_texts.created_at is 'The time of the report.';

create index if not exists social_report_texts_target_idx on social.report_texts (target_id, created_at desc);
create index if not exists social_report_texts_author_idx on social.report_texts (author_profile_id);

alter table social.report_texts enable row level security;
alter table social.report_texts force row level security;

revoke all on table social.report_texts from public, anon, authenticated;
grant select, insert, update, delete on table social.report_texts to service_role;
