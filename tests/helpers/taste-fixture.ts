/** Phase 18 W3 acceptance fixture: account A's 30-day history with account B canaries. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SuggestionEvidence, SuggestionFoodEvidence } from "@/lib/coach/suggest-policy";
import { readAvoidList } from "@/lib/server/avoid-list";
import type { PolicyProfile } from "@/lib/server/policy-profile";
import type { TastePorts } from "@/lib/server/taste-admission";
import type { MixedDishInput } from "@/lib/server/taste-history";
import { fakeDb, type Row } from "@/tests/helpers/occasion-fake-db";
export const [A, B] = ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
export const [LIST_A, LIST_B] = ["a1a1a1a1-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "b1b1b1b1-bbbb-4bbb-8bbb-bbbbbbbbbbbb"];
export const TODAY = "2026-10-06";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const catRef = (catalogId: number) => uuid(catalogId);
export const REF = { c901: catRef(901), c902: catRef(902), c903: catRef(903), c904: catRef(904), c906: catRef(906),
  dal: uuid(1001), bSecret: uuid(1002), creamy: uuid(1003) };
export const FOOD = { dal: uuid(2001), bSecret: uuid(2002) };
export const NOW = new Date("2026-10-06T15:00:00Z");
export const day = (n: number) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const MACROS = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
const CATALOG: [number, string, string, string][] = [
  [901, "fdc_sr_legacy", "171477", "Chicken, broilers or fryers, breast, meat only, cooked, roasted"],
  [902, "fdc_sr_legacy", "173944", "Bananas, raw"], [903, "fdc_branded", "0001", "Greek yogurt, vanilla, Oikos"],
  [904, "fdc_fndds", "58106", "Lasagna with meat"], [906, "fdc_sr_legacy", "999906", "Bananas, ripe and slightly ripe, raw"],
];
let seq = 0;
function entry(userId: string, age: number, slot: string, items: [string, number | null][], extra: Row = {}) {
  const [id, d] = [`entry-${userId.slice(0, 1)}-${seq += 1}`, day(age)];
  return { entry: { id, user_id: userId, local_date: d, slot, deleted_at: null, note: "secret note", eaten_at: `${d}T12:00:00Z`, ...extra },
    items: items.map(([food_ref_id, grams]) => ({ entry_id: id, food_ref_id, grams })) };
}
type RLine = [string, number | null, string?, string?];
const comp = (name: string, qty: number, unit: string, foodKey?: string) =>
  ({ name, qty, unit, role: "free", macros: MACROS, ...(foodKey ? { foodKey } : {}) });
const consumed = (rev: string, qty: number) => ({ eaten_at: "2026-09-21T12:30:00Z", changed_at: "2026-09-21T12:30:00Z",
  history_epoch: "11111111-1111-4111-8111-111111111111",
  consumed: { baseMealId: `recipe:${rev}`, title: "Recipe", components: [comp("Recipe", qty, "whole")] } });
const ticked = { eaten_at: "2026-10-01T08:00:00Z", changed_at: "2026-10-01T08:00:00Z" };
const sl = (u: string, pid: string, origin: string, name: string, ref: string | null, age: number, del: string | null = null, rev = 1) =>
  ({ user_id: u, period_id: pid, origin, name, identity: ref ? { foodRefId: ref } : null, deleted_at: del, rev,
    updated_at: `${day(age)}T10:00:00.000Z` });
export function tasteTables(): Record<string, Row[]> {
  seq = 0;
  const logs = [
    ...Array.from({ length: 10 }, (_, i) => entry(A, i * 3, "meal-1", [[REF.c902, 118]])),
    ...[1, 2, 5, 8].map((age) => entry(A, age, "meal-2", [[REF.c901, 150]])), entry(A, 9, "meal-4", [[REF.c901, 5]]),
    ...[4, 10, 20].map((age) => entry(A, age, "meal-3", [[REF.dal, null]])),
    ...[6, 7].map((age) => entry(A, age, "meal-1", [[REF.c903, 170]])), entry(A, 12, "meal-3", [[REF.c904, 300]]),
    entry(A, 15, "meal-2", [[REF.c901, 130]]), entry(A, 15, "meal-2", [[REF.c901, 130]]),
    entry(B, 1, "meal-2", [[REF.bSecret, 200], [REF.c901, 150]]), entry(B, 3, "meal-1", [[REF.c902, 118]]),
  ];
  const planDays: Row[] = [];
  const planDay = (userId: string, age: number) => {
    let row = planDays.find((r) => r.user_id === userId && r.local_date === day(age));
    if (!row) planDays.push(row = { user_id: userId, local_date: day(age), item_overrides: {}, eaten_slots: {} });
    return row as { item_overrides: Row; eaten_slots: Row };
  };
  const tick = (u: string, age: number, components: Row[]) => {
    const row = planDay(u, age); row.item_overrides["meal-5"] = { baseMealId: "gen", components }; row.eaten_slots["meal-5"] = ticked;
  };
  for (let age = 0; age < 5; age += 1) tick(A, age, [comp("Chicken breast", 4, "oz", "catalog:901"),
    comp("Banana", 1, "whole", "food:banana"), comp("Lemon", 1, "whole", "food:lemon")]);
  for (let age = 5; age < 10; age += 1) tick(A, age, [comp("Mom's dal", 1, "cup"), comp("Greek yogurt, plain", 170, "g")]);
  planDay(A, 11).item_overrides["meal-5"] = { baseMealId: null, components: [comp("Banana", 1, "whole")], cleared: true };
  planDay(A, 11).eaten_slots["meal-5"] = ticked;
  planDay(A, 13).item_overrides["meal-5"] = { baseMealId: "gen", components: [comp("Banana", 1, "whole")] };
  planDay(A, 15).eaten_slots["meal-2"] = consumed("rev-1", 1); planDay(A, 22).eaten_slots["meal-3"] = consumed("rev-2", 2);
  tick(B, 2, [comp("B secret stew", 300, "g", `food:${FOOD.bSecret}`)]);
  const sel = (u: string, age: number, slot_id: string, rev: string, xs: RLine[]) => ({ user_id: u, local_date: day(age),
    slot_id, recipe_revision_id: rev, serving_fraction: 1, superseded_at: null,
    ingredient_snapshot: xs.map(([name, grams, ref, db], i) =>
      ({ seq: i + 1, name, foodRefId: ref ?? null, foodDbId: db ?? null, grams, quantity: 1, unit: "g" })) });
  return {
    log_entries: logs.map((l) => l.entry), log_items: logs.flatMap((l) => l.items), plan_days: planDays,
    recipe_plan_selections: [
      sel(A, 15, "meal-2", "rev-1", [["Chicken breast", 120, REF.c901], ["Broccoli", 80, undefined, "broccoli-cooked"],
        ["Olive oil", 5, undefined, "olive-oil"], ["Lemon", 20, undefined, "lemon"]]),
      sel(A, 22, "meal-3", "rev-2", [["Egg noodles", 100, undefined, "egg-noodles-cooked"],
        ["Spinach", 30, undefined, "spinach-raw"], ["Salt", null]]),
      sel(B, 15, "meal-2", "rev-1", [["B secret stew", 400]]),
    ],
    shopping_periods: [{ id: LIST_A, user_id: A, deleted_at: null }, { id: LIST_B, user_id: B, deleted_at: null }],
    shopping_lines: [sl(A, LIST_A, "manual", "Bananas", REF.c902, 3), sl(A, LIST_A, "manual", "Greek yogurt, plain", null, 2),
      sl(A, LIST_A, "plan", "Bananas", REF.c902, 1), sl(A, LIST_A, "manual", "Bananas", REF.c902, 1, "2026-10-01T00:00:00Z", 2),
      sl(B, LIST_B, "manual", "B secret stew", null, 1)],
    user_food_prefs: [{ user_id: A, food_ref_id: REF.c901, status: "eats" }, { user_id: A, food_ref_id: REF.dal, status: "eats" },
      { user_id: B, food_ref_id: REF.bSecret, status: "eats" }, { user_id: B, food_ref_id: REF.c906, status: "avoid" }],
    food_refs: [...CATALOG.map(([id]) => ({ id: catRef(id), kind: "catalog", catalog_food_id: id, user_food_id: null })),
      { id: REF.dal, kind: "user", catalog_food_id: null, user_food_id: FOOD.dal },
      { id: REF.bSecret, kind: "user", catalog_food_id: null, user_food_id: FOOD.bSecret }],
    user_foods: [{ id: FOOD.dal, user_id: A, name: "Mom's dal", catalog_food_id: null },
      { id: FOOD.bSecret, user_id: B, name: "B secret stew", catalog_food_id: null }],
    catalog_foods: CATALOG.map(([id, source, source_id]) => ({ id, source, source_id })),
    catalog_food_revisions: CATALOG.map(([id, , , description]) => ({ id: id * 10, catalog_food_id: id, description, is_active: true })),
  };
}
const facts = (foodName: string, allergenTags: string[], status?: string): SuggestionFoodEvidence => ({
  allergenTags, allergenEvidence: { milk: { level: allergenTags.includes("milk") ? "listed" : "not_listed", labelComplete: true } },
  checkedAllergens: [], ingredientsText: null, foodName, foodBrand: null, packaged: false, policyCategories: [],
  facets: { human_food: { p: 0.99, rubricVersion: 1, judgedAt: "2026-10-01T00:00:00Z" } },
  noCook: null, onEatsList: status === "eats", onAvoidList: status === "avoid", role: null,
});
export type FixturePorts = TastePorts & { profile: PolicyProfile; evidenceCalls: string[][]; mixedInputs: MixedDishInput[] };
export function tastePorts(tables: Record<string, Row[]>): FixturePorts {
  const ports: FixturePorts = {
    profile: { avoid_allergens: [], avoid_food_ref_ids: [], banned_categories: [], conditions: [], notes: null,
      profileRules: { items: [], asOf: NOW } },
    evidenceCalls: [], reviewRequired: async () => false, policy: async () => ({ profile: ports.profile, rev: 7 }), avoid: readAvoidList,
    evidence: async (userId, items) => {
      ports.evidenceCalls.push(items.map((item) => item.foodRefId));
      const byIdentity: SuggestionEvidence["byIdentity"] = {};
      for (const { foodRefId } of items) {
        const ref = tables.food_refs.find((r) => r.id === foodRefId);
        const pref = tables.user_food_prefs.find((r) => r.user_id === userId && r.food_ref_id === foodRefId);
        const name = String(ref?.user_food_id ? tables.user_foods.find((r) => r.id === ref.user_food_id)?.name ?? ""
          : tables.catalog_food_revisions.find((r) => r.catalog_food_id === ref?.catalog_food_id)?.description ?? "");
        byIdentity[`ref:${foodRefId}`] = facts(name, /yogurt|creamy|matrixfruit/i.test(name) ? ["milk"] : [], pref?.status as string);
      }
      return { status: "ready", preferenceFlags: [], byIdentity };
    },
    mixedInputs: [{ foodDbId: "broccoli-cooked", gramsPerGram: 0.4 }, { foodDbId: "spinach-cooked", gramsPerGram: 0.05 },
      { foodDbId: "olive-oil", gramsPerGram: 0.02 }],
    mixedDishInputs: async (ids) => new Map(ids.includes(904) ? [[904, ports.mixedInputs]] : []),
  };
  return ports;
}
export function tasteDb(tables: Record<string, Row[]>): {
  client: SupabaseClient; queries: ReturnType<typeof fakeDb>["queries"]; inSizes: { table: string; size: number }[];
} {
  const fake = fakeDb(tables); const inSizes: { table: string; size: number }[] = [];
  const from = fake.client.from.bind(fake.client);
  (fake.client as unknown as { from: unknown }).from = (table: string) => {
    const b = from(table) as unknown as Record<string, (...args: unknown[]) => unknown>;
    const inner = b.in;
    b.in = (col: unknown, vals: unknown) => { inSizes.push({ table, size: (vals as unknown[]).length }); return inner(col, vals); };
    return b;
  };
  return { client: fake.client, queries: fake.queries, inSizes };
}
