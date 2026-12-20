import { beforeEach, describe, expect, it } from "vitest";
import { H_HALF_LIFE_DAYS } from "@/lib/meals/taste";
import { MAX_DEPTH, readMixedDishInputs } from "@/lib/server/mixed-dish-inputs";
import { accountTaste, type TasteResponse } from "@/lib/server/taste-admission";
import { A, NOW, REF, TODAY, catRef, day, tasteDb, tastePorts, tasteTables, type FixturePorts } from "@/tests/helpers/taste-fixture";
import type { DbRow } from "./_helpers";
let tables: Record<string, DbRow[]>;
let ports: FixturePorts;
const FOODS: [number, string, string, string][] = [
  [911, "fdc_sr_legacy", "169967", "Broccoli, cooked, boiled, drained, without salt"],
  [912, "fdc_sr_legacy", "171413", "Oil, olive, salad or cooking"], [914, "fdc_sr_legacy", "171328", "Spices, oregano, dried"],
  [913, "fdc_fndds", "2710001", "Tomato sauce"], [905, "fdc_fndds", "2709001", "Banana, raw"],
  [907, "fdc_fndds", "2705383", "Milk, human"]];
const inputs = (rev: number, rows: [number, number][]) => rows.map(([food, grams], i) =>
  ({ food_revision_id: rev, seq: i + 1, input_catalog_food_id: food, grams, source: "fndds", estimated: true }));
const read = () => accountTaste(tasteDb(tables).client, A, TODAY, ports, NOW);
const item = (body: TasteResponse, key: string) => body.items.find((r) => r.key === key);
const r4 = (v: number) => Math.round(v * 10_000) / 10_000;
beforeEach(() => {
  tables = tasteTables();
  ports = { ...tastePorts(tables), mixedDishInputs: readMixedDishInputs };
  for (const [id, source, source_id, description] of FOODS) {
    tables.catalog_foods.push({ id, source, source_id });
    tables.catalog_food_revisions.push({ id: id * 10, catalog_food_id: id, description, is_active: true });
  }
  for (const c of [905, 907, 913]) tables.food_refs.push({ id: catRef(c), kind: "catalog", catalog_food_id: c, user_food_id: null });
  tables.catalog_food_inputs = [...inputs(9040, [[911, 100], [913, 50], [901, 50]]),
    ...inputs(9130, [[912, 10], [914, 10]]), ...inputs(9050, [[902, 100]])];
});
describe("the catalog port and W4 acceptance 3", () => {
  it("expands sub-recipes, omits 0/1-input foods, stops cycles, and reads only shared catalog tables", async () => {
    expect((await readMixedDishInputs([904], tasteDb(tables).client)).get(904)).toEqual([
      { foodRefId: REF.c901, gramsPerGram: 0.25 }, { foodDbId: "broccoli-cooked", gramsPerGram: 0.5 },
      { foodDbId: "olive-oil", gramsPerGram: 0.125 }, { catalogFoodId: 914, gramsPerGram: 0.125 }]);
    expect([...(await readMixedDishInputs([905, 907], tasteDb(tables).client)).keys()]).toEqual([]);
    const db = tasteDb(tables);
    await readMixedDishInputs([904], db.client);
    expect(new Set(db.queries.map((q) => q.table)))
      .toEqual(new Set(["catalog_food_revisions", "catalog_food_inputs", "catalog_foods", "food_refs"]));
    for (const q of db.queries) expect(q.filters.some((f) => f.startsWith("in:"))).toBe(true);
    tables.catalog_food_inputs.push(...inputs(9140, [[913, 5]]));
    tables.catalog_foods.find((r) => r.id === 914)!.source = "fdc_fndds";
    const res = await readMixedDishInputs([904], tasteDb(tables).client);
    expect([res.get(904)!.reduce((s, x) => s + x.gramsPerGram, 0) > 0.9999, MAX_DEPTH >= 2]).toEqual([true, true]);
    expect(res.get(904)!.reduce((s, x) => s + x.gramsPerGram, 0)).toBeCloseTo(1, 10);
  });
  it("credits judged inputs at half weight, stops on avoid, keeps 0/1-input dishes, reverts when empty", async () => {
    const body = await read();
    expect(item(body, "u:broccoli-cooked")).toMatchObject({ days180: 2,
      h: r4(0.5 ** (15 / H_HALF_LIFE_DAYS) + 0.5 * 0.5 ** (12 / H_HALF_LIFE_DAYS)),
      provenance: expect.objectContaining({ estimated: true, sources: expect.objectContaining({ mixed_dish: 1 }) }) });
    expect(item(body, "u:chicken-breast-roasted")!.provenance.sources.mixed_dish).toBe(1);
    expect(body.items.some((r) => /lasagna|tomato sauce|oregano/i.test(r.key))).toBe(false);
    tables.user_food_prefs.push({ user_id: A, food_ref_id: REF.c904, status: "avoid" });
    expect(item(await read(), "u:broccoli-cooked")).toMatchObject({ days180: 1, provenance: { sources: { mixed_dish: 0 } } });
    tables.user_food_prefs = [];
    for (const [id, age, grams] of [[907, 3, 120], [905, 4, 118]]) {
      tables.log_entries.push({ id: `entry-w4-${id}-${age}`, user_id: A, local_date: day(age), slot: "meal-6", deleted_at: null });
      tables.log_items.push({ entry_id: `entry-w4-${id}-${age}`, food_ref_id: catRef(id), grams });
    }
    const solo = await read();
    expect(solo.items.find((r) => /milk, human/i.test(r.name)))
      .toMatchObject({ days180: 1, provenance: expect.objectContaining({ estimated: false }) });
    expect(solo.items.find((r) => r.name === "Banana, raw")!.provenance)
      .toMatchObject({ estimated: false, sources: { mixed_dish: 1 } });
    tables.catalog_food_inputs = [];
    const reverted = await read();
    expect(reverted.items.some((r) => /lasagna/i.test(r.name))).toBe(true);
    expect(item(reverted, "u:broccoli-cooked")!.provenance.sources.mixed_dish).toBe(0);
  });
});
