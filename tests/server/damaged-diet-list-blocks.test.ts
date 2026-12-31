/** A damaged list of diet choices clears nothing, and the choices that can still be read keep blocking and marking. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { judgePlanFood } from "@/lib/coach/plan-item-policy";
import { logCommitPolicyIssues, markLoggedActions } from "@/lib/coach/log-policy";
import { loadSuggestionEvidence } from "@/lib/coach/suggest-policy";
import { EMPTY_PROFILE } from "@/lib/policy/constraints";
import { evaluateNearbyLunch } from "@/lib/shopping/nearby-lunch";
import { shoppingRuleMark, type MarkableItem } from "@/lib/shopping/rule-marks";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
import { stubClient } from "@/tests/recipes/_support";
import { A, worldTables } from "@/tests/helpers/world-fixtures";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/server/admin", () => ({ adminClient: () => db.client }));
vi.mock("@/lib/server/constraints", async (orig) => ({ ...(await orig<object>()),
  getRuleReviewStatus: vi.fn(async () => ({ required: false })) }));
const { loadShoppingRuleContext } = await import("@/lib/server/shopping-rule-marks");
const { eligibleFoods } = await import("@/lib/server/eligible-foods");
const { storedEntryFlags } = await import("@/lib/server/log");
const { readMenuProfile, screenMenu } = await import("@/lib/server/plan-menu");

const DAMAGED: [string, unknown][] = [["an unknown name", ["vegetarian", "vegetariann"]], ["a number", ["vegetarian", 3]]];
const line = (name: string, foodRefId: string | null, foodDbId: string | null = null): MarkableItem =>
  ({ name, identity: { foodRefId, foodDbId, catalogFoodRevisionId: null, purchaseState: "as_purchased", variantKey: "default" } });
const CHICKEN = line("Chicken breast, roasted", "ref-chicken"), BREAD = line("Bread, whole-wheat", "ref-bread");
const BUNDLED = line("Chicken breast, roasted", null, "chicken-breast-roasted");
const item = (foodRefId: string, name: string) => ({ name, foodRefId, catalogFoodRevisionId: null, grams: 100, kcalPer100g: 165,
  proteinPer100g: 31, carbsPer100g: 0, fatPer100g: 4, verdict: "allowed" as const, marks: [] });

let tables: Record<string, Row[]>;
const use = (flags: unknown) => {
  tables = worldTables();
  tables.user_settings = tables.user_settings.map((r) => ({ ...r, diet_prefs: { flags } }));
  const fake = fakeDb(tables), from = fake.client.from.bind(fake.client);
  // The double has no `or`, which the facet read uses. No facet is stored here.
  const client = { rpc: fake.client.rpc, from: (table: string) => (table === "food_facets" ? stubClient().from(table) : from(table)) } as never;
  db.client = client;
  return client as ReturnType<typeof fakeDb>["client"];
};
const evidenceFor = (...refs: string[]) =>
  loadSuggestionEvidence(A, refs.map((foodRefId) => ({ foodRefId, catalogFoodRevisionId: null })), { needsNoCook: false });
const menuPicks = async (client: ReturnType<typeof use>) => {
  const dishes = ["Chicken breast", "Garden salad"].map((name) => ({ name, kcal: 600, protein: 30, carbs: 40, fat: 15, tip: null, check: null, ingredients: [name] }));
  return (await screenMenu(A, dishes, 600, await readMenuProfile(client, A), async () => [])).map((p) => [p.name, p.check]);
};
beforeEach(() => { for (const m of ["info", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {}); });

describe.each(DAMAGED)("a vegetarian list damaged by %s", (_kind, flags) => {
  it("still blocks meat on the shopping list and at lunch, and clears nothing", async () => {
    const context = await loadShoppingRuleContext(use(flags), A, [CHICKEN, BREAD]);
    for (const meat of [CHICKEN, BUNDLED]) expect(shoppingRuleMark(meat, context)).toMatchObject({ verdict: "blocked" });
    for (const other of [BREAD, line("Tofu", null, "tofu-firm"), { name: "Bread", identity: null }])
      expect(shoppingRuleMark(other, context)).toMatchObject({ verdict: "unknown" });
    const lunch = evaluateNearbyLunch({ ruleContext: context, liveMenuFeedConnected: true, request: { areaKind: "zip", areaQuery: "00000",
      candidates: ["Chicken breast", "Garden salad"].map((name, i) => ({ id: String(i), venueName: "Cafe", itemName: name, ingredients: [name],
        ingredientsVerified: true, menuClaims: [], priceUsd: 10, distanceMeters: 10, isOpen: true, menuUpdatedAt: new Date().toISOString(),
        sourceLabel: "Menu" })) } } as never);
    expect([lunch.eligible.length, lunch.excluded.length, lunch.needsVerification.length]).toEqual([0, 1, 1]);
  });

  it("still flags meat in the log and on the coach's card, and calls the rest unread", async () => {
    use(flags);
    const evidence = await evidenceFor("ref-chicken", "ref-bread");
    const issues = logCommitPolicyIssues(EMPTY_PROFILE, ["ref-chicken", "ref-bread"].map((food_ref_id) => ({ food_ref_id }) as never),
      [0, 1].map(() => ({ foodRefId: "", allergenTags: null, category: null, onEatsList: false, onAvoidList: false, preferenceFlags: [] })), evidence);
    expect(issues.filter((i) => i.path === "items.0").map((i) => i.message)).toEqual([expect.stringMatching(/^blocked:/)]);
    expect(issues.filter((i) => i.path === "items.1").map((i) => i.message)).toContainEqual(expect.stringContaining("food_rules"));
    const card = await markLoggedActions(A, [{ kind: "log_meal", actionId: "a",
      items: [item("ref-chicken", "Chicken breast, roasted"), item("ref-bread", "Bread, whole-wheat")] } as never], EMPTY_PROFILE, { evidence });
    expect((card.actions[0] as never as { items: { verdict: string }[] }).items.map((i) => i.verdict)).toEqual(["blocked", "unverified"]);
  });

  it("still flags meat when a stored log entry is judged", async () => {
    const client = use(flags);
    tables.log_items = ["ref-chicken", "ref-bread"].map((food_ref_id, seq) =>
      ({ id: `item-${seq}`, entry_id: "entry", seq, food_ref_id, qty: 1, unit: "g", grams: 100 }));
    const issues = await storedEntryFlags(client, A, "entry");
    const at = (n: number) => issues.filter((i) => i.path === `items.${n}`).map((i) => i.message);
    expect(at(0)).toContainEqual(expect.stringMatching(/^blocked:/));
    expect(at(1).some((m) => m.startsWith("blocked:"))).toBe(false);
    expect(at(1)).not.toEqual([]);
  });

  it("still leaves meat off the picks from a restaurant menu, and says check it for the rest", async () => {
    expect(await menuPicks(use(flags))).toEqual([["Garden salad", "Check it against your food rules"]]);
  });

  it("still says blocked in a plan and in the list of eligible foods, and allows nothing", async () => {
    const client = use(flags);
    const evidence = await evidenceFor("ref-chicken", "ref-bread");
    expect([item("ref-chicken", "Chicken"), item("ref-bread", "Bread")].map((f) => judgePlanFood(f, evidence, EMPTY_PROFILE).verdict))
      .toEqual(["blocked", "unverified"]);
    const found = await eligibleFoods(client, A);
    expect([found.eligibleRefIds, found.preferenceFlags]).toEqual([[], undefined]);
    expect(Object.fromEntries(found.excluded.map((r) => [r.refId, r.verdict]))).toEqual({ "ref-chicken": "blocked", "ref-bread": "unknown" });
  });
});

it("clears no dish of a restaurant menu when the only choice has a name that this app does not know", async () => {
  expect(await menuPicks(use(["a_newer_rule"]))).toEqual(["Chicken breast", "Garden salad"].map((name) => [name, "Check it against your food rules"]));
  expect(await menuPicks(use([]))).toEqual([["Chicken breast", null], ["Garden salad", null]]);
});
