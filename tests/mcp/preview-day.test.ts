/** `preview_day`: saved plates through the phone's resolver, with revision stamps and no invented slots. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOOL_SCOPES } from "@/lib/mcp/registry";
import type { DbRow } from "../server/_helpers";
import {
  MCP_A as A, MCP_AT as AT, MCP_B as B, MCP_MACROS as MACROS, MCP_PLAN_DATE as DATE,
  makeScopedMcpAgent, mcpFood, mcpTarget, planRow as plan,
} from "./_helpers";

const access = vi.hoisted(() => ({ recipes: false, marks: vi.fn() }));
vi.mock("@/lib/server/recipe-access", () => ({ recipeAccessEnabled: () => access.recipes }));
vi.mock("@/lib/server/recipe-candidates", () => ({ acceptedSelectionRuleMarks: access.marks }));

type Slot = DbRow & { slot: string; state: string };
const food = (name: string, kcal: number) => mcpFood(name, kcal, "protein");
const TARGET = mcpTarget(A, { kcal_train: 2000, kcal_rest: 2000, kcal_min: 1200,
  protein_g_min: 80, fat_g_min: 50, carb_g_min: 80, protein_g: 110, carb_g: 210, fat_g: 80, mode: "grams" });
const SETTINGS = { user_id: A, rev: 9, time_zone: "UTC", meals_per_day: 3 };
const FOODS = {
  user_foods: [{ id: "f1", user_id: A, name: "Chicken breast", per_100g: { energy_kcal: { amount: 165 },
    protein: { amount: 31 }, carbohydrate: { amount: 0 }, fat_total: { amount: 4 } }, created_at: AT }],
  food_refs: [{ id: "r1", user_food_id: "f1", kind: "user" }],
  user_food_prefs: [{ user_id: A, food_ref_id: "r1", status: "eats", role: "protein", updated_at: AT }],
};
const sel = (fields: DbRow = {}): DbRow => ({ user_id: A, id: "s1", local_date: DATE, slot_id: "meal-2",
  recipe_id: "bowl", recipe_revision_id: "bowl-rev-1", recipe_name: "Chicken bowl", serving_fraction: 1,
  ingredient_snapshot: [{ name: "chicken" }], plan_revision: 1, accepted_at: AT, superseded_at: null,
  nutrition_snapshot: { kcal: { value: 620 }, protein: { value: 45 }, carbs: { value: 60 }, fat: { value: 18 } }, ...fields });
const agent = (rows: Record<string, DbRow[]>, { userId = A, failing = "" } = {}) => {
  const call = makeScopedMcpAgent({ user_settings: [SETTINGS], target_profiles: [TARGET], ...FOODS, ...rows }, {
    userId, failing, recordWrites: true,
    filter: (r, q) => (r.user_id === undefined || r.user_id === userId)
      && (!q.get("local_date")?.startsWith("eq.") || r.local_date === q.get("local_date")!.slice(3)),
  });
  return async (args: DbRow = { date: DATE }) => {
    const out = await call("preview_day", args);
    return { ...out, at: (slot: string) => (out.body.slots as Slot[] | undefined)?.find((r) => r.slot === slot) };
  };
};

beforeEach(() => { access.recipes = false; access.marks.mockReset(); });
afterEach(() => vi.useRealTimers());

describe("preview_day", () => {
  it("needs read scope, returns saved plates, leaves unsaved slots empty, and ignores time-only snapshots", async () => {
    expect(TOOL_SCOPES).toMatchObject({ preview_day: "read" });
    const { body, at } = await agent({ plan_days: [plan({ slot_notes: { "meal-1": "extra lemon" }, item_overrides: {
      "meal-1": { baseMealId: null, title: "Chicken plate", components: [food("Chicken breast", 300)], time: "08:15" },
      "meal-3": { baseMealId: null, components: [], cleared: true } } })] })();
    expect(body).toMatchObject({ date: DATE, status: "ready", targets: MACROS,
      computedFrom: { planRev: 3, settingsRev: 9, targetRev: 4 } });
    expect(at("meal-1")).toMatchObject({ state: "planned", name: "Chicken plate", time: "08:15", kcal: 300,
      protein: 30, note: "extra lemon", items: [{ name: "Chicken breast", qty: 1, unit: "whole", kcal: 300 }] });
    expect(at("meal-3")).toMatchObject({ state: "cleared", name: null, kcal: null, items: [] });

    const empty = await agent({ plan_days: [] })();
    expect(empty.body).toMatchObject({ computedFrom: { planRev: null }, complete: false });
    expect(empty.body.slots).toHaveLength(3);
    for (const s of empty.body.slots as Slot[]) expect(s).toMatchObject({ state: "chosen_on_phone", name: null, kcal: null, items: [] });
    const timeOnly = await agent({ plan_days: [plan({ item_overrides: { "meal-1": {
      baseMealId: "generated:1", followPlan: true, time: "07:30", components: [food("Old plate", 400)] } } })] })();
    expect(timeOnly.at("meal-1")).toMatchObject({ state: "chosen_on_phone", time: "07:30", kcal: null });
  });

  it("marks Avoid/unknown, reports eaten slots, accepted recipes, undone ticks, and live Avoid precedence", async () => {
    const avoid = await agent({ plan_days: [plan({ item_overrides: {
      "meal-1": { baseMealId: null, components: [food("Chicken breast", 300)] },
      "meal-2": { baseMealId: null, components: [food("Mystery bar", 200)] } } })],
    user_food_prefs: [{ ...FOODS.user_food_prefs[0], status: "avoid" }] })();
    expect([avoid.at("meal-1")?.ruleMark, avoid.at("meal-2")?.ruleMark]).toMatchObject([{ verdict: "blocked" }, { verdict: "unknown" }]);

    const eaten = await agent({ plan_days: [plan({ eaten_slots: {
      "meal-1": { eaten_at: AT, changed_at: AT }, "meal-3": { eaten_at: AT, changed_at: AT },
      "meal-2": { eaten_at: AT, changed_at: AT, consumed: { baseMealId: "recipe:fixture-1", title: "Fixture bowl",
        components: [mcpFood("Fixture bowl", 595)] } } } })],
    log_entries: [{ user_id: A, local_date: DATE, id: "log-3", slot: "meal-3", eaten_at: AT, note: null, log_items: [] }] })();
    expect(eaten.at("meal-1")).toMatchObject({ state: "eaten", kcal: null, caveat: "nutrition_unknown" });
    expect(eaten.at("meal-2")).toMatchObject({ state: "eaten", name: "Fixture bowl", kcal: 595 });
    expect(eaten.at("meal-3")).toMatchObject({ state: "eaten", kcal: null, counted_in_log: true });

    const rows = { plan_days: [], recipe_plan_selections: [sel()] };
    access.marks.mockResolvedValue(new Map([["s1", null]]));
    expect((await agent(rows)()).at("meal-2")).toMatchObject({ state: "chosen_on_phone" });
    expect(access.marks).not.toHaveBeenCalled();
    access.recipes = true;
    expect((await agent(rows)()).at("meal-2")).toMatchObject({ state: "planned", name: "Chicken bowl", kcal: 620, ruleMark: null });
    access.marks.mockResolvedValue(new Map([["s1", { verdict: "blocked", reason: "chicken" }]]));
    expect((await agent(rows)()).at("meal-2")).toMatchObject({ ruleMark: { verdict: "blocked" } });
    access.marks.mockResolvedValue(new Map());
    expect((await agent(rows)()).at("meal-2")).toMatchObject({ ruleMark: { verdict: "unknown" } });

    access.marks.mockResolvedValue(new Map([["s1", null]]));
    const undone = await agent({ ...rows, plan_days: [plan({ eaten_slots: { "meal-2": { eaten_at: null, changed_at: AT } } })] })();
    expect(undone.at("meal-2")).toMatchObject({ state: "planned", name: "Chicken bowl", kcal: 620 });

    const edited = { baseMealId: "recipe:bowl-rev-1", title: "Edited bowl",
      components: [{ ...food("Peanuts", 400), foodKey: "old-format" }] };
    const editedRows = { plan_days: [plan({ item_overrides: { "meal-2": edited } })],
      user_foods: [{ ...FOODS.user_foods[0], name: "Peanuts" }], user_food_prefs: [{ ...FOODS.user_food_prefs[0], status: "avoid" }] };
    const alone = (await agent(editedRows)()).at("meal-2");
    expect(alone).toMatchObject({ name: "Edited bowl", ruleMark: { verdict: "unknown" } });
    const beside = await agent({ ...editedRows, recipe_plan_selections: [sel({ baseline_override: edited })] })();
    expect(access.marks).toHaveBeenCalled();
    expect(beside.at("meal-2")).toEqual(alone);
    const liveAvoid = await agent({ recipe_plan_selections: [sel({ ingredient_snapshot: [{ name: "Chicken breast" }] })],
      user_food_prefs: [{ ...FOODS.user_food_prefs[0], status: "avoid" }] })();
    expect(liveAvoid.at("meal-2")).toMatchObject({ name: "Chicken bowl", ruleMark: { verdict: "blocked" } });
  });

  it("uses account day, shows extra slots without settings, handles bad inputs, and isolates accounts", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-13T03:00:00Z") });
    const day = (time_zone: string | null, failing = "") => agent({ user_settings: [{ ...SETTINGS, time_zone }] }, { failing })({});
    expect((await day("America/Los_Angeles")).body.date).toBe(DATE);
    expect([(await day(null)).body.date, (await day("Mars/Base")).body.date]).toEqual(["2026-12-13", "2026-12-13"]);
    const err = await day("America/Los_Angeles", "user_settings:time_zone");
    expect({ isError: err.isError, body: err.body }).toEqual({ isError: true, body: { error: "unavailable" } });

    const extraDay = plan({ eaten_slots: { "meal-5": { eaten_at: AT, changed_at: AT } }, item_overrides: {
      "meal-2": { baseMealId: null, title: "Fixture plate", components: [food("Fixture food", 595)] },
      "meal-5": { baseMealId: null, title: "Late plate", components: [food("Late food", 210)] } } });
    expect((await agent({ plan_days: [extraDay] })()).at("meal-5")).toMatchObject({ state: "eaten", name: "Late plate", kcal: 210 });
    const fresh = await agent({ plan_days: [extraDay], user_settings: [], target_profiles: [] })();
    expect(fresh.body.status).toBe("needs_profile");
    expect(fresh.at("meal-2")).toMatchObject({ state: "planned", name: "Fixture plate", kcal: 595 });
    expect(fresh.at("meal-5")).toMatchObject({ state: "eaten", name: "Late plate", kcal: 210 });

    const rulesErr = await agent({}, { failing: "constraint_profiles" })();
    expect({ isError: rulesErr.isError, error: rulesErr.body.error }).toEqual({ isError: true, error: "internal" });
    expect(rulesErr.text).not.toContain("secret");
    expect(await agent({ plan_days: [plan({ item_overrides: { "meal-1": { components: "x" } } })] })())
      .toMatchObject({ isError: true, body: { error: "plan_unreadable" } });
    expect((await agent({})({ date: DATE, userId: B })).body).toEqual({ error: "invalid_arguments" });
    expect((await agent({})({ date: "12/12/2026" })).body).toEqual({ error: "invalid_arguments" });

    access.recipes = true;
    access.marks.mockResolvedValue(new Map());
    const other = await agent({ plan_days: [plan({ item_overrides: { "meal-1": { baseMealId: null,
      title: "Chicken plate", components: [food("Chicken breast", 300)] } } })], recipe_plan_selections: [sel()] }, { userId: B })();
    expect(other.text).not.toMatch(/Chicken/);
    expect(other.body).toMatchObject({ status: "needs_profile", targets: null,
      computedFrom: { planRev: null, settingsRev: null, targetRev: null } });
  });

  it.each(["user_settings", "plan_days", "recipe_plan_selections", "user_foods", "target_profiles", "log_entries",
    "user_food_prefs", "food_refs"])("fails as unavailable when %s cannot be read", async (failing) => {
    access.recipes = true;
    const { isError, body, text } = await agent({}, { failing })();
    expect({ isError, body }).toEqual({ isError: true, body: { error: "unavailable" } });
    expect(text).not.toContain("secret");
  });
});
