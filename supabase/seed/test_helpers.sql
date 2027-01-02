-- TEST-ONLY helpers. Applied by scripts/db-branch.sh to a preview branch, never to production.
-- [db.seed] enabled = false in config.toml keeps `supabase db reset --linked` from installing them.

-- `supabase db reset --db-url` recreates public tables as the branch database
-- owner but does not reproduce Supabase's hosted default privileges. Restore
-- the production-equivalent service-role boundary before integration tests use
-- their admin client; without this, normal reads and writes fail with 42501.
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
-- Functions get the same treatment: a function created with an explicit
-- `revoke execute ... from public, anon` (e.g. a check-constraint helper) keeps execute for its
-- owner only on a reset branch, not the service_role default a hosted project grants at create
-- time. Without this, admin-client inserts/updates that invoke such a function fail with
-- "permission denied for function ..." (42501).
grant execute on all functions in schema public to service_role;
-- The grant above would hand service_role update and delete on the immutable coach Undo
-- receipts; production grants it select and insert only (20261216090000).
do $$
begin
  if to_regclass('public.coach_action_receipts') is not null then
    revoke update, delete, truncate on table public.coach_action_receipts from service_role;
  end if;
  -- Phase 18 W6 (20261219090000): production gives service_role select, delete and a
  -- column-level insert that leaves out created_at (so no API role can back-date it and keep a
  -- far-future event past the 180-day purge). A table-level insert would cover every column.
  if to_regclass('public.food_signal_events') is not null then
    revoke all on table public.food_signal_events from service_role;
    grant select, delete on table public.food_signal_events to service_role;
    grant insert (id, user_id, client_event_id, slate_id, at, local_date, surface, kind, occasion,
                  chosen_key, offered_keys, ranking_version)
      on table public.food_signal_events to service_role;
  end if;
  -- 20270109090100: the AI-spend internal helpers are callable only from inside the
  -- security-definer spend RPCs. Production revokes them from service_role too.
  if to_regprocedure('public._ai_spend_lock()') is not null then
    revoke all on function public._ai_spend_lock() from service_role;
  end if;
  if to_regprocedure('public._ai_spend_reconcile(uuid, timestamptz)') is not null then
    revoke all on function public._ai_spend_reconcile(uuid, timestamptz) from service_role;
  end if;
  if to_regprocedure('public._ai_spend_reconcile(uuid)') is not null then
    revoke all on function public._ai_spend_reconcile(uuid) from service_role;
  end if;
  -- 20270201090000: production lets service_role delete only the billing rows that go with an
  -- account, and truncate none.
  if to_regclass('public.billing_customers') is not null then
    revoke all on table public.billing_customers, public.billing_events, public.billing_subscriptions,
      public.billing_transactions, public.billing_reconciliation, public.billing_checkouts,
      public.billing_entitlements from service_role;
    grant select, insert, update on table public.billing_customers, public.billing_events,
      public.billing_subscriptions, public.billing_transactions, public.billing_reconciliation to service_role;
    grant select, insert, update, delete on table public.billing_checkouts, public.billing_entitlements to service_role;
  end if;
  -- Support cases: the database alone writes the id, the revision and the times.
  if to_regclass('public.support_cases') is not null then
    revoke all on table public.support_cases from service_role;
    grant select, insert (feedback_id, category, status, priority), update (category, status, priority), delete
      on table public.support_cases to service_role;
  end if;
  if to_regclass('public.support_replies') is not null then
    revoke all on table public.support_replies from service_role;
    grant select, insert, update, delete on table public.support_replies to service_role;
  end if;
  -- 20270222090000: who read a message stays on record.
  if to_regclass('public.support_message_log') is not null then
    revoke all on table public.support_message_log from service_role;
    grant select, insert (feedback_id, actor, action) on table public.support_message_log to service_role;
  end if;
  if to_regclass('public.billing_refund_requests') is not null then
    revoke all on table public.billing_refund_requests from service_role;
    grant select, insert, delete on table public.billing_refund_requests to service_role;
  end if;
  -- 20270201090100: the same for email.
  if to_regclass('public.email_deliveries') is not null then
    revoke all on table public.email_deliveries, public.email_suppressions from service_role;
    grant select, insert, update on table public.email_deliveries, public.email_suppressions to service_role;
    grant delete on table public.email_deliveries to service_role;
  end if;
  -- 20270201090500: production lets service_role make and end household rows, never change one, and
  -- only read the log.
  if to_regclass('public.households') is not null then
    revoke all on table public.households, public.household_members, public.household_invitations,
      public.household_grants, public.household_grant_log from service_role;
    grant select on table public.household_grant_log to service_role;
    grant select, insert, delete on table public.households, public.household_members,
      public.household_invitations, public.household_grants to service_role;
    revoke all on function public._household_grant_log(), public._household_lock() from service_role;
  end if;
  -- 20270210093000: the same for the people on a shopping list and the links to it.
  if to_regclass('public.shopping_list_people') is not null then
    revoke all on table public.shopping_list_people, public.shopping_list_links from service_role;
    grant select, insert, delete on table public.shopping_list_people, public.shopping_list_links to service_role;
  end if;
  if exists (select 1 from pg_namespace where nspname = 'social') then
    grant usage on schema social to service_role;
    grant select, insert, update, delete on all tables in schema social to service_role;
    grant execute on all functions in schema social to service_role;
  end if;
end $$;

-- Raw catalog read for tests/rls/security-invoker.test.ts. PostgREST cannot reach pg_class.
create or replace function test_view_options()
  returns table (view_name text, options text[])
  language sql stable security definer set search_path = public, pg_catalog as $$
  select c.relname::text, coalesce(c.reloptions, '{}'::text[])
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'v'; $$;
revoke execute on function test_view_options() from public, anon, authenticated;
grant execute on function test_view_options() to service_role;

-- Clear one user's rows between tests, children first.
create or replace function test_reset_user(p_user_id uuid) returns void
  language plpgsql security definer set search_path = public as $$
declare
  t text;
begin
  -- Clear JADAS social profile first (cascades circle_members, profile_badges, posts,
  -- follows, post_reactions, comments, blocks, conversation_members, messages, feed_events).
  if to_regclass('social.activity_shares') is not null then
    execute 'delete from social.activity_shares where owner_id = $1 or viewer_id = $1' using p_user_id;
  end if;
  if to_regclass('social.coach_links') is not null then
    execute 'delete from social.coach_notes where coach_id = $1' using p_user_id;
    execute 'delete from social.coach_links where coach_id = $1 or client_id = $1' using p_user_id;
  end if;
  if to_regclass('social.chef_partners') is not null then
    execute 'delete from social.chef_reports where user_id = $1' using p_user_id;
    execute 'delete from social.chef_leads where user_id = $1' using p_user_id;
    execute 'delete from social.chef_partners where user_id = $1' using p_user_id;
  end if;
  if to_regclass('social.profiles') is not null then
    execute 'delete from social.profiles where user_id = $1' using p_user_id;
  end if;
  -- The account's own household goes with its members, invitations and grants.
  if to_regclass('public.households') is not null then
    execute 'delete from public.households where organizer_id = $1' using p_user_id;
  end if;
  -- The guests on the account's own shopping lists, and its open link.
  if to_regclass('public.shopping_list_people') is not null then
    execute 'delete from public.shopping_list_people where owner_id = $1' using p_user_id;
    execute 'delete from public.shopping_list_links where owner_id = $1' using p_user_id;
  end if;
  -- Every other user-owned table (W075). Guarded, so a branch that predates a table still
  -- resets; children go before their parents (a selection's target FK has no cascade), and
  -- tests/migrations/test-reset-user-coverage.test.ts fails when a table with a user_id column
  -- in tests/tenancy/table-ops.json is missing from these lists. `user_stores` goes before
  -- `user_store_tombstones`: its delete trigger writes a tombstone, which the next delete clears.
  foreach t in array array[
    'recipe_plan_selections', 'recipe_plan_previews', 'recipe_consumed_undo_requests',
    'recipe_consumed_slot_state', 'recipe_consumed_requests',
    'shopping_handoff_sessions', 'shopping_saved_areas',
    'shopping_purchase_window_edits', 'shopping_purchase_windows', 'shopping_lines',
    'shopping_pantry', 'shopping_periods', 'shopping_list_people',
    'care_points_ledger', 'care_inventory', 'care_equipped', 'care_purchase_receipts',
    'care_accolades', 'care_messages',
    'coach_memories', 'coach_memory_settings',
    'taste_chip_holds', 'taste_chip_receipts', 'taste_dislike_removals',
    'food_signal_events', 'onboarding_events', 'coach_intent_events', 'client_timings', 'feedback',
    'favorites_catalog_recipes', 'food_allergen_evidence', 'food_facets',
    'food_membership_ops', 'food_membership_revisions', 'food_note_authority',
    'food_world_condition_confirmations', 'user_allergen_checks', 'user_dietary_profiles',
    'ai_spend_reservations', 'ai_spend_user_days', 'job_runs', 'media_objects', 'oauth_states', 'calendar_connections', 'calendar_feeds',
    'voice_ears', 'sync_op_receipts', 'capture_attempts', 'user_aisle_overrides',
    'user_price_quotes', 'user_stores', 'user_store_tombstones',
    'training_import_link_requests', 'training_import_links', 'training_routines', 'training_plans', 'health_routines', 'workout_tracks',
    'health_workouts', 'training_sessions', 'reminders', 'notification_devices', 'manual_sleep_logs', 'dynamic_nutrition_preferences', 'agent_connectors',
    'social_metric_consents', 'social_accounts', 'billing_checkouts', 'billing_entitlements',
    'campaign_signups',
    'email_deliveries',
    'partner_referrals', 'billing_refund_requests',
    'household_members'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('delete from %I where user_id = $1', t) using p_user_id;
    end if;
  end loop;
  -- After the memberships: their end is what writes the last rows.
  if to_regclass('public.household_grant_log') is not null then
    execute 'delete from public.household_grant_log where owner_id = $1' using p_user_id;
  end if;
  delete from change_log     where user_id = p_user_id;
  delete from change_seq     where user_id = p_user_id;
  delete from duplicate_groups where user_id = p_user_id;
  delete from log_entries    where user_id = p_user_id;
  delete from water_log      where user_id = p_user_id;
  delete from plan_days      where user_id = p_user_id;
  delete from gut_log        where user_id = p_user_id;
  delete from user_settings  where user_id = p_user_id;
  delete from user_food_prefs where user_id = p_user_id;
  delete from recipes        where user_id = p_user_id;   -- cascades to recipe_revisions, recipe_items
  delete from favorites_meals where user_id = p_user_id;  -- cascades to favorites_meal_items
  delete from favorites_recipes where user_id = p_user_id;
  delete from favorites_foods where user_id = p_user_id;
  -- Coach Undo records and receipts (receipts are immutable to every client role; the owner
  -- deletes them here as the account cascade would).
  if to_regclass('public.coach_action_receipts') is not null then
    execute 'delete from coach_action_receipts where user_id = $1' using p_user_id;
  end if;
  delete from coach_action_undos where user_id = p_user_id;
  delete from coach_threads  where user_id = p_user_id;   -- cascades to coach_messages
  delete from user_foods     where user_id = p_user_id;   -- cascades to food_refs
  delete from health_samples where user_id = p_user_id;
  delete from ingest_events  where user_id = p_user_id;
  delete from health_sources where user_id = p_user_id;
  delete from api_tokens     where user_id = p_user_id;
  delete from target_proposals where user_id = p_user_id;
  delete from expenditure_estimates where user_id = p_user_id;
  delete from target_profiles where user_id = p_user_id;
  delete from constraint_profiles where user_id = p_user_id;
  delete from ai_calls       where user_id = p_user_id;
  -- Deleting the rows above can bump these clocks; remove the final rows last.
  foreach t in array array['recipe_plan_state', 'account_rules_clock'] loop
    if to_regclass('public.' || t) is not null then
      execute format('delete from %I where user_id = $1', t) using p_user_id;
    end if;
  end loop;
end; $$;
revoke execute on function test_reset_user(uuid) from public, anon, authenticated;
grant execute on function test_reset_user(uuid) to service_role;

-- Raw grant read for tests/health/migration-ingest.test.ts. information_schema is not exposed
-- through PostgREST, so the test asserts grant shape through this helper.
create or replace function test_table_grants(p_tables text[])
  returns table (table_name text, privilege_type text)
  language sql stable security definer set search_path = public, pg_catalog as $$
  select g.table_name::text, g.privilege_type::text
    from information_schema.role_table_grants g
   where g.table_schema = 'public'
     and g.table_name = any(p_tables)
     and g.grantee = 'authenticated'; $$;
revoke execute on function test_table_grants(text[]) from public, anon, authenticated;
grant execute on function test_table_grants(text[]) to service_role;
