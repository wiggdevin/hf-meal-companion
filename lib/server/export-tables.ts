/**
 * What "Download all my data" reads besides the kinds in lib/server/export.ts, and what it leaves out and why.
 * tests/export/all.test.ts fails until a new table with account data stands in one of the two lists.
 * Name the columns one by one: no secret, no notification address and no id of another person may be among them.
 */
export type ExportTable = {
  name: string; table: string; cols: string; key: string; owner: string; live?: string; page?: number;
  /** Set for a table that only the server may read. Its `owner` filter is then the only thing that keeps accounts apart. */
  schema?: "public" | "social";
  /** The owner column holds the Community profile of the account, not its user id. */
  member?: true;
};
const own = (name: string, table: string, cols: string, key = "id", more: Partial<ExportTable> = {}): ExportTable =>
  ({ name, table, cols, key, owner: "user_id", ...more });
const social = (name: string, table: string, cols: string, key: string, owner: string, more: Partial<ExportTable> = {}) =>
  own(name, table, cols, key, { owner, schema: "social", ...more });
const member = (name: string, table: string, cols: string, key: string, owner: string) =>
  social(name, table, cols, key, owner, { member: true });
const LIVE = { live: "deleted_at" };

export const EXPORT_TABLES: readonly ExportTable[] = [
  own("Settings", "user_settings", "first_opened_at, onboarded_at, time_zone, country_code, height_unit, weight_unit, weight_kg, "
    + "activity_level, goal, goal_rate_bp_week, training_weekdays, meals_per_day, slot_times, shift_minutes, training_kcal, rest_kcal, "
    + "protein_g, protein_locked, water_goal_cups, water_goal_cups_training, water_goal_cups_rest, diet_prefs, cuisines, food_world, "
    + "mascot, companions_hidden, changed_at", "user_id"),
  own("Targets", "target_profiles", "effective_from, rev, authored_by, mode, kcal_train, kcal_rest, protein_g, carb_g, fat_g, "
    + "training_macros, rest_macros, kcal_min, protein_g_min, carb_g_min, fat_g_min, pin_training_kcal, pin_rest_kcal, pin_protein_g, "
    + "goal_rate_bp_week, input_weight_kg, input_training_weekdays, input_activity_level, input_goal, formula_name, bmr_kcal, "
    + "bmr_method, initial_tdee_kcal, notes", "rev,id"),
  own("Suggested target changes", "target_proposals", "week_start, proposed, status, created_at, decided_at", "created_at,id"),
  own("Energy use estimates", "expenditure_estimates", "local_date, tdee_kcal, tdee_low_kcal, tdee_high_kcal, weight_trend_kg, "
    + "intake_avg_kcal, confidence, status, reason", "local_date,id"),
  own("Weekly balance setting", "dynamic_nutrition_preferences", "enabled, mode, weekly_rebalance, updated_at", "user_id"),
  own("Food rules", "constraint_profiles", "conditions, avoid_allergens, avoid_food_ref_ids, banned_categories, custom_rules, notes, "
    + "rule_reviewed_at, updated_at", "user_id"),
  own("Diets and conditions", "user_dietary_profiles", "profile_id, source, rules, options, notes, confirmed_at, created_at", "profile_id"),
  own("Answers about conditions", "food_world_condition_confirmations", "condition_key, choice, confirmed_at", "condition_key"),
  own("Allergy checks on products", "user_allergen_checks", "food_key, allergen, checked_at", "food_key,allergen"),
  own("Favored and avoided foods", "user_food_prefs", "food_ref_id, status, role, no_cook, note, updated_at", "food_ref_id"),
  own("Favored and avoided food names", "food_membership_revisions", "name_norm, status, note, updated_at", "name_norm"),
  own("Your own foods", "user_foods", "name, brand, kind, unit, per_unit, per_100g, ingredients_text, allergen_tags, note, created_at", "id", LIVE),
  own("Saved meals", "favorites_meals", "name, created_at, foods:favorites_meal_items(seq, food_ref_id, grams)", "id", LIVE),
  own("Saved recipes from the library", "favorites_catalog_recipes", "recipe:recipe_catalog(slug), created_at", "recipe_id", LIVE),
  own("Day plans", "plan_days", "local_date, day_type_override, floor_day, swaps, item_overrides, slot_notes, eaten_slots, day_complete_at", "local_date"),
  own("Planned recipes", "recipe_plan_selections", "local_date, slot_id, recipe_name, serving_fraction, prepared_on, storage_guidance, "
    + "ingredient_snapshot, nutrition_snapshot, accepted_at, superseded_at", "local_date,id"),
  own("Meal choices", "food_signal_events", "at, local_date, surface, occasion, kind, chosen_key, offered_keys", "created_at,id"),
  own("Workouts", "health_workouts", "id, title, modality, start_time, end_time, tz, active_kcal, distance_m, avg_hr_bpm, rpe, notes",
    "start_time,id", LIVE),
  own("Train sessions", "training_sessions", "id, title, kind, origin, status, started_at, ended_at, tz, sets, rest, pauses, rpe, "
    + "active_kcal, distance_m, notes", "started_at,id", { page: 200 }),
  own("Workouts that belong to a session", "training_import_links", "session_id, workout_id, status", "session_id,workout_id"),
  own("Routines", "training_routines", "name, exercises, created_at, updated_at"),
  own("Private routine", "health_routines", "snapshot, rev, updated_at", "user_id", { page: 1 }),
  own("Training plan", "training_plans", "program, week, created_at, updated_at", "user_id"),
  own("GPS routes", "workout_tracks", "workout_id, source, start_time, track", "workout_id", { page: 10 }),
  own("Sleep you entered", "manual_sleep_logs", "local_date, start_time, end_time, duration_minutes, quality, notes", "local_date,id", LIVE),
  own("Digestion notes", "gut_log", "local_date, state, note", "local_date,id", LIVE),
  own("Names of logged meals", "log_entries", "id, local_date, slot, title, occasion, method", "local_date,id", LIVE),
  own("Weight", "weigh_ins", "local_date, start_time, value, unit, source_kind", "start_time,id"),
  own("Health connections", "health_sources", "kind, device_label, created_at, revoked_at"),
  own("Shopping lists", "shopping_periods", "id, title, start_date, end_date, people, meal_people, meal_coverage, mode, price_mode, "
    + "effort, max_active_minutes, variety, budget_amount, currency", "start_date,id", LIVE),
  own("Shopping list items", "shopping_lines", "id, period_id, name, category, origin, need_grams, confirmed_stock_grams, buy_grams, "
    + "package_grams, pinned, checked, note", "period_id,id", LIVE),
  own("Shopping dates", "shopping_purchase_windows", "line_id, window_start_date, window_end_date, need_grams, buy_grams, checked, note", "id", LIVE),
  own("Lists sent to a store", "shopping_handoff_sessions", "period_id, retailer_key, channel, matched_count, uncovered_count, created_at"),
  own("Kitchen", "shopping_pantry", "name, confirmed_grams, confirmed_at, source", "id", LIVE),
  own("Stores", "user_stores", "name, lat, lon, aisle_order, created_at", "place_id"),
  own("Aisles you changed", "user_aisle_overrides", "name_key, section, updated_at", "name_key"),
  own("Prices you saved", "user_price_quotes", "name, store_name, basis, amount, quantity, unit, currency, source, shared, observed_at", "id", LIVE),
  own("Saved areas", "shopping_saved_areas", "kind, label, query, lat, lng, created_at"),
  own("Coach chats", "coach_threads", "id, title, kind, summary, created_at, last_message_at", "created_at,id", LIVE),
  own("Coach messages", "coach_messages", "thread_id, role, content, created_at, chat:coach_threads!inner(title)", "created_at,id",
    { live: "chat.deleted_at" }),
  own("What the coach remembers", "coach_memories", "topic, body, basis, dismissed, learned_at"),
  own("Coach memory setting", "coach_memory_settings", "learning, updated_at", "user_id"),
  own("Reminders", "reminders", "body, at_time, on_date, on_days, time_zone, last_at, created_at"),
  own("AI connections", "agent_connectors", "label, kind, transport, model, allowed_data, enabled, created_at"),
  own("Access keys", "api_tokens", "label, scopes, created_at, last_used_at, expires_at, revoked_at"),
  own("Care points", "care_points_ledger", "local_date, kind, delta, status, created_at", "created_at,id"),
  own("Care items", "care_inventory", "item_id, acquired_at", "item_id"),
  own("Care items in use", "care_equipped", "equipped, updated_at", "user_id"),
  own("Accolades", "care_accolades", "key, version, earned_at, evidence", "key,version"),
  own("Care messages", "care_messages", "type, payload, created_at, read_at", "created_at,id"),
  own("Photos and recordings, without the files", "media_objects", "kind, bytes, created_at", "path", LIVE),
  own("Feedback you sent", "feedback", "message, screen, created_at", "created_at,id", { schema: "public" }),
  own("Community sign-up", "social_accounts", "tribe, social_opted_in, adult_verified, adult_birth_date, adult_verified_at", "user_id"),
  own("Community sharing choices", "social_metric_consents", "metric, enabled, enabled_at, revoked_at", "metric"),
  social("Community profile", "profiles", "handle, display_name, bio, tribe, city, is_active, created_at", "user_id", "user_id"),
  member("Community posts", "posts", "kind, caption, tribe, city, tags, recipe_payload, workout, meal_cost_cents, status, created_at",
    "created_at,id", "author_profile_id"),
  member("Community comments you wrote", "comments", "body, status, created_at", "created_at,id", "author_profile_id"),
  member("Community messages you sent", "messages", "body, created_at", "created_at,id", "sender_profile_id"),
  member("Community message settings", "dm_preferences", "allow_dms_from", "profile_id", "profile_id"),
  member("Community badges", "profile_badges", "metric, label, display_value, window_label, as_of", "metric", "public_profile_id"),
  member("Community circles you joined", "circle_members", "circle:circles(name), joined_at", "circle_id", "public_profile_id"),
  member("Clubs you joined", "club_members", "club:clubs(name), role, joined_at", "club_id", "profile_id"),
  member("Clubs you started", "clubs", "name, description, focus, is_active, created_at", "id", "creator_profile_id"),
  member("Club events you planned", "club_events", "club:clubs(name), title, place, note, starts_at, time_zone, cancelled_at, created_at", "id", "created_by"),
  member("Club events you go to", "club_event_guests", "event:club_events(title, starts_at, time_zone), joined_at", "event_id", "profile_id"),
  member("Challenges you joined", "challenge_participants", "challenge:challenges(title), joined_at", "challenge_id", "profile_id"),
  member("Challenges you started", "challenges", "title, summary, metric_kind, starts_on, ends_on, created_at", "id", "created_by"),
  member("Community reports you sent", "moderation_reports", "target_kind, reason, detail, status, created_at", "created_at,id", "reporter_profile_id"),
  social("Voice notes you made as a coach, without the sound", "coach_notes", "day, title, seconds, words, items, created_at",
    "created_at,id", "coach_id", LIVE),
  social("Chef application", "chef_partners", "status, listing, details, away, note, terms, terms_at, submitted_at, created_at, "
    + "checks:chef_partner_checks(kind, state, issuer, reference, expires_on, place)", "id", "user_id"),
  social("Chef reports you sent", "chef_reports", "kind, detail, created_at", "created_at,id", "user_id"),
  // Last, because a phone or a ring can send hundreds of thousands: when time runs out, only this part and the daily body data are cut.
  own("Health readings", "health_samples", "type, value, unit, start_time, end_time, tz, device_label", "start_time,id"),
];
/** In the file inside another part: read by a kind of lib/server/export.ts, or as a list within a row above. */
export const EXPORTED_WITHIN = ["log_items", "water_log", "recipes", "recipe_revisions", "recipe_items", "favorites_foods", "favorites_recipes",
  "favorites_meal_items", "social.chef_partner_checks"] as const;

/** For the person, at the top of the file. */
export const NOT_IN_THE_FILE = [
  "The photo, video and sound files themselves.",
  "The vitamins and minerals of each food you logged. Calories, protein, carbs, fat and fiber are in it.",
  "Things you deleted.",
  "What other people wrote, and who they are. So follows, likes, blocks, shared activities, coaching links, households and the people you share a shopping list with are not listed.",
  "Passwords, keys and the addresses that notifications go to.",
  "Membership payments. You find them where you manage your membership.",
  "Technical records, such as sync history, undo steps and speed measurements.",
] as const;

const SECRET = "a secret, or an address that works for one phone only";
const PAYMENT = "membership payments: the person sees them where the membership is managed";
const PEOPLE = "names or points at other people";
const SYNC = "sync and repeat bookkeeping: what it is about is in the file";
const UNDO = "the state behind an undo: the result is in the file";
const TECHNICAL = "a technical record without words of the person";
export const LEFT_OUT: Readonly<Record<string, string>> = {
  calendar_connections: SECRET, calendar_feeds: SECRET, notification_devices: SECRET, oauth_states: SECRET,
  billing_customers: PAYMENT, billing_checkouts: PAYMENT, billing_subscriptions: PAYMENT, billing_transactions: PAYMENT,
  billing_entitlements: PAYMENT, billing_refund_requests: PAYMENT,
  households: PEOPLE, household_members: PEOPLE, household_grants: PEOPLE, household_grant_log: PEOPLE, household_invitations: PEOPLE,
  shopping_list_people: PEOPLE, shopping_list_links: SECRET,
  account_rules_clock: SYNC, change_log: SYNC, change_seq: SYNC, sync_op_receipts: SYNC, ingest_events: SYNC, capture_attempts: SYNC,
  food_membership_ops: SYNC, food_note_authority: SYNC, food_refs: SYNC, user_store_tombstones: SYNC, training_import_link_requests: SYNC,
  shopping_purchase_window_edits: SYNC, duplicate_groups: SYNC, duplicate_group_members: SYNC, recipe_plan_state: SYNC,
  recipe_plan_previews: SYNC, recipe_consumed_requests: SYNC, care_purchase_receipts: SYNC,
  recipe_consumed_slot_state: UNDO, recipe_consumed_undo_requests: UNDO, coach_action_receipts: UNDO, coach_action_undos: UNDO,
  taste_chip_receipts: UNDO, taste_chip_holds: UNDO, taste_dislike_removals: UNDO,
  ai_calls: TECHNICAL, ai_spend_reservations: TECHNICAL, ai_spend_user_days: TECHNICAL, client_timings: TECHNICAL,
  coach_intent_events: TECHNICAL, onboarding_events: TECHNICAL, job_runs: TECHNICAL, email_deliveries: TECHNICAL,
  campaign_signups: TECHNICAL, partner_referrals: TECHNICAL,
  food_allergen_evidence: "worked out from the ingredients of the person's own foods, which are in the file",
  food_facets: "worked out by a model from the names of the person's own foods, which are in the file",
  support_cases: "how a message was sorted: the message is under Feedback you sent",
  support_replies: "which ready-made answer was mailed: the person has the mail",
  support_message_log: "which of the reviewers read a message and when: the message is under Feedback you sent",
  "social.follows": PEOPLE, "social.blocks": PEOPLE, "social.post_reactions": PEOPLE, "social.feed_events": PEOPLE,
  "social.conversations": PEOPLE, "social.conversation_members": PEOPLE, "social.activity_shares": PEOPLE,
  "social.coach_links": PEOPLE, "social.coach_note_plays": PEOPLE, "social.chef_leads": PEOPLE,
  "social.circles": "shared by everyone, without account data",
  "social.chef_partner_events": "what the review team did, and who of them",
  "social.moderation_audit": "scores of the automatic check, without an account",
  "social.report_texts": "a copy of what was reported: its author would learn that someone reported them",
};
