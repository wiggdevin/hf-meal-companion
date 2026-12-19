import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { CoachAction } from "@/lib/coach/actions";
import type { CoachTurnResponse } from "@/lib/coach/types";
import type { Fixture } from "@/tests/log/fixtures";
import { KNOWN_PRODUCTION_REF } from "../priors/import-guard";
import { ADMIN_KEY_ENV, assertOk, check, redactValues } from "./_shared";
import { LEGACY_STREAK_SOURCE, STREAK_FOODS, STREAK_PREFIX, STREAK_RULES, STREAK_SOURCE } from "./coach-streak-foods";
import type { Assertion } from "./coach-streak-state";
import { targetRevisionFixture } from "./coach-streak-target-fixture";

export const TIMEZONE = "America/Denver";
const EMAIL = "coach-streak@meal-companion.test", PASSWORD = "coach-streak-branch-only";
const FORBIDDEN_ITEM = /apple|gluten|dairy|pouch|honey|syrup|sugar/i;
const NO_COOK_RECIPES = [
  ["Tuna and avocado bowl", [["streak-tuna", 100], ["streak-avocado", 80], ["streak-rice", 150]]],
  ["Banana and egg-white plate", [["streak-banana", 120], ["streak-egg-whites", 150]]],
] as const;

type Macros = { kcal: number; protein: number; carbs: number; fat: number };
export type SeedContext = {
  remaining: Macros | null; expectedWatermelonRefs: Set<string>;
  fixtures: Map<string, Fixture>; activityContextPresent: boolean;
};
export type LiveHarness = {
  db: SupabaseClient; client: SupabaseClient; userId: string; date: string; seed: () => Promise<SeedContext>;
};

export function loadProviderKeys(): void {
  const allowed = new Set(["GEMINI_API_KEY", "TYPESAFE_API_KEY"]);
  let src = "";
  try { src = readFileSync(".env.local", "utf8"); } catch { return; }
  const q = new RegExp(`^\\s*(?:export\\s+)?([A-Z0-9_]+)\\s*=\\s*(.*)\\s*$`);
  for (const raw of src.split(/\r?\n/)) {
    const m = q.exec(raw);
    if (!m || !allowed.has(m[1]) || process.env[m[1]]) continue;
    const v = m[2];
    process.env[m[1]] = (v[0] === '"' || v[0] === "'") && v.at(-1) === v[0] ? v.slice(1, -1) : v;
  }
}

export function configureEnvironment(branchName: string, activityContextEnabled = false): void {
  loadProviderKeys();
  const url = process.env.SUPABASE_TEST_URL ?? "", anon = process.env.SUPABASE_TEST_ANON_KEY ?? "";
  const adminKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? "";
  if (!url || !anon || !adminKey || !process.env.SUPABASE_TEST_DB_URL) {
    throw new Error(`The ${branchName} SUPABASE_TEST_* environment is incomplete.`);
  }
  if (url.includes(KNOWN_PRODUCTION_REF)) throw new Error("Refusing the production Supabase project.");
  Object.assign(process.env, {
    SUPABASE_URL: url, [ADMIN_KEY_ENV]: adminKey, NEXT_PUBLIC_SUPABASE_URL: url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: anon, COACH_ENABLED: "1",
    HEALTH_CONTEXT_PROVIDER: "gemini", GEMINI_BILLING_ATTESTED: "1",
    ...(activityContextEnabled ? { COACH_ACTIVITY_CONTEXT_ENABLED: "true" } : {}),
  });
  if (!process.env.GEMINI_API_KEY || !process.env.TYPESAFE_API_KEY) {
    throw new Error("GEMINI_API_KEY and TYPESAFE_API_KEY are required.");
  }
}

export const safeError = (error: unknown): string => redactValues(
  error instanceof Error ? `${error.name}: ${error.message}` : String(error),
  [process.env.SUPABASE_TEST_URL, process.env.SUPABASE_TEST_ANON_KEY, process.env.SUPABASE_TEST_SERVICE_ROLE_KEY,
    process.env.SUPABASE_TEST_DB_URL, process.env.GEMINI_API_KEY, process.env.TYPESAFE_API_KEY, process.env.SUPABASE_ACCESS_TOKEN],
).replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[REDACTED_DB_URL]")
  .replace(/https:\/\/[a-z0-9-]+\.supabase\.co/gi, "[REDACTED_SUPABASE_URL]");

async function ensureUser(db: SupabaseClient): Promise<string> {
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const found = data.users.find((u) => u.email === EMAIL);
    if (found) {
      const upd = await db.auth.admin.updateUserById(found.id, { password: PASSWORD });
      if (upd.error) throw upd.error;
      return found.id;
    }
    if (data.users.length < 200) break;
  }
  const { data, error } = await db.auth.admin.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true });
  if (error || !data.user) throw error ?? new Error("Could not create the streak test user.");
  return data.user.id;
}

async function signedInClient(): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const auth = { persistSession: false, autoRefreshToken: false };
  const { data, error } = await createClient(url, key, { auth }).auth.signInWithPassword({ email: EMAIL, password: PASSWORD });
  if (error || !data.session) throw error ?? new Error("Could not sign in the streak test user.");
  return createClient(url, key, { auth, global: { headers: { Authorization: `Bearer ${data.session.access_token}` } } });
}

async function seedRehearsal(db: SupabaseClient, userId: string, date: string) {
  const ins = async (t: string, row: Record<string, unknown> | Record<string, unknown>[]) =>
    assertOk(t, (await db.from(t).insert(row)).error);
  const put = async (t: string, row: Record<string, unknown> | Record<string, unknown>[], onConflict?: string) =>
    assertOk(t, (await db.from(t).upsert(row, onConflict ? { onConflict } : undefined)).error);
  assertOk("test_reset_user", (await db.rpc("test_reset_user", { p_user_id: userId })).error);
  const { seedCatalogFood } = await import("@/tests/log/fixtures");
  const leg = await db.from("catalog_foods").select("id").eq("source", LEGACY_STREAK_SOURCE).like("source_id", `${STREAK_PREFIX}%`);
  assertOk("legacy streak foods", leg.error);
  const legIds = (leg.data ?? []).map((r) => (r as { id: number }).id);
  if (legIds.length) {
    assertOk("retire legacy streak foods", (await db.from("catalog_food_revisions")
      .update({ is_active: false }).in("catalog_food_id", legIds).eq("is_active", true)).error);
  }
  const active = await db.from("catalog_versions").select("version_label").eq("source", STREAK_SOURCE).eq("is_active", true).maybeSingle();
  assertOk("catalog_versions", active.error);
  const versionLabel = (active.data as { version_label: string } | null)?.version_label ?? "coach-streak-1";
  const fixtures = new Map<string, Fixture>();
  for (const food of STREAK_FOODS) {
    const fx = await seedCatalogFood(db, userId, { sourceId: food.sourceId, description: food.description,
      source: STREAK_SOURCE, versionLabel, per100g: food.per100g, ...(food.allergenTags ? { allergenTags: food.allergenTags } : {}) });
    fixtures.set(food.sourceId, fx);
    if (food.ingredients) await put("catalog_ingredients", { food_revision_id: fx.revisionId, seq: 1,
      name: food.ingredients.split(/,(?![^(]*\))/)[0].trim(), raw_text: food.ingredients,
      allergen_tags: food.allergenTags ?? [] }, "food_revision_id,seq");
    if (food.checked?.length) await put("user_allergen_checks", food.checked.map((allergen) =>
      ({ user_id: userId, food_key: `catalog_revision:${fx.revisionId}`, allergen })), "user_id,food_key,allergen");
    if (food.list) await put("user_food_prefs", { user_id: userId, food_ref_id: fx.foodRefId, status: food.list, role: food.role, rev: 1 });
  }
  await put("constraint_profiles", { user_id: userId, notes: null, avoid_food_ref_ids: [], rev: 1, ...STREAK_RULES });
  await put("user_settings", { user_id: userId, first_opened_at: "2026-08-01T00:00:00.000Z", slot_times: {},
    shift_minutes: 0, protein_locked: true, height_cm: 165, birth_year: 1996, sex: "female", body_fat_pct: null,
    weight_kg: 60, activity_level: "moderate", goal: "recomp", training_weekdays: [1, 3, 4, 5],
    diet_prefs: { flags: ["gluten_free", "dairy_free"] }, onboarded_at: new Date().toISOString(), rev: 1 });
  const revRow = targetRevisionFixture(date);
  assertOk("write_target_revision", (await db.rpc("write_target_revision", { p_user_id: userId, p_row: revRow })).error);
  await put("plan_days", { user_id: userId, local_date: date, floor_day: false, swaps: {}, slot_notes: {}, item_overrides: {}, rev: 1 });
  const src = await db.from("health_sources").insert({ user_id: userId, kind: "manual", device_label: "coach streak fixture" })
    .select("id").single();
  assertOk("health_sources", src.error);
  if (!src.data?.id) throw new Error("Data setup failed: health source id is missing.");
  const shift = (d: number) => new Date(Date.parse(`${date}T12:00:00.000Z`) + d * 86_400_000).toISOString().slice(0, 10);
  await ins("health_samples", [-14, -7, 0].map((d, i) => ({ user_id: userId, source_id: src.data.id,
    type: "body_mass", value: 59.2 + i * 0.4, unit: "kg", start_time: `${shift(d)}T12:00:00.000Z`,
    end_time: `${shift(d)}T12:00:00.000Z`, tz: TIMEZONE, vendor_sample_id: `coach-streak-weight-${i}` })));
  for (const [name, items] of NO_COOK_RECIPES) {
    const lines = items.map(([sid, grams]) => {
      const fx = fixtures.get(sid), food = STREAK_FOODS.find((c) => c.sourceId === sid);
      if (!fx || !food) throw new Error(`Data setup failed: ${sid} fixture is missing.`);
      return { fx, food, grams };
    });
    const amt = (k: string) => ({
      amount: Math.round(lines.reduce((t, l) => t + ((l.food.per100g[k] ?? 0) * l.grams) / 100, 0) * 10) / 10 });
    const recipeId = randomUUID(), revisionId = randomUUID();
    await ins("recipes", { id: recipeId, user_id: userId, name, servings: 1, rev: 1 });
    await ins("recipe_revisions", { id: revisionId, recipe_id: recipeId, rev: 1, nutrients_per_serving: {
      energy_kcal: amt("energy_kcal"), protein: amt("protein"), carbohydrate: amt("carbohydrate"), fat_total: amt("fat_total") } });
    await ins("recipe_items", lines.map((l, i) => ({ recipe_revision_id: revisionId, seq: i + 1, qty: l.grams, unit: "g",
      food_ref_id: l.fx.foodRefId, food_revision_id: l.fx.revisionId, grams: l.grams })));
  }
  const rice = fixtures.get("streak-rice");
  if (!rice) throw new Error("Data setup failed: rice fixture is missing.");
  for (const [i, d] of [0, -2, -5].entries()) {
    const localDate = shift(d), entryId = randomUUID();
    await ins("log_entries", { id: entryId, user_id: userId, eaten_at: `${localDate}T18:00:00.000Z`,
      tz: TIMEZONE, local_date: localDate, slot: "meal-1", method: "text", rev: 1 });
    await ins("log_items", { id: randomUUID(), entry_id: entryId, seq: 1, qty: 200, unit: "g",
      food_ref_id: rice.foodRefId, food_revision_id: rice.revisionId, grams: 200,
      snapshot: { energy_kcal_calc: { amount: 420 + i * 40 }, protein: { amount: 18 },
        carbohydrate: { amount: 72 }, fat_total: { amount: 8 } } });
  }
  const eatenAt = new Date().toISOString();
  const legDay = await db.from("days").upsert({
    date, data: { date, eaten: { coffee: eatenAt, "meal-1": eatenAt }, updatedAt: eatenAt }, updated_at: eatenAt });
  if (legDay.error && !(legDay.error.code === "PGRST205" && legDay.error.message.includes("public.days"))) assertOk("days", legDay.error);
  return { legacyDaySeeded: !legDay.error, fixtures };
}

export async function openHarness(branchName: string, activityContextEnabled = false): Promise<LiveHarness> {
  configureEnvironment(branchName, activityContextEnabled);
  const [{ adminClient }, { buildCoachContext, renderCoachContext }, { buildDayContext }, { localDateIn }, { sameNameRefIds }] =
    await Promise.all([import("@/lib/server/admin"), import("@/lib/server/coach-context"), import("@/lib/server/day-context"),
      import("@/lib/server/jobs"), import("@/lib/server/catalog-names")]);
  const db = adminClient(), userId = await ensureUser(db), client = await signedInClient(), date = localDateIn(TIMEZONE, new Date());
  return {
    db, client, userId, date,
    seed: async () => {
      const seeded = await seedRehearsal(db, userId, date), day = await buildDayContext(db, userId, date, TIMEZONE);
      const exp = seeded.legacyDaySeeded ? 2 : 0;
      if (day.slots.filter((s) => s.state === "eaten").length !== exp) {
        throw new Error(`Data setup failed: expected exactly ${exp} eaten plan slots.`);
      }
      const refs = new Set(await sameNameRefIds(client, db, userId, "Watermelon, raw"));
      if (refs.size < 2) throw new Error("Data setup failed: expected two watermelon refs.");
      const ctx = await buildCoachContext(db, client, userId, { now: new Date().toISOString(), tz: TIMEZONE, date });
      return { remaining: day.remaining, expectedWatermelonRefs: refs, fixtures: seeded.fixtures,
        activityContextPresent: renderCoachContext(ctx).includes('"activity":{') };
    },
  };
}

const refsOf = (a: CoachAction): string[] =>
  !("foodRefId" in a) ? [] : [a.foodRefId, ...(("alsoFoodRefIds" in a && a.alsoFoodRefIds) || [])];

export function liveCheckAssertions(caseId: string, response: CoachTurnResponse, ctx: SeedContext): Assertion[] {
  const cards = response.composed ?? [], rem = ctx.remaining;
  if (caseId === "devin-shift-late-30") {
    const a = response.actions[0];
    return [check("C11 +30 remaining shift", response.actions.length === 1 && a?.kind === "shift_schedule"
      && a.minutes === 30 && a.scope === "remaining", a ?? null)];
  }
  if (caseId === "devin-five-eats-suggestions") {
    const anchors = cards.map((c) => c.anchorProtein?.trim().toLowerCase() ?? "");
    const bad = cards.flatMap((c) => c.items.map((i) => i.name)).filter((n) => FORBIDDEN_ITEM.test(n));
    return [
      check("C11 distinct protein anchors", anchors.length === 5 && anchors.every(Boolean) && new Set(anchors).size === 5, anchors),
      check("C11 policy-clean cards", cards.every((c) => c.items.every((i) => i.verdict === "allowed")) && !bad.length, bad),
    ];
  }
  if (caseId === "devin-remaining-snack") return [
    check("C11 snack <= 300 kcal", cards.every((c) => c.totals.kcal <= 300), cards.map((c) => c.totals.kcal)),
    rem ? check("C11 snack within remaining macros", cards.every((c) =>
      (Object.keys(rem) as (keyof Macros)[]).every((k) => c.totals[k] <= rem[k] + 0.001)),
    { remaining: rem, totals: cards.map((c) => c.totals) }) : check("C11 snack has no remaining-macro bound", true, { remaining: null })];
  if (caseId === "devin-watermelon-avoid") {
    const a = response.actions.find((c) => c.kind === "add_to_avoid");
    const actual = new Set(a ? refsOf(a) : []), exp = ctx.expectedWatermelonRefs;
    return [check("C11 all same-name watermelon refs", actual.size === exp.size && [...exp].every((r) => actual.has(r)),
      { expected: [...exp], actual: [...actual] })];
  }
  return [];
}
