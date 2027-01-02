import { describe, expect, it } from "vitest";
import { resetTestAccount } from "@/tests/helpers/account";
import { m, makeExtra } from "@/tests/helpers/coloc/lib/_domain-helpers";
import { defaultStore, foodsFromSyncRows, migrateExtraItems } from "./store";
import type { LoggedFood } from "./types";

const AT = "2026-09-11T18:00:00.000Z";
const BASE = { version: 1, firstOpenedAt: "2026-09-01T00:00:00.000Z", settings: {}, days: {}, foods: {} };
type Mod = typeof import("./store");
type St = { saved: string, shouldThrow: boolean };
async function withStore(persisted: Record<string, unknown>, fn: (mod: Mod, st: St, init: string) => void | Promise<void>) {
  const mod = await import("./store");
  mod.__resetStoreCache();
  const init = JSON.stringify(persisted);
  const st: St = { saved: init, shouldThrow: false };
  const g = globalThis as unknown as { window?: unknown };
  g.window = { localStorage: { getItem: () => st.saved, setItem: (_k: string, v: string) => {
    if (st.shouldThrow) throw new Error("QuotaExceededError");
    st.saved = v;
  } } };
  try { await fn(mod, st, init); } finally {
    delete g.window;
    mod.__resetStoreCache();
  }
}

const legacy = makeExtra("m1", { foodId: "meal", name: "Chipotle bowl", portionLabel: "2 items", grams: 400,
  macros: m(700, 40, 80, 20), at: AT, items: [
    makeExtra("a", { foodId: "rice", name: "White rice", portionLabel: "1 cup", grams: 180, macros: m(234, 5, 51, 0), at: AT }),
    makeExtra("b", { foodId: "chicken", name: "Chicken", portionLabel: "3 oz", qty: 2, grams: 170, macros: m(280, 52, 0, 6), at: AT }),
  ] as unknown as LoggedFood["items"] });
const modern = makeExtra("e1", { foodId: "catalog:41", name: "Chicken breast", portionLabel: "140 g", qty: 140, grams: 140,
  macros: m(231, 43.4, 0, 5), at: AT, items: [{ id: "i1", foodId: "catalog:41", seq: 1, food_ref_id: "uuid-1", grams: 140, qty: 140,
    unit: "g", name: "Chicken breast", portionLabel: "140 g", macros: m(231, 43.4, 0, 5), snapshot: { protein: {
      amount: 43.4, unit: "g", basis: "per_100g", source: "fdc_sr_legacy", source_version: "2026-04", revision_id: 910,
    } } }] });

describe("store migration, food projection, and persistence", () => {
  it.each<[string, () => void]>([
    ["backfills Phase 2 fields and keeps display fields", () => {
      const { extras, changed } = migrateExtraItems([legacy]);
      const items = extras[0].items!;
      expect([changed, items.map((i) => i.seq), items[0].macros.kcal]).toEqual([true, [1, 2], 234]);
      expect(items[0]).toMatchObject({ food_ref_id: "local:rice", unit: "portion", grams: 180, name: "White rice",
        portionLabel: "1 cup", snapshot: {} });
    }],
    ["is idempotent", () => {
      const once = migrateExtraItems([legacy]);
      expect(migrateExtraItems(once.extras)).toEqual({ extras: once.extras, changed: false });
    }],
    ["leaves a Phase 2 entry alone", () => {
      const { extras, changed } = migrateExtraItems([modern]);
      expect([changed, extras[0].items![0].food_ref_id]).toEqual([false, "uuid-1"]);
    }],
    ["leaves single-food extra with no items alone", () => {
      const s = makeExtra("s", { foodId: "banana", name: "Banana", grams: 118, macros: m(105, 1, 27, 0) });
      const { extras, changed } = migrateExtraItems([s]);
      expect([changed, extras[0].items]).toEqual([false, undefined]);
    }],
    ["starts a fresh device with no bundled foods", () => expect(defaultStore().foods).toEqual({})],
    ["joins owned refs and leaves unmapped neutral", () => {
      const foods = foodsFromSyncRows(
        [{ id: "a", name: "Mapped food", per_100g: { protein: 20, carbohydrate: 10, fat_total: 5 } },
          { id: "b", name: "Neutral food", per_100g: {} }],
        [{ food_ref_id: "r1", status: "eats", role: "protein", no_cook: true, updated_at: "2026-09-20T12:00:00Z" },
          { food_ref_id: "r2", status: "avoid", role: "fat" }],
        [{ id: "r1", user_food_id: "a" }, { id: "r2", user_food_id: "other" }]);
      expect(foods.a).toMatchObject({ unit: "g", status: "eats", role: "protein", noCook: true,
        perUnit: { protein: 0.2, carbs: 0.1, fat: 0.05 } });
      expect(foods.b).toMatchObject({ status: "neutral", role: "carb" });
    }],
    ["rehydrates synced starter with role and household portion", () => {
      const t = foodsFromSyncRows([{ id: "t", name: "Tofu, firm", per_100g: { protein: 10, carbohydrate: 2, fat_total: 5 } }],
        [{ food_ref_id: "r", status: "eats" }], [{ id: "r", user_food_id: "t" }]).t;
      expect(t).toMatchObject({ status: "eats", role: "protein", unit: "oz" });
      expect(t.perUnit.protein).toBeCloseTo(2.835);
    }],
    ["says which food has a label, a brand or ingredients of its own", () => {
      const own = (over: Record<string, unknown>) => foodsFromSyncRows([{ id: "n", name: "Protein bar", per_100g: {}, ...over }], []).n.ownLabel;
      expect([{}, { kind: "custom", brand: null, ingredients_text: "", allergen_tags: [] }].map(own)).toEqual([undefined, undefined]);
      expect([{ kind: "label_scan" }, { kind: "recipe" }, { brand: "Acme" }, { ingredients_text: "Oats" }, { allergen_tags: ["egg"] }].map(own))
        .toEqual([true, true, true, true, true]);
    }],
    ["keeps authored note on a neutral food", () =>
      expect(foodsFromSyncRows([{ id: "n", name: "White rice", note: "Only a little", per_100g: {} }], []).n)
        .toMatchObject({ status: "neutral", note: "Only a little" })],
  ])("%s", (_l, run) => run());

  it.each<[string, Record<string, unknown>, (mod: Mod, st: St, init: string) => void | Promise<void>]>([
    ["keeps pending writes when setItem throws", BASE, ({ loadStore, updateDay }, st, init) => {
      loadStore();
      st.shouldThrow = true;
      updateDay("2026-09-13", { eaten: { "meal-1": "2026-09-13T08:00:00.000Z" } });
      expect([st.saved, loadStore().days["2026-09-13"]?.eaten?.["meal-1"]]).toEqual([init, "2026-09-13T08:00:00.000Z"]);
    }],
    ["keeps in-memory food projection across re-reads", BASE, async ({ loadStore, replaceFoodsFromSync }) => {
      loadStore();
      replaceFoodsFromSync(await resetTestAccount(),
        [{ id: "a", name: "Eggs", per_100g: { kcal: 155, protein: 13, carbs: 1, fat: 11 } }], []);
      expect(loadStore().foods.a).toMatchObject({ name: "Eggs" });
    }],
    ["starts with no foods despite persisted JSON", { ...BASE, foods: { a: { id: "a", name: "Eggs", role: "protein",
      unit: "g", perUnit: { protein: 13, carbs: 1, fat: 11 }, status: "eats", noCook: false } } },
    ({ loadStore }) => expect(loadStore().foods).toEqual({})],
    ["drops retired scaleWarningDismissed key (R2)", { ...BASE, scaleWarningDismissed: true }, ({ loadStore }) => {
      const s = loadStore() as unknown as Record<string, unknown>;
      expect(["scaleWarningDismissed" in s, s.firstOpenedAt]).toEqual([false, "2026-09-01T00:00:00.000Z"]);
    }],
  ])("%s", (_l, persisted, fn) => withStore(persisted, fn));
});
