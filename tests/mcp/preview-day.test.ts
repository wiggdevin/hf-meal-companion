/**
 * `preview_day`: the saved plates of one date through the phone's own resolver, with the revisions
 * they were read at. The server holds no generated plate, so an unfilled slot says so and is never
 * filled by a guess. Synthetic rows over a fake PostgREST that filters by the query's own account.
 */
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerTools, TOOL_SCOPES } from "@/lib/mcp/registry";

const access = vi.hoisted(() => ({ recipes: false, marks: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ recipeAccessEnabled: () => access.recipes }));
vi.mock("@/lib/server/recipe-candidates", () => ({ acceptedSelectionRuleMarks: access.marks }));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const DATE = "2026-12-12";
const AT = "2026-12-12T18:00:00.000Z";
type Row = Record<string, unknown>;
type Slot = Row & { slot: string; state: string };
type Handler = (input: Row) => Promise<{ isError?: boolean; content: { text: string }[] }>;

const MACROS = { kcal: 2000, protein: 110, carbs: 210, fat: 80 };
const TARGET = { id: "t1", user_id: A, rev: 4, effective_from: "2026-01-01", training_macros: MACROS, rest_macros: MACROS,
  target_source: "derived", input_weight_source: "manual", input_weight_kg: 70, input_training_weekdays: [1, 3],
  input_activity_level: "moderate", input_goal: "maintain", formula_name: "mifflin", kcal_train: 2000, kcal_rest: 2000, kcal_min: 1200,
  protein_g_min: 80, fat_g_min: 50, carb_g_min: 80, protein_g: 110, carb_g: 210, fat_g: 80, mode: "grams" };
const SETTINGS = { user_id: A, rev: 9, time_zone: "UTC", meals_per_day: 3 };
const food = (name: string, kcal: number) => ({ name, qty: 1, unit: "whole", role: "protein",
  macros: { kcal, protein: 30, carbs: 10, fat: 5 } });
const plan = (fields: Row): Row => ({ user_id: A, local_date: DATE, rev: 3, floor_day: false, swaps: {},
  slot_notes: {}, item_overrides: {}, eaten_slots: {}, ...fields });
/** A food on Eats with full nutrition: the phone would build plates from it. */
const FOODS = {
  user_foods: [{ id: "f1", user_id: A, name: "Chicken breast", per_100g: { energy_kcal: { amount: 165 },
    protein: { amount: 31 }, carbohydrate: { amount: 0 }, fat_total: { amount: 4 } }, created_at: AT }],
  food_refs: [{ id: "r1", user_food_id: "f1", kind: "user" }],
  user_food_prefs: [{ user_id: A, food_ref_id: "r1", status: "eats", role: "protein", updated_at: AT }],
};
const nutrient = (value: number | null) => ({ value });
const selection = (fields: Row = {}): Row => ({ user_id: A, id: "s1", local_date: DATE, slot_id: "meal-2",
  recipe_id: "bowl", recipe_revision_id: "bowl-rev-1", recipe_name: "Chicken bowl", serving_fraction: 1,
  ingredient_snapshot: [{ name: "chicken" }], plan_revision: 1, accepted_at: AT, superseded_at: null,
  nutrition_snapshot: { kcal: nutrient(620), protein: nutrient(45), carbs: nutrient(60), fat: nutrient(18) }, ...fields });

function agent(rows: Record<string, Row[]>, { userId = A, failing = "" } = {}) {
  const handlers = new Map<string, Handler>();
  const unscoped: string[] = [];
  const writes: string[] = [];
  const all: Record<string, Row[]> = { user_settings: [SETTINGS], target_profiles: [TARGET], ...FOODS, ...rows };
  const db = createClient("https://example.test", "fixture", { global: { fetch: async (url, init) => {
    const { pathname, searchParams } = new URL(String(url));
    const table = pathname.split("/").at(-1)!;
    if ((init?.method ?? "GET") !== "GET" && !pathname.includes("/rpc/")) writes.push(table);
    if (table === "apply_sync_op") writes.push(table);
    if (pathname.includes("/rpc/")) return Response.json([]);
    if (failing === table || failing === `${table}:${searchParams.get("select")}`) return Response.json({ message: "secret database detail" }, { status: 400 });
    if (table !== "food_refs" && searchParams.get("user_id") !== `eq.${userId}`) unscoped.push(table);
    const found = (all[table] ?? []).filter((row) => row.user_id === undefined || row.user_id === userId)
      .filter((row) => { const day = searchParams.get("local_date");
        return !day?.startsWith("eq.") || row.local_date === day.slice(3); });
    const single = new Headers(init?.headers).get("accept")?.includes("vnd.pgrst.object");
    return Response.json(single ? found[0] ?? null : found);
  } } });
  registerTools({ registerTool(name: string, _: unknown, handler: Handler) { handlers.set(name, handler); } } as never,
    { admin: db, userId });
  return async (args: Row = { date: DATE }) => {
    const answer = await handlers.get("preview_day")!(args);
    expect(unscoped).toEqual([]);
    expect(writes).toEqual([]);
    const text = answer.content[0].text;
    const body = JSON.parse(text);
    const at = (slot: string) => (body.slots as Slot[] | undefined)?.find((row) => row.slot === slot);
    return { isError: !!answer.isError, text, body, at };
  };
}

beforeEach(() => { access.recipes = false; access.marks.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

describe("preview_day", () => {
  it("needs only the read scope", () => {
    expect(TOOL_SCOPES).toMatchObject({ preview_day: "read" });
  });

  it("returns the saved plate of each slot with the revisions it was read at", async () => {
    const { body, at } = await agent({ plan_days: [plan({ slot_notes: { "meal-1": "extra lemon" }, item_overrides: {
      "meal-1": { baseMealId: null, title: "Chicken plate", components: [food("Chicken breast", 300)], time: "08:15" },
      "meal-3": { baseMealId: null, components: [], cleared: true } } })] })();
    expect(body).toMatchObject({ date: DATE, status: "ready", targets: MACROS,
      computedFrom: { planRev: 3, settingsRev: 9, targetRev: 4 } });
    expect(at("meal-1")).toMatchObject({ state: "planned", name: "Chicken plate", time: "08:15", kcal: 300,
      protein: 30, note: "extra lemon", items: [{ name: "Chicken breast", qty: 1, unit: "whole", kcal: 300 }] });
    expect(at("meal-3")).toMatchObject({ state: "cleared", name: null, kcal: null, items: [] });
  });

  it("never invents a plate: an unsaved slot is the phone's to fill, even with foods on file", async () => {
    const { body } = await agent({ plan_days: [] })();
    expect(body.computedFrom.planRev).toBeNull();
    expect(body.slots).toHaveLength(3);
    for (const slot of body.slots as Slot[]) {
      expect(slot).toMatchObject({ state: "chosen_on_phone", name: null, kcal: null, items: [] });
    }
    expect(body.complete).toBe(false);
  });

  it("does not show a time-only edit's old snapshot as the plan", async () => {
    const { at } = await agent({ plan_days: [plan({ item_overrides: { "meal-1": { baseMealId: "generated:1",
      followPlan: true, time: "07:30", components: [food("Old plate", 400)] } } })] })();
    expect(at("meal-1")).toMatchObject({ state: "chosen_on_phone", time: "07:30", kcal: null });
  });

  it("marks a saved food on Avoid as blocked and an unchecked one as not checked", async () => {
    const day = plan({ item_overrides: {
      "meal-1": { baseMealId: null, components: [food("Chicken breast", 300)] },
      "meal-2": { baseMealId: null, components: [food("Mystery bar", 200)] } } });
    const { at } = await agent({ plan_days: [day], user_food_prefs: [{ ...FOODS.user_food_prefs[0], status: "avoid" }] })();
    expect(at("meal-1")).toMatchObject({ ruleMark: { verdict: "blocked" } });
    expect(at("meal-2")).toMatchObject({ ruleMark: { verdict: "unknown" } });
  });

  it("reports eaten slots by the get_today rules, and unknown energy as null", async () => {
    const { at } = await agent({ plan_days: [plan({ eaten_slots: {
      "meal-1": { eaten_at: AT, changed_at: AT },
      "meal-2": { eaten_at: AT, changed_at: AT, consumed: { baseMealId: "recipe:fixture-1", title: "Fixture bowl",
        components: [{ ...food("Fixture bowl", 595), role: "free" }] } },
      "meal-3": { eaten_at: AT, changed_at: AT } } })],
    log_entries: [{ user_id: A, local_date: DATE, id: "log-3", slot: "meal-3", eaten_at: AT, note: null, log_items: [] }] })();
    expect(at("meal-1")).toMatchObject({ state: "eaten", kcal: null, caveat: "nutrition_unknown" });
    expect(at("meal-2")).toMatchObject({ state: "eaten", name: "Fixture bowl", kcal: 595 });
    expect(at("meal-3")).toMatchObject({ state: "eaten", kcal: null, counted_in_log: true });
  });

  it("shows an accepted recipe with the server's current verdict, only where recipes are on", async () => {
    const rows = { plan_days: [], recipe_plan_selections: [selection()] };
    access.marks.mockResolvedValue(new Map([["s1", null]]));
    expect((await agent(rows)()).at("meal-2")).toMatchObject({ state: "chosen_on_phone" });
    expect(access.marks).not.toHaveBeenCalled();
    access.recipes = true;
    expect((await agent(rows)()).at("meal-2")).toMatchObject({ state: "planned", name: "Chicken bowl", kcal: 620, ruleMark: null });
    access.marks.mockResolvedValue(new Map([["s1", { verdict: "blocked", reason: "chicken: does not fit your food rules." }]]));
    expect((await agent(rows)()).at("meal-2")).toMatchObject({ ruleMark: { verdict: "blocked" } });
    access.marks.mockResolvedValue(new Map());
    expect((await agent(rows)()).at("meal-2")).toMatchObject({ ruleMark: { verdict: "unknown" } });
  });

  it("never gives an edited plate the accepted recipe's verdict", async () => {
    // The stored day normalises the malformed key and the raw baseline does not, so the accepted
    // recipe does not replace this plate (lib/recipes/accepted-overlay.ts).
    const edited = { baseMealId: "recipe:bowl-rev-1", title: "Edited bowl",
      components: [{ ...food("Peanuts", 400), foodKey: "old-format" }] };
    const rows = { plan_days: [plan({ item_overrides: { "meal-2": edited } })],
      user_foods: [{ ...FOODS.user_foods[0], name: "Peanuts" }],
      user_food_prefs: [{ ...FOODS.user_food_prefs[0], status: "avoid" }] };
    access.recipes = true;
    access.marks.mockResolvedValue(new Map([["s1", null]]));
    const alone = (await agent(rows)()).at("meal-2");
    expect(alone).toMatchObject({ name: "Edited bowl", ruleMark: { verdict: "unknown" } });
    const beside = await agent({ ...rows, recipe_plan_selections: [selection({ baseline_override: edited })] })();
    expect(access.marks).toHaveBeenCalled();
    expect(beside.at("meal-2")).toEqual(alone);
  });

  it("keeps a live Avoid mark over an accepted recipe's clear verdict", async () => {
    access.recipes = true;
    access.marks.mockResolvedValue(new Map([["s1", null]]));
    const { at } = await agent({ recipe_plan_selections: [selection({ ingredient_snapshot: [{ name: "Chicken breast" }] })],
      user_food_prefs: [{ ...FOODS.user_food_prefs[0], status: "avoid" }] })();
    expect(at("meal-2")).toMatchObject({ name: "Chicken bowl", ruleMark: { verdict: "blocked" } });
  });

  it("without a date means the account's own day, and fails when only its zone cannot be read", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-13T03:00:00Z") });
    const day = (time_zone: string | null, failing = "") =>
      agent({ user_settings: [{ ...SETTINGS, time_zone }] }, { failing })({});
    expect((await day("America/Los_Angeles")).body.date).toBe(DATE);
    expect((await day(null)).body.date).toBe("2026-12-13");
    expect((await day("Mars/Base")).body.date).toBe("2026-12-13");
    const { isError, body } = await day("America/Los_Angeles", "user_settings:time_zone");
    expect({ isError, body }).toEqual({ isError: true, body: { error: "unavailable" } });
  });

  it.each(["user_settings", "plan_days", "recipe_plan_selections", "user_foods", "target_profiles", "log_entries",
    "user_food_prefs", "food_refs"])(
    "fails as unavailable when %s cannot be read", async (failing) => {
      access.recipes = true;
      const { isError, body, text } = await agent({}, { failing })();
      expect({ isError, body }).toEqual({ isError: true, body: { error: "unavailable" } });
      expect(text).not.toContain("secret");
    });

  it("keeps an accepted recipe on a slot whose tick was undone", async () => {
    access.recipes = true;
    access.marks.mockResolvedValue(new Map([["s1", null]]));
    const { at } = await agent({ recipe_plan_selections: [selection()],
      plan_days: [plan({ eaten_slots: { "meal-2": { eaten_at: null, changed_at: AT } } })] })();
    expect(at("meal-2")).toMatchObject({ state: "planned", name: "Chicken bowl", kcal: 620 });
  });

  it("shows a saved or eaten slot outside the current meal count, and works before any settings exist", async () => {
    const day = plan({ eaten_slots: { "meal-5": { eaten_at: AT, changed_at: AT } }, item_overrides: {
      "meal-2": { baseMealId: null, title: "Fixture plate", components: [food("Fixture food", 595)] },
      "meal-5": { baseMealId: null, title: "Late plate", components: [food("Late food", 210)] } } });
    const counted = await agent({ plan_days: [day] })();
    expect(counted.at("meal-5")).toMatchObject({ state: "eaten", name: "Late plate", kcal: 210 });
    const fresh = await agent({ plan_days: [day], user_settings: [], target_profiles: [] })();
    expect(fresh.body.status).toBe("needs_profile");
    expect(fresh.at("meal-2")).toMatchObject({ state: "planned", name: "Fixture plate", kcal: 595 });
    expect(fresh.at("meal-5")).toMatchObject({ state: "eaten", name: "Late plate", kcal: 210 });
  });

  it("fails when the food rules cannot be read", async () => {
    const { isError, body, text } = await agent({}, { failing: "constraint_profiles" })();
    expect({ isError, error: body.error }).toEqual({ isError: true, error: "internal" });
    expect(text).not.toContain("secret");
  });

  it("refuses a saved day it cannot parse, an unknown key and a bad date", async () => {
    const broken = await agent({ plan_days: [plan({ item_overrides: { "meal-1": { components: "x" } } })] })();
    expect(broken).toMatchObject({ isError: true, body: { error: "plan_unreadable" } });
    expect((await agent({})({ date: DATE, userId: B })).body).toEqual({ error: "invalid_arguments" });
    expect((await agent({})({ date: "12/12/2026" })).body).toEqual({ error: "invalid_arguments" });
  });

  it("returns nothing of another account", async () => {
    access.recipes = true;
    access.marks.mockResolvedValue(new Map());
    const rows = { plan_days: [plan({ item_overrides: { "meal-1": { baseMealId: null, title: "Chicken plate",
      components: [food("Chicken breast", 300)] } } })], recipe_plan_selections: [selection()] };
    const { body, text } = await agent(rows, { userId: B })();
    expect(text).not.toMatch(/Chicken/);
    expect(body).toMatchObject({ status: "needs_profile", targets: null,
      computedFrom: { planRev: null, settingsRev: null, targetRev: null } });
  });
});
