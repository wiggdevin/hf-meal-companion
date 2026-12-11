-- Phase 20 2a, migration B (docs/specs/phase-20-meal-shopping-assist-2a.md, D6): the FDA food
-- enforcement reports the daily job reads, for recall reports on list lines and pantry rows (S9).
--
--   * food_recalls: one row per FDA recall number. Shared public data, no account column. A
--     signed-in user may read it; only service_role writes (the cron route, app/api/cron/food-recalls).
--     `gtin14` holds the UPC/GTIN codes the parser read from the report text (lib/shopping/recall-match.ts),
--     each as 14 digits, empty when the text names none. `code_info` is the lot and date scope as
--     FDA printed it: a code names a product, never a lot, so the app shows it and never decides it.
--
-- Live-safe: one new, empty table; nothing existing changes. Until it is applied the recalls route
-- answers 503 and shows nothing, and the cron route fails without writing.
-- Must reach production before the code that calls it merges.
-- Down: supabase/migrations/down/20270112090100_food_recalls.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.food_recalls (
  recall_number text primary key check (char_length(recall_number) between 1 and 64),
  gtin14 text[] not null default '{}'
    check (array_to_string(gtin14, ',') ~ '^([0-9]{14}(,[0-9]{14})*)?$'),
  product_description text check (product_description is null or char_length(product_description) <= 20000),
  code_info text check (code_info is null or char_length(code_info) <= 20000),
  reason text check (reason is null or char_length(reason) <= 20000),
  classification text check (classification is null or char_length(classification) <= 64),
  status text check (status is null or char_length(status) <= 64),
  recalling_firm text check (recalling_firm is null or char_length(recalling_firm) <= 400),
  report_date date,
  fetched_at timestamptz not null default now()
);
comment on table public.food_recalls is
  'Phase 20 S9: FDA food enforcement reports (openFDA), refreshed daily by /api/cron/food-recalls. Shared; service_role writes.';
create index if not exists food_recalls_gtin14 on public.food_recalls using gin (gtin14);
create index if not exists food_recalls_report_date on public.food_recalls (report_date desc);

alter table public.food_recalls enable row level security;
create policy food_recalls_read on public.food_recalls for select to authenticated using (true);
revoke all on table public.food_recalls from public, anon, authenticated;
grant select on table public.food_recalls to authenticated;
grant select, insert, update, delete on table public.food_recalls to service_role;
