import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { suggestOptions, type SuggestPorts } from "@/lib/coach/suggest";
import { NO_SAVED_FOODS_MESSAGE, NO_TARGET_SUGGEST_MESSAGE, SUGGEST_RETRY_MESSAGE } from "@/lib/coach/suggest-messages";
import { adminClient } from "../helpers/supabase";

const NEW_ACCOUNT = { avoid_allergens: ["peanut"], avoid_food_ref_ids: [], banned_categories: [] };
const REST_DAY_SHARE = { kcal: 631, protein: 43, carbs: 55, fat: 23 };
const newAccountPorts = (overrides: Partial<SuggestPorts> = {}): SuggestPorts => ({
  userId: "new-account", profile: NEW_ACCOUNT, target: async () => null, eatsNames: async () => [],
  searchFoods: vi.fn(async () => []),
  suggestionEvidence: async () => ({ status: "ready", preferenceFlags: [], byIdentity: {} }), ...overrides,
});

describe("suggestions for a brand-new account", () => {
  it.each([
    ["no saved foods and no target", {}, NO_SAVED_FOODS_MESSAGE, true],
    ["no saved foods even when target exists", { target: async () => REST_DAY_SHARE }, NO_SAVED_FOODS_MESSAGE, false],
    ["foods exist but no target", { eatsNames: async () => ["Chicken breast"] }, NO_TARGET_SUGGEST_MESSAGE, false],
  ])("answers cleanly when %s", async (_label, over, expected, checkJson) => {
    const cards = await suggestOptions({ kind: "meal", count: 3 }, newAccountPorts(over));
    expect([cards.length, cards.message]).toEqual([0, expected]);
    expect(cards.message).not.toBe(SUGGEST_RETRY_MESSAGE);
    expect(cards.message).not.toMatch(/\d/);
    if (checkJson) expect(JSON.parse(JSON.stringify(cards))).toEqual({ cards: [], message: expected });
  });
});

const url = process.env.SUPABASE_TEST_URL ?? "";
const anonKey = process.env.SUPABASE_TEST_ANON_KEY ?? "";
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? "";
const LOCAL = url.startsWith("http://127.0.0.1") && Boolean(anonKey && serviceKey);
const date = "2026-09-20";
const CLASSIFIED = {
  intent: "suggest_options" as const, confidence: 0.93,
  args: { kind: "meal" as const, count: 3, fitRemaining: false },
  argConfidence: { kind: 0.99, count: 0.97, fitRemaining: 0.97 }, raw: {},
};
const must = <T extends { error: unknown }>(res: T): T => { if (res.error) throw res.error; return res; };

describe.skipIf(!LOCAL)("the walkthrough account's suggestion turn, end to end", () => {
  let admin: SupabaseClient;
  const ids: string[] = [];
  let userId = "";
  let client: SupabaseClient;

  beforeAll(() => { admin = adminClient(); vi.stubEnv("COACH_ENABLED", "1"); });
  afterAll(async () => { for (const id of ids) await admin.auth.admin.deleteUser(id); vi.unstubAllEnvs(); });

  async function seed(): Promise<void> {
    const password = `local-${crypto.randomUUID()}-A1!`;
    const email = `newuser-g-${Date.now()}-${crypto.randomUUID()}@example.test`;
    const created = must(await admin.auth.admin.createUser({ email, password, email_confirm: true }));
    if (!created.data.user) throw new Error("create failed");
    userId = created.data.user.id;
    ids.push(userId);
    client = createClient(url, anonKey, { auth: { persistSession: false } });
    must(await client.auth.signInWithPassword({ email, password }));
    must(await admin.from("user_settings").insert({
      user_id: userId, first_opened_at: `${date}T05:00:00Z`, training_weekdays: [2],
      activity_level: "moderate", goal: "maintain", weight_kg: 60, height_cm: 165, birth_year: 1996, sex: "female",
    }));
    must(await admin.from("constraint_profiles").insert({
      user_id: userId, avoid_allergens: ["peanut"], conditions: [], banned_categories: [], avoid_food_ref_ids: [],
    }));
    must(await admin.rpc("write_target_revision", { p_user_id: userId, p_row: {
      effective_from: "2026-09-21", target_source: "derived", mode: "grams",
      training_macros: { kcal: 2100, protein: 130, carbs: 240, fat: 69 },
      rest_macros: { kcal: 1893, protein: 130, carbs: 165, fat: 69 },
      input_weight_kg: 60, input_weight_source: "onboarding", input_training_weekdays: [2],
      input_activity_level: "moderate", input_goal: "maintain", formula_name: "test-v1",
      kcal_min: 1650, protein_g_min: 120, fat_g_min: 50, carb_g_min: 100,
    } }));
    must(await admin.from("plan_days").insert({
      user_id: userId, local_date: date,
      item_overrides: { "meal-1": { baseMealId: null, title: "Chicken and rice",
        components: [{ name: "Chicken breast", qty: 150, unit: "g", role: "protein",
          macros: { kcal: 248, protein: 46, carbs: 0, fat: 5 } }] } },
      eaten_slots: { "meal-1": { eaten_at: `${date}T17:00:00Z`, changed_at: `${date}T17:00:00Z` } },
    }));
  }

  async function turn(threadId: string | null) {
    const { runTurn } = await import("@/lib/server/coach-turn");
    return runTurn(client, admin, userId, {
      threadId, messageId: crypto.randomUUID(), text: "What should I eat for lunch?",
      tz: "America/Denver", now: `${date}T04:20:00Z`,
    }, { classifyIntent: vi.fn(async () => CLASSIFIED) as never,
      generate: vi.fn(() => { throw new Error("Gemini must not run"); }) as never });
  }

  it("never answers the retry line: no saved foods, then no effective target", async () => {
    await seed();
    const first = await turn(null);
    expect([first.fastPath, first.model.modelId, first.messages.at(-1)?.content])
      .toEqual([true, "", NO_SAVED_FOODS_MESSAGE]);
    const food = must(await admin.from("user_foods").insert({
      user_id: userId, name: "Chicken breast, grilled", kind: "custom",
      per_100g: { energy_kcal: 165, protein: 31, carbohydrate: 0, fat_total: 3.6 },
    }).select("id").single());
    const ref = must(await admin.from("food_refs").insert({ kind: "user", user_food_id: food.data!.id }).select("id").single());
    must(await admin.from("user_food_prefs").insert({ user_id: userId, food_ref_id: ref.data!.id, status: "eats", role: "protein" }));
    const second = await turn(first.threadId);
    expect(second.messages.at(-1)?.content).toBe(NO_TARGET_SUGGEST_MESSAGE);
    expect(second.messages.at(-1)?.content).not.toBe(SUGGEST_RETRY_MESSAGE);
  }, 120_000);
});
