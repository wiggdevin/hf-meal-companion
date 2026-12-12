-- Lane 4: `dynamic_nutrition_preferences`, one row per account: whether Liquid Dynamic Nutrition
-- is on, its mode and whether the 7-day rebalance applies. Off by default (`enabled = false`; no
-- row reads as off). The overlay it switches on never writes target_profiles or the phone's
-- target cache: the server target revision stays the only baseline
-- (lib/nutrition/liquid-dynamic.ts, lib/server/dynamic-nutrition.ts).
--
-- RLS: the owner may select, insert and update their own row. No delete grant.
--
-- Live-safe: one new, empty table. Must reach production before the code that reads it merges;
-- until then /api/nutrition/dynamic answers with the overlay off.
-- Down: supabase/migrations/down/20270113090500_dynamic_nutrition_preferences.down.sql.
set local lock_timeout = '3s';
set local statement_timeout = '30s';

create table if not exists public.dynamic_nutrition_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  mode text not null default 'balanced' check (mode in ('gentle', 'balanced', 'performance')),
  weekly_rebalance boolean not null default true,
  policy_version text not null default 'liquid-1' check (char_length(policy_version) between 1 and 40),
  updated_at timestamptz not null default now()
);
comment on table public.dynamic_nutrition_preferences is
  'Lane 4: the Liquid Dynamic Nutrition opt-in. Owner select/insert/update. Never a target authority.';

alter table public.dynamic_nutrition_preferences enable row level security;
drop policy if exists dynamic_nutrition_preferences_owner_read on public.dynamic_nutrition_preferences;
create policy dynamic_nutrition_preferences_owner_read on public.dynamic_nutrition_preferences
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists dynamic_nutrition_preferences_owner_insert on public.dynamic_nutrition_preferences;
create policy dynamic_nutrition_preferences_owner_insert on public.dynamic_nutrition_preferences
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists dynamic_nutrition_preferences_owner_update on public.dynamic_nutrition_preferences;
create policy dynamic_nutrition_preferences_owner_update on public.dynamic_nutrition_preferences
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on table public.dynamic_nutrition_preferences from public, anon, authenticated;
grant select, insert, update on table public.dynamic_nutrition_preferences to authenticated;
