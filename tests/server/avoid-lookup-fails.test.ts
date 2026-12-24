/** A failed read never turns a food on the Avoid list into an allowed one: search, food details, text, photo and label. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LabelNutrients } from "@/lib/ai/schemas";
import type { PolicyVerdict } from "@/lib/policy/constraints";
import { groundItem } from "@/lib/server/capture";
import { getFoodDetail, searchFoods } from "@/lib/server/catalog";
import { readVerdictProfile } from "@/lib/server/policy-profile";
import { fakeClient } from "@/tests/barcode/fake-client";

const USER = "aaaaaaaa-0000-4000-8000-000000000001", DAY = "2026-12-01T00:00:00.000Z", FOOD = "Rice crackers";
const [CATALOG_REF, OWN_REF, OTHER_REF] = [1, 2, 3].map((n) => `11111111-1111-4111-8111-11111111111${n}`);
const TEXT = "Rice, sunflower oil, salt.";
const LABEL = { name: FOOD, servingGrams: 30, per100g: { energy_kcal: 400 }, ingredientsText: TEXT } as LabelNutrients;

/** The product, the same product as the person's own food, and a second hit far behind it. */
function db(avoid: string[], down: readonly string[], rules: Record<string, unknown> = {}, next = 0.4) {
  const version = { version_label: "v1", is_active: true, imported_at: DAY };
  const text = (id: number) => ({ food_revision_id: id, seq: 1, name: "Rice", allergen_tags: [], raw_text: TEXT });
  const row = { description: FOOD, brand: "Acme", category: null, policy_categories: [], prep_state: null, quality_class: "crowd", quality_flags: [] };
  const hit = { ...row, catalog_food_id: 12, revision_id: 34, source: "off", score: 0.97, pref_status: null };
  return fakeClient({
    catalog_versions: [version], catalog_ingredients: [text(34), text(35)], catalog_portions: [], catalog_food_nutrients: [],
    catalog_food_revisions: [{ ...row, id: 34, catalog_food_id: 12, is_active: true, catalog_foods: { source: "off" },
      catalog_food_nutrients: [], catalog_portions: [], catalog_ingredients: [text(34)] }],
    food_refs: [{ id: CATALOG_REF, kind: "catalog", catalog_food_id: 12 }],
    user_foods: [{ user_id: USER, catalog_food_id: 12, deleted_at: null, food_refs: [{ id: OWN_REF }] }],
    constraint_profiles: [{ user_id: USER, avoid_allergens: [], avoid_food_ref_ids: avoid, banned_categories: [], conditions: [], custom_rules: [], ...rules }],
    user_settings: [], user_dietary_profiles: [], food_allergen_evidence: [], user_allergen_checks: [], food_membership_revisions: [],
  }, { get_or_create_food_ref: down.includes("reference") ? null : CATALOG_REF, food_name_norm: "rice crackers",
    catalog_search: [hit, { ...hit, catalog_food_id: 13, revision_id: 35, description: "Corn crackers", score: next }] }, down).client;
}
async function captured(client: ReturnType<typeof db>, label: LabelNutrients | null, search = searchFoods) {
  const item = { label: FOOD, brand: "Acme", grams: 30, qty: 1, unit: "whole", confidence: 0.9 };
  const { grounded, verdict } = await groundItem(client, USER, item, label, await readVerdictProfile(client, USER), search);
  return { ...verdict, certain: grounded.autoResolved };
}
const PATHS: [string, (client: ReturnType<typeof db>) => Promise<{ verdict: string; reason?: string }>][] = [
  ["search", async (client) => (await searchFoods(client, { q: FOOD }, USER)).hits[0].policy],
  // The details end with an error when the person's mark cannot be read, and then show no verdict at all.
  ["food details", (client) => getFoodDetail(client, 12, USER).then((d) => d.policy, () => ({ verdict: "error" }))],
  ["text or photo", (client) => captured(client, null)],
  ["label", (client) => captured(client, LABEL)],
];
const READS = ["food_refs", "user_foods", "reference"];
const FAILURES = Array.from({ length: 2 ** READS.length }, (_, bits) => READS.filter((_read, i) => bits & (1 << i)));

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

it.each(PATHS)("%s: a food on Avoid is never allowed, whatever read fails", async (_name, verdictOf) => {
  for (const [ref, table] of [[CATALOG_REF, "food_refs"], [OWN_REF, "user_foods"]]) for (const down of FAILURES) {
    const policy = await verdictOf(db([ref], down)), when = `${table} on Avoid, down: ${down.join(", ") || "nothing"}`;
    if ("certain" in policy) expect(policy.certain).toBe(true);
    if (policy.verdict === "error") expect(down, when).toContain("food_refs");
    else if (!down.includes(table)) expect(policy, when).toMatchObject({ verdict: "blocked", reason: "avoid_list" });
    else expect(["blocked", "unverified"], when).toContain(policy.verdict);
  }
});

it.each(PATHS)("%s: says not verified only to a person who avoids foods", async (_name, verdictOf) => {
  for (const down of FAILURES) {
    const { verdict } = await verdictOf(db([], down));
    if (verdict === "error") expect(down).toContain("food_refs"); else expect(verdict, down.join(", ")).toBe("allowed");
  }
  expect(await verdictOf(db([OTHER_REF], []))).toMatchObject({ verdict: "allowed" });
  expect(await verdictOf(db([OTHER_REF], ["user_foods"]))).toMatchObject({ verdict: "unverified" });
});

it("tells the capture that the Avoid list was not read in full", async () => {
  const flag = async (avoid: string[], down: string[]) => (await searchFoods(db(avoid, down), { q: FOOD }, USER)).avoidUnread;
  expect([await flag([OTHER_REF], ["food_refs"]), await flag([OTHER_REF], []), await flag([], ["food_refs"])]).toEqual([true, undefined, undefined]);
});

it("a certain match keeps what search found, and a label still answers what search left open", async () => {
  const says = (policy: PolicyVerdict, next = 0.4): typeof searchFoods => async (_client, ...rest) => {
    const found = await searchFoods(db([], [], {}, next), ...rest);
    return { ...found, hits: found.hits.map((hit) => ({ ...hit, policy })) };
  };
  const blocked = says({ verdict: "blocked", reason: "allergen:peanut" }), open = says({ verdict: "unverified" });
  const run = async (search: typeof searchFoods, label: LabelNutrients | null, down: string[] = []) => (await captured(db([], down), label, search)).verdict;
  expect([await run(blocked, null), await run(blocked, LABEL), await run(blocked, null, ["catalog_ingredients"])]).toEqual(["blocked", "blocked", "blocked"]);
  expect([await run(open, null), await run(open, LABEL)]).toEqual(["unverified", "allowed"]);
  // Two close hits: the first one may be another product, so its verdict says nothing about this food.
  expect(await captured(db([], []), null, says({ verdict: "blocked", reason: "allergen:peanut" }, 0.96))).toMatchObject({ verdict: "allowed", certain: false });
});

it("a block from search never says that an allergen is absent from a label that does not tell", async () => {
  const rules = { avoid_allergens: ["egg", "sesame"], custom_rules: [{ id: OTHER_REF, kind: "ingredient", text: "rice" }] };
  const label = { ...LABEL, name: "Crackers", ingredientsText: "Tomato, beans, onion." };
  const says = (policy: PolicyVerdict): typeof searchFoods => async (...args) => {
    const found = await searchFoods(...args);
    return { ...found, hits: found.hits.map((hit) => ({ ...hit, policy })) };
  };
  const own = await captured(db([], [], rules), label, says({ verdict: "unverified" })), both = await captured(db([], [], rules), label);
  expect([own.verdict, both.verdict, both.reason]).toEqual(["unverified", "blocked", "rule:custom_ingredient:rice"]);
  expect(both.allergens).toEqual(own.allergens);
  expect(both.allergens).toContainEqual(expect.objectContaining({ allergen: "egg", outcome: "unknown" }));
  const named = await captured(db([], [], rules), label, says({ verdict: "blocked", reason: "allergen:egg", allergens: [
    { allergen: "egg", outcome: "present", text: "Contains egg", checkable: false }, { allergen: "sesame", outcome: "absent", text: "No sesame listed", checkable: false }] }));
  expect(named.allergens).toMatchObject([{ allergen: "egg", outcome: "present" }, { allergen: "sesame", outcome: "unknown" }]);
});
