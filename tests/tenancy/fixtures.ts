import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { adminClient, ensureUser } from "../helpers/supabase";
import { seedPilotCatalog } from "@/lib/server/recipe-catalog-seed";

export type Row = Record<string, unknown>;
export type Fixture = { table: string; row: Row; match: Row; clear?: Row; touch: (actor: string) => Row };
type Builder = (owner: string) => Promise<Fixture>;
type Def = (table: string) => Builder;

const [admin, uid, hex] = [() => adminClient(), randomUUID, (b = 32) => `\\x${randomBytes(b).toString("hex")}`];
const [TS, TS12, TS41, nowIso] = ["2040-01-01T00:00:00Z", "2040-01-01T12:00:00Z", "2041-01-01T00:00:00Z", () => new Date().toISOString()];
// Test files share accounts, and many tables hold one row per account and day. Each file starts at a day of its own and counts up.
let dateSeq = randomInt(0, 1_000_000);
const nextDate = () => new Date(Date.UTC(2040, 0, 1) + (dateSeq += 1) * 86_400_000).toISOString().slice(0, 10);
const randSeq = () => randomInt(1_000_000, 2_000_000_000);
const mk = (table: string, match: Row, row: Row, touch: Row | ((a: string) => Row), clear?: Row): Fixture =>
  ({ table, row: { ...match, ...row }, match, ...(clear ? { clear } : {}), touch: typeof touch === "function" ? touch : () => touch });
const id = (row: Row | ((o: string) => Row | Promise<Row>), touch: Row | ((a: string) => Row), clear?: Row): Def =>
  (t) => async (o) => mk(t, { id: uid() }, { user_id: o, ...(typeof row === "function" ? await row(o) : row) }, touch, clear);
const own = (row: Row, touch: Row): Def => (t) => async (o) => mk(t, { user_id: o }, row, touch);
const key = (k: (o: string) => Row | Promise<Row>, row: Row | ((o: string) => Row | Promise<Row>), touch: Row): Def =>
  (t) => async (o) => mk(t, { user_id: o, ...(await k(o)) }, typeof row === "function" ? await row(o) : row, touch);
const raw = (fn: (t: string, o: string) => Fixture | Promise<Fixture>): Def => (t) => async (o) => fn(t, o);
const dated = (row: Row, touch: Row): Def => key(() => ({ local_date: nextDate() }), row, touch);
const ins = async (table: string, row: Row) => {
  const { error } = await admin().from(table).insert(row);
  if (error) throw new Error(`seed ${table}: ${error.message}`);
};
const userFood = async (o: string) => {
  const foodId = uid();
  await ins("user_foods", { id: foodId, user_id: o, name: "Tenancy food", kind: "custom" });
  return foodId;
};
const foodRef = async (o: string) => {
  const refId = uid();
  await ins("food_refs", { id: refId, kind: "user", user_food_id: await userFood(o) });
  return refId;
};
const par = async (table: string, o: string, extra: Row = {}) => {
  const f = await BUILDERS[table](o);
  await ins(table, { ...f.row, ...extra });
  return f.row.id as string;
};
/** The database alone writes the id of a case, so it has to be read back. */
const caseOf = async (o: string) => {
  const { data, error } = await admin().from("support_cases")
    .insert({ feedback_id: await par("feedback", o), category: "billing", status: "open", priority: "normal" }).select("id").single();
  if (error) throw new Error(`seed support_cases: ${error.message}`);
  return data.id as string;
};
let catCache: Promise<{ recipeId: string; revisionId: string }> | undefined;
const catalogRecipe = () => (catCache ??= (async () => {
  await seedPilotCatalog(admin());
  const { data, error } = await admin().from("recipe_catalog")
    .select("id,current_revision_id").eq("slug", "lentil-carrot-tomato-stew").single();
  if (error || !data?.current_revision_id) throw new Error(`seed catalog: ${error?.message}`);
  return { recipeId: data.id, revisionId: data.current_revision_id };
})());
const tasteRow = (o: string) => ({ user_id: o, action_id: uid(), source: "settings", requested_dislikes: ["t:soft"],
  requested_cuisines: [], added_dislikes: ["t:soft"], added_cuisines: [], present_dislikes: [], present_cuisines: [],
  capped_dislikes: [], capped_cuisines: [] });
const slotMark = (history_epoch: string, d: number) => ({ eaten_at: null, changed_at: `2041-01-0${d}T00:00:00Z`, history_epoch });
const mealSnap = () => ({ baseMealId: `recipe:${uid()}`, title: "Tenancy meal", components: [
  { name: "Tenancy meal", qty: 1, unit: "whole", role: "free", macros: { kcal: 100, protein: 10, carbs: 10, fat: 2 } }] });
const day41 = () => `2041-${String(randomInt(1, 13)).padStart(2, "0")}-${String(randomInt(1, 29)).padStart(2, "0")}`;

const DEFS: Record<string, Def> = {
  account_rules_clock: own({ rules_rev: 1 }, { rules_rev: 99 }),
  agent_connectors: id({ label: "Local", kind: "ag_ui", transport: "local_bridge",
    endpoint: "http://localhost", consent_version: "1.0" }, { label: "touched" }),
  ai_calls: id({ purpose: "tenancy", provider: "test", model_id: "test-model", sdk_version: "1" }, { purpose: "touched" }),
  ai_spend_reservations: id(() => ({ day: "2041-01-01", amount_usd: 0.01,
    expires_at: new Date(Date.now() + 60_000).toISOString() }), { amount_usd: 0.02 }),
  ai_spend_user_days: key(() => ({ day: day41() }), { spent_usd: 0.5 }, { spent_usd: 0.75 }),
  api_tokens: id(() => ({ label: "tenancy", token_hash: hex() }), { label: "touched" }),
  // `expired`: an account may hold one open checkout, and the matrix seeds several rows.
  billing_checkouts: id(() => ({ tier: "individual", price_ref: "price_tenancy", request_key: uid(), state: "expired",
    expires_at: TS }), { price_ref: "touched" }),
  // A payment belongs to one account, so every row needs its own.
  billing_refund_requests: key(() => ({}), () => ({ provider: "stripe", charge_ref: `ch_${uid().replaceAll("-", "")}` }), { requested_at: TS }),
  billing_entitlements: key(() => ({ feature: "advanced_reports", source_ref: uid() }),
    { mode: "test", source_kind: "grant", valid_from: TS }, { valid_until: TS41 }),
  campaign_signups: key(() => ({}), { campaign_ref: `campaign_${"a".repeat(32)}` }, { campaign_ref: `campaign_${"b".repeat(32)}` }),
  email_deliveries: id(() => ({ template: "payment_failed", notice_key: uid(), state: "sent", lease_until: TS }), { error_code: "touched" }),
  // An account organizes one household and is in one, so the last one goes before the next is made.
  household_members: raw(async (t, o) => {
    const household_id = uid();
    const { error } = await admin().from("households").delete().eq("organizer_id", o);
    if (error) throw new Error(`clear households: ${error.message}`);
    await ins("households", { id: household_id, organizer_id: o });
    return mk(t, { household_id, user_id: o }, {}, { joined_at: TS41 }, { user_id: o });
  }),
  // A guest of the other one of the two test accounts.
  shopping_list_people: raw(async (t, o) => {
    const [a, b] = await Promise.all([ensureUser("a"), ensureUser("b")]);
    return mk(t, { user_id: o }, { owner_id: o === a.id ? b.id : a.id }, { joined_at: TS41 });
  }),
  calendar_connections: own({ oauth: "sealed" }, { lost_at: TS }),
  calendar_feeds: key(() => ({}), () => ({ token_hash: hex() }), { show_names: true }),
  capture_attempts: key(() => ({ purpose: "tenancy", input_hash: hex() }),
    () => ({ claim_id: uid(), state: "pending" }), { updated_at: nowIso() }),
  change_log: key(() => ({ seq: randSeq() }), { entity: "water_log", entity_key: "tenancy", rev: 1, op: "create" }, { rev: 2 }),
  sync_op_receipts: raw((t, o) => mk(t, { op_id: uid() }, { user_id: o, outcome: "applied" }, { at: nowIso() })),
  change_seq: own({ next_seq: 5 }, { next_seq: 99 }),
  client_timings: raw((t, o) => mk(t, { run_id: uid() }, { user_id: o, path: "barcode", step: "decode", ms: 1 }, { ms: 2 })),
  coach_action_undos: id(async (o) => {
    const [thread_id, message_id] = [await par("coach_threads", o, { kind: "plan" }), uid()];
    await ins("coach_messages", { id: message_id, user_id: o, role: "assistant", seq: 1, content: "tenancy", thread_id });
    return { thread_id, message_id, action_id: uid(), kind: "save_recipe", inverse: {} };
  }, { kind: "log_water" }),
  coach_action_receipts: id(() => ({ action_id: uid(), kind: "log_meal", op_id: uid(), entity: "log_entries",
    entity_id: uid(), source_check: "none", applied: {} }), { source_check: "match" }),
  support_cases: raw(async (t, o) => mk(t, { feedback_id: await par("feedback", o) },
    { category: "billing", status: "open", priority: "normal" }, { priority: "urgent" })),
  support_message_log: raw(async (t, o) => mk(t, { feedback_id: await par("feedback", o) }, { actor: uid(), action: "read" }, { action: "closed" })),
  support_replies: raw(async (t, o) => mk(t, { operation_key: uid() }, { case_id: await caseOf(o), case_revision: 1,
    template: "tenancy.v1", state: "sent", lease_until: TS }, { error_code: "touched" })),
  taste_chip_receipts: id((o) => tasteRow(o), { added_dislikes: [] }),
  taste_dislike_removals: id(() => ({ action_id: uid(), key: "t:bitter", removed: true, settings_rev: 1 }), { key: "t:soft" }),
  taste_chip_holds: raw(async (t, o) => {
    const [receipt_id, k] = [uid(), `f:hold ${uid()}`];
    await ins("taste_chip_receipts", { id: receipt_id, ...tasteRow(o) });
    return mk(t, { user_id: o, kind: "dislike", key: k }, { receipt_id }, { key: `${k} touched` });
  }), coach_intent_events: key(() => ({ latency_ms: randSeq() }),
    { fast_path_taken: false, fallback_reason: "none" }, { fast_path_taken: true }),
  coach_memories: key(() => ({ id: uid() }), { topic: "schedule", body: "Trains at 6 am", basis: "said" }, { body: "touched" }),
  coach_memory_settings: own({ learning: true }, { learning: false }),
  coach_messages: id(async (o) => ({ role: "user", seq: 1, content: "tenancy",
    thread_id: await par("coach_threads", o, { kind: "plan" }) }), { content: "touched" }),
  coach_threads: id({ title: "tenancy" }, { title: "touched" }), constraint_profiles: own({ notes: "tenancy" }, { notes: "touched" }),
  duplicate_group_members: raw(async (t, o) => {
    const [group_id, entry_id, other] = await Promise.all([par("duplicate_groups", o), par("log_entries", o), par("log_entries", o)]);
    return mk(t, { group_id, entry_id }, {}, { entry_id: other });
  }), duplicate_groups: id(() => ({ local_date: nextDate(), fingerprint: hex(), slot: "meal-1" }), { slot: "meal-2" }),
  expenditure_estimates: id(() => ({ local_date: nextDate(), engine_version: "tenancy", status: "held" }), { reason: "touched" }),
  favorites_catalog_recipes: key(async () => ({ recipe_id: (await catalogRecipe()).recipeId }), { sort: 0 }, { sort: 7 }),
  favorites_foods: key(async (o) => ({ food_ref_id: await foodRef(o) }), {}, { sort: 7 }), favorites_meal_items: raw(async (t, o) => {
    const [meal_id, food_ref_id] = await Promise.all([par("favorites_meals", o), foodRef(o)]);
    return mk(t, { meal_id, seq: 1 }, { food_ref_id, grams: 100 }, { grams: 50 });
  }), favorites_meals: id({ name: "tenancy" }, { name: "touched" }),
  favorites_recipes: key(async (o) => ({ recipe_id: await par("recipes", o) }), {}, { sort: 7 }),
  food_allergen_evidence: raw((t, o) => mk(t, { food_key: `user_food:${uid()}:1` },
    { allergen: "dairy", level: "no_evidence", label_complete: false, source: "legacy", user_id: o }, { level: "listed" })),
  food_facets: raw((t, o) => mk(t, { food_key: `tenancy-${uid()}` },
    { input_hash: hex(), facet: "tenancy", rubric_version: 1, p: 0.5, model: "test", user_id: o }, { model: "touched" })),
  food_membership_revisions: key(() => ({ name_norm: `tenancy ${uid()}` }), { rev: 1, status: "eats" }, { note: "touched" }),
  food_membership_ops: raw((t, o) => {
    const op_id = uid();
    return mk(t, { op_id }, { user_id: o, name_norm: `tenancy ${op_id}`, result: { rev: 1, status: "eats" } }, { name_norm: "touched" });
  }), food_note_authority: key(() => ({ name_norm: `tenancy ${uid()}` }), { note: "tenancy" }, { note: "touched" }),
  food_signal_events: id(() => ({ client_event_id: uid(), slate_id: uid(), at: nowIso(), local_date: nowIso().slice(0, 10),
    surface: "plan_sheet", kind: "not_this", occasion: "lunch", chosen_key: "food:tenancy-rice",
    offered_keys: ["food:tenancy-rice", "catalog:42"], ranking_version: "o2.1" }), { kind: "picked" }),
  onboarding_events: id(() => ({ client_event_id: uid(), at: nowIso(), flow_version: "onboarding_v2",
    kind: "step_entered", step: "facts" }), { step: "allergy" }), feedback: id({ message: "tenancy" }, { message: "touched" }),
  food_world_condition_confirmations: key(() => ({ condition_key: "tenancy" }), { choice: "no_limit" }, { choice: "pack" }),
  food_refs: raw(async (t, o) => mk(t, { id: uid() }, { kind: "user", user_food_id: await userFood(o) },
    { user_food_id: await userFood(o) })),
  gut_log: id(() => ({ local_date: nextDate(), tz: "UTC", state: "good" }), { state: "iffy" }),
  health_samples: id(async (o) => ({ source_id: await par("health_sources", o), type: "step_count", value: 1,
    unit: "count", start_time: TS12, end_time: TS12, tz: "UTC" }), { value: 2 }),
  health_sources: id({ kind: "health_auto_export", device_label: "tenancy" }, { device_label: "touched" }),
  ingest_events: id(async (o) => ({ status: "ok", source_id: await par("health_sources", o), payload_hash: hex() }),
    { error: "touched" }), job_runs: key(() => ({ job: "tenancy", run_key: uid() }), { status: "ok" }, { detail: { t: 1 } }),
  log_entries: id(() => ({ eaten_at: TS12, tz: "UTC", local_date: nextDate(), slot: "meal-1", method: "search" }), { note: "touched" }),
  log_items: raw(async (t, o) => {
    const [entry_id, food_ref_id] = await Promise.all([par("log_entries", o), foodRef(o)]);
    return mk(t, { id: uid() }, { entry_id, seq: 1, qty: 1, unit: "g", food_ref_id, snapshot: {}, grams: 100 }, { grams: 50 });
  }), media_objects: key((o) => ({ path: `media/${o}/${uid()}.jpg` }), { kind: "image", bytes: 3 }, { bytes: 4 }),
  notification_devices: id(() => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${uid()}`, p256dh: "B".repeat(87), auth: "a".repeat(22) }), { show_words: true }),
  oauth_states: raw((t, o) => mk(t, { state_hash: hex() }, { provider: "oura", user_id: o, expires_at: TS }, { consumed_at: TS })),
  partner_referrals: own({ partner_ref: "tenancy", agreement_ref: "tenancy", rate_bps: 100, hold_days: 1, valid_until: TS41 },
    { partner_ref: "touched" }),
  plan_days: dated({}, { floor_day: true }),
  recipe_consumed_requests: key(() => ({ request_id: uid() }), () => ({ local_date: nextDate(), slot_id: "meal-1",
    selection_id: uid(), plan_revision: 1, actual_servings: 1, snapshot: mealSnap() }), { actual_servings: 2 }),
  recipe_consumed_slot_state: raw((t, o) => {
    const history_epoch = uid();
    return mk(t, { user_id: o, local_date: nextDate(), slot_id: "meal-1" },
      { history_epoch, mark: slotMark(history_epoch, 1) }, { mark: slotMark(history_epoch, 2) });
  }), recipe_consumed_undo_requests: key(() => ({ request_id: uid() }), () => ({ local_date: nextDate(), slot_id: "meal-1",
    expected_changed_at: TS41, mark: slotMark(uid(), 2) }), { mark: slotMark(uid(), 3) }),
  recipe_plan_previews: id(() => ({ kind: "recipe", proof: {}, state_rev: 0,
    expires_at: new Date(Date.now() + 600_000).toISOString() }), { proof: { touched: true } }),
  recipe_plan_selections: id(async (o) => {
    const [{ recipeId, revisionId }, target_revision_id] = await Promise.all([catalogRecipe(), par("target_profiles", o)]);
    return { local_date: nextDate(), slot_id: "meal-1", recipe_id: recipeId, recipe_revision_id: revisionId,
      recipe_name: "Tenancy recipe", serving_fraction: 1, ingredient_snapshot: [], nutrition_snapshot: {},
      exact_fit_available: true, approximate_fit_available: false, evidence_issues: [], target_revision_id };
  }, { recipe_name: "Touched recipe" }), recipe_plan_state: own({ rev: 1 }, { rev: 2 }), recipe_items: raw(async (t, o) => {
    const [recipe_revision_id, food_ref_id] = await Promise.all([par("recipe_revisions", o), foodRef(o)]);
    return mk(t, { recipe_revision_id, seq: 1 }, { qty: 1, unit: "g", food_ref_id, grams: 100 }, { grams: 50 });
  }), reminders: key(() => ({ id: uid() }), { body: "Stretch", at_time: "08:00", on_date: "2040-01-01", time_zone: "UTC" }, { body: "touched" }),
  recipe_revisions: raw(async (t, o) => mk(t, { id: uid() }, { recipe_id: await par("recipes", o), rev: 1 }, { rev: 2 })),
  recipes: id({ name: "tenancy", servings: 1 }, { name: "touched" }),
  shopping_lines: id(async (o) => ({ period_id: await par("shopping_periods", o), origin: "manual",
    name: "Tenancy rice", category: "manual", purchase_conversion_status: "unknown" }), { note: "touched" }),
  shopping_pantry: id(() => ({ name: `Tenancy rice ${uid()}`, identity: { foodDbId: uid() } }), { confirmed_grams: 100 }),
  shopping_periods: id(() => {
    const d = nextDate();
    return { start_date: d, end_date: d, timezone: "UTC", people: 1, mode: "simple", effort: "minimal", variety: "balanced" };
  }, { people: 2 }), shopping_purchase_window_edits: key(() => ({ request_id: uid() }),
    async (o) => ({ window_id: await par("shopping_purchase_windows", o), submitted: { checked: true } }),
    { submitted: { checked: false } }), shopping_purchase_windows: id(async (o) => {
    const period_id = await par("shopping_periods", o);
    const line_id = await par("shopping_lines", o, { period_id, origin: "plan" });
    return { period_id, line_id, window_start_date: "2041-01-01", window_end_date: "2041-01-02", need_grams: 100, buy_grams: 100 };
  }, { note: "touched" }),
  target_profiles: id(() => ({ effective_from: nextDate(), kcal_train: 2000, kcal_rest: 1800, authored_by: "user",
    mode: "grams", protein_g_min: 100, protein_g: 100, fat_g: 50, carb_g: 200 }), { kcal_rest: 1700 }),
  // Clear owner's pending proposal first (target_proposals_one_pending).
  target_proposals: raw((t, o) => mk(t, { id: uid() }, { user_id: o, proposed: {}, week_start: nextDate() },
    (actor) => ({ status: "rejected", decided_by: actor, decided_at: nowIso() }), { user_id: o })),
  user_food_prefs: key(async (o) => ({ food_ref_id: await foodRef(o) }), { status: "eats" }, { note: "touched" }),
  user_foods: id({ name: "tenancy", kind: "custom" }, { name: "touched" }),
  user_settings: own({ first_opened_at: TS }, { shift_minutes: 15 }),
  // Real same-owner user_foods row at rev 1 (trigger user_allergen_checks_validate_food_key).
  user_allergen_checks: key(async (o) => ({ food_key: `user_food:${await userFood(o)}:1` }),
    { allergen: "gluten" }, { checked_at: nowIso() }),
  user_dietary_profiles: key(() => ({ profile_id: "vegetarian_lacto_ovo" }), { source: "user_stated", confirmed_at: TS },
    { notes: "touched" }), water_log: dated({ cups: 1 }, { cups: 2 }),
  care_points_ledger: id(() => ({ event_key: `tenancy:${uid()}`, rule_version: "v1", kind: "day_recorded",
    delta: 2, local_date: nextDate(), zone: "UTC", status: "settled" }), { status: "reversed" }),
  care_inventory: key(() => ({ item_id: "leaf-pin" }), () => ({ receipt_id: uid() }), { receipt_id: uid() }),
  care_equipped: own({ equipped: { pin: "leaf-pin" }, rev: 1 }, { rev: 2 }),
  care_purchase_receipts: key(() => ({ action_id: uid() }), { item_id: "leaf-pin", price: 10 }, { price: 11 }),
  care_accolades: key(() => ({ key: "first-meal", version: 1 }), {}, { seen_at: TS }),
  care_messages: id({ type: "observation", payload: { text: "tenancy" } }, { read_at: TS }),
  user_aisle_overrides: key(() => ({ name_key: `tenancy ${uid()}` }), { section: "frozen" }, { section: "produce" }),
  user_price_quotes: id(() => ({ request_id: uid(), request_fingerprint: "tenancy", food_key: "name:tenancy rice",
    name: "Tenancy rice", basis: "package", amount: 2.5, quantity: 1, unit: "kg", grams_per_unit: 1000, currency: "USD",
    observed_at: TS }), { deleted_at: "2040-01-02T00:00:00Z" }), };
export const BUILDERS: Record<string, Builder> = Object.fromEntries(Object.entries(DEFS).map(([t, fn]) => [t, fn(t)]));
