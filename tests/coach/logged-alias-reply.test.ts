import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoachAction } from "@/lib/coach/actions";
import type { FoodHit } from "@/lib/coach/executors";
import { withoutLogConfirmations } from "@/lib/coach/log-confirmation";
import { fakeDb } from "./_w4c2_db";

const policy = vi.hoisted(() => ({ grounded: [] as CoachAction[] }));
vi.mock("@/lib/server/coach-role-advice", () => ({
  applyGroundedActionPolicies: async (_a: unknown, _u: string, actions: CoachAction[]) => {
    policy.grounded = actions; return { actions, logNotices: [], recipeRefusals: [] }; } }));
const { runTurn } = await import("@/tests/coach/fixtures/run-turn");

beforeEach(() => { vi.stubEnv("COACH_ENABLED", "1"); vi.stubEnv("TYPESAFE_API_KEY", ""); policy.grounded = []; });
afterEach(() => vi.unstubAllEnvs());

const REF = (n: number) => `3f1b1a2c-0000-4000-8000-00000000000${n}`;
const hit = (name: string, n: number, allergenTags: string[]): FoodHit => ({ name, foodRefId: REF(n), catalogFoodRevisionId: n,
  brand: null, kcalPer100g: 100, proteinPer100g: 10, carbsPer100g: 10, fatPer100g: 2, prefStatus: "eats", allergenTags, category: [],
  checkedAllergens: ["gluten", "dairy"] });
const run = (text: string, reply: string, actions: unknown[], search: FoodHit[], scan: FoodHit[], allergens: string[] = []) =>
  runTurn(fakeDb({ tables: { constraint_profiles: [{ avoid_allergens: allergens, avoid_food_ref_ids: [], banned_categories: [], custom_rules: [] }] } }).client,
    fakeDb().client, "u1", { threadId: null, messageId: REF(9), text },
    { generate: vi.fn().mockResolvedValueOnce({ kind: "final", text: reply, actions }) as never, now: () => 0, newId: () => REF(8),
      ports: { searchFoods: async () => search }, replyCheck: { searchFoods: async () => scan, profileRules: async () => null } });

describe("already-eaten logs survive catalog aliases; false list claims do not", () => {
  it("keeps grounded forbidden/quantified logs and still scans trailing advice", async () => {
    const r1 = await run("log 100 g of Smoked tofu", "Logged 100 g of smoked tofu for lunch.",
      [{ kind: "log_meal", date: "2026-11-15", slot: "meal-2", title: "Smoked tofu", at: "12:00", items: [{ name: "Smoked tofu", grams: 100 }] }],
      [hit("Smoked tofu", 1, ["soy"])], [hit("Tofu, firm", 2, ["soy"])], ["soy"]);
    expect(policy.grounded).toMatchObject([{ kind: "log_meal", flagged: ["Smoked tofu"],
      items: [{ name: "Smoked tofu", grams: 100, foodRefId: REF(1), verdict: "blocked" }] }]);
    expect(r1.actions).toHaveLength(1);

    const rice = hit("Rice, white, cooked", 3, []);
    const r2 = await run(`log 1 g of ${rice.name}`, "Logged 1 g of white rice.",
      [{ kind: "log_meal", date: "2026-11-15", slot: "meal-2", title: rice.name, at: "12:00", items: [{ name: rice.name, grams: 1 }] }],
      [rice], [rice], ["gluten", "dairy"]);
    expect(policy.grounded).toMatchObject([{ kind: "log_meal", items: [{ name: rice.name, grams: 1, foodRefId: REF(3), verdict: "allowed" }] }]);
    expect(r2.actions).toHaveLength(1);

    for (const [name, gHit, sHit, reply] of [
      ["Smoked tofu", hit("Smoked tofu", 1, ["soy"]), hit("Tofu, firm", 2, ["soy"]), "Logged 100 g of smoked tofu for lunch. Try tofu for dinner."],
      ["Tofu", hit("Tofu", 1, ["soy"]), hit("Tofu", 1, ["soy"]), "Logged 100 g tofu for lunch. Try tofu for dinner."],
    ] as const) {
      policy.grounded = [];
      const r = await run(`log 100 g of ${name}`, reply,
        [{ kind: "log_meal", date: "2026-11-15", slot: "meal-2", title: name, at: "12:00", items: [{ name, grams: 100 }] }],
        [gHit], [sHit], ["soy"]);
      expect(policy.grounded).toHaveLength(1);
      expect(r.actions).toMatchObject([{ kind: "log_meal", slot: "meal-2", at: "12:00", items: [{ foodRefId: REF(1), grams: 100 }] }]);
      expect(r.messages.at(-1)?.content).not.toContain("Try tofu");
    }
  });

  it("blocks false list confirmations and mismatched Avoid removal claims", async () => {
    const r1 = await run("add tofu to my eats list", "Added tofu to your Favored list. Anything else?",
      [{ kind: "add_to_eats", name: "tofu" }], [], []);
    expect(r1.actions).toEqual([]); expect(r1.messages.at(-1)?.content).not.toContain("Added tofu");
    for (const t of ["Tofu is on your Avoid list now. Anything else?", "Tofu is no longer on your Avoid list. Anything else?"]) {
      const r = await run("add tofu to my avoid list", t, [{ kind: "add_to_avoid", name: "Tofu" }], [], []);
      expect(r.actions).toEqual([]); expect(r.messages.at(-1)?.content).toContain("could not find");
      expect(r.messages.at(-1)?.content).not.toMatch(/is on your Avoid|no longer/);
    }
    const r4 = await run("add tofu to my avoid list", "Tofu is no longer on your Avoid list.",
      [{ kind: "add_to_avoid", name: "Tofu" }], [hit("Tofu", 1, [])], []);
    expect(r4.actions[0]?.kind).toBe("add_to_avoid"); expect(r4.messages.at(-1)?.content).not.toContain("no longer");
  });
});

describe("withoutLogConfirmations identity & quantity binding", () => {
  const item = { name: "Rice, white, cooked", foodRefId: REF(3), grams: 1 };
  const ev = { [item.name]: { foodRefId: REF(3), allergenTags: [], category: [], onEatsList: true, onAvoidList: false } };
  it("exempts only exact matching food identity, quantity, occasion, and multi-item sets", () => {
    const t = "Logged 1 g of white rice.";
    expect(withoutLogConfirmations(t, [], ev)).toBe(t);
    expect(withoutLogConfirmations(t, [item], {})).toBe(t);
    expect(withoutLogConfirmations(t, [{ ...item, foodRefId: REF(4) }], ev)).toBe(t);
    for (const s of ["Logged 2 g of white rice.", "Logged 1 g of shrimp.", "Logged 1 g of white rice and try shrimp.",
      "Logged 1 g of white rice, then have tofu."]) expect(withoutLogConfirmations(s, [item], ev)).toBe(s);
    const clause = "Logged 1 g of rice then try shrimp.";
    expect(withoutLogConfirmations(clause, [{ ...item, name: "rice then try shrimp" }], ev)).toBe(clause);
    const milk = { name: "Milk, 2%", foodRefId: REF(4), grams: 250 };
    expect(withoutLogConfirmations("Logged 250 g of 2% milk.", [milk], { [milk.name]: { ...ev[item.name], foodRefId: milk.foodRefId } })).toBe("");
    const extra = "Logged 1 g of rice with shrimp.";
    expect(withoutLogConfirmations(extra, [{ name: "rice with shrimp", foodRefId: REF(3), grams: 1 }], ev)).toBe(extra);
    const long = { name: "Chicken, broilers or fryers, breast, meat only, cooked, roasted", foodRefId: REF(5), grams: 100 };
    expect(withoutLogConfirmations(`Logged 100 g of ${long.name}.`, [long], { [long.name]: { ...ev[item.name], foodRefId: long.foodRefId } })).toBe("");
    const empty = "Logged 1 g of rice.";
    expect(withoutLogConfirmations(empty, [{ name: "Rice", foodRefId: "", grams: 1 }], { Rice: { ...ev[item.name], foodRefId: "" } })).toBe(empty);
    const known = { ...item, slot: "meal-4", occasion: "lunch" };
    expect(withoutLogConfirmations("Logged 1 g of white rice for lunch.", [known], ev)).toBe("");
    expect(withoutLogConfirmations("Logged 1 g of white rice for dinner.", [known], ev)).toBe("Logged 1 g of white rice for dinner.");
    expect(withoutLogConfirmations("Logged 1 g of white rice for lunch.", [{ ...item, slot: "meal-2" }], ev)).toBe("Logged 1 g of white rice for lunch.");
    const tofu = { name: "Tofu", foodRefId: REF(4), grams: 100, occasion: "lunch" };
    const multi = "Logged 100 g tofu and 150 g white rice for lunch.";
    expect(withoutLogConfirmations(multi, [tofu, { ...item, grams: 150, occasion: "lunch" }], { ...ev, Tofu: { ...ev[item.name], foodRefId: REF(4) } })).toBe("");
    expect(withoutLogConfirmations(multi, [tofu], { ...ev, Tofu: { ...ev[item.name], foodRefId: REF(4) } })).toBe(multi);
  });
});
