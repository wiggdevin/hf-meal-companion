import { describe, expect, it } from "vitest";
import { H_HALF_LIFE_DAYS, M_HALF_LIFE_DAYS, tasteProfile, type TasteResult } from "@/lib/meals/taste";
import { admitHistory } from "@/lib/server/taste-admission";
import { readTasteHistory } from "@/lib/server/taste-history";
import { A, FOOD, LIST_A, NOW, REF, TODAY, catRef, day, tasteDb, tastePorts, tasteTables, type FixturePorts }
  from "@/tests/helpers/taste-fixture";
import type { Row } from "@/tests/helpers/occasion-fake-db";
import { r4 } from "./_taste_helpers";
const KIWI = "Matrixfruit, house blend", R950 = catRef(950), AGE = 40;
const SOURCES = ["log", "recipe", "tick", "shopping", "mixed"] as const;
const STATES = ["own valid", "own Avoid", "own rule-blocked", "foreign", "missing", "malformed", "absent"] as const;
type Source = (typeof SOURCES)[number]; type State = (typeof STATES)[number];
const NONE = "00000000-0000-4000-8000-000000009999", DANGLING = "00000000-0000-4000-8000-000000003001";
const kiwi = (r: TasteResult) => r.identities.find((row) => row.key === "f:matrixfruit");
const UNREADABLE: State[] = ["foreign", "missing", "malformed"];
const BAD_REF: Record<Exclude<Source, "tick">, unknown> = { log: "not a ref!", recipe: 42, shopping: "", mixed: {} };
const BAD_TICK = [{ foodKey: "catalog:abc" }, { foodKeyInvalid: true }, { foodKey: "catalog:abc", name: "Mom's dal" },
  { foodKeyInvalid: true, name: "Mom's dal" }, { foodKey: null, name: "Mom's dal" }, { foodKey: null, name: "banana" }];
const refFields = (s: Source, st: State): Row[] => {
  const ref = s === "log" ? "food_ref_id" : "foodRefId", isTick = s === "tick";
  if (st.startsWith("own ")) return [isTick ? { foodKey: "catalog:950" } : { [ref]: R950 }];
  if (st === "foreign") return [isTick ? { foodKey: `food:${FOOD.bSecret}` } : { [ref]: REF.bSecret }];
  if (st === "missing") return isTick ? [{ foodKey: "food:00000000-0000-4000-8000-000000004001" }, { foodKey: "catalog:977" }]
    : [{ [ref]: NONE }, { [ref]: DANGLING }];
  if (st === "absent") return [s === "log" ? { [ref]: null } : isTick ? {} : { [ref]: null, foodDbId: null }];
  return isTick ? BAD_TICK : [{ [ref]: BAD_REF[s] }]; };
const variants = (s: Source, st: State) => { const rows = refFields(s, st);
  return st === "absent" || s === "log" || s === "tick" ? rows : rows.map((r) => ({ ...r, foodDbId: "banana" })); };
const setup = (st: State) => { const tables = tasteTables(), ports = tastePorts(tables);
  tables.catalog_foods.push({ id: 950, source: "fdc_branded", source_id: "0950" });
  tables.catalog_food_revisions.push({ id: 9500, catalog_food_id: 950, description: KIWI, is_active: true });
  tables.food_refs.push({ id: R950, kind: "catalog", catalog_food_id: 950, user_food_id: null },
    { id: DANGLING, kind: "user", catalog_food_id: null, user_food_id: "00000000-0000-4000-8000-000000004001" });
  if (st === "own Avoid") tables.user_food_prefs.push({ user_id: A, food_ref_id: R950, status: "avoid" });
  if (st === "own rule-blocked") ports.profile = { ...ports.profile, avoid_allergens: ["milk"] };
  return { tables, ports }; };
const addRow = (tables: Record<string, Row[]>, ports: FixturePorts, s: Source, f: Row) => {
  const d = day(AGE), stamp = { eaten_at: "2026-08-27T12:00:00Z", changed_at: "2026-08-27T12:00:00Z" };
  ({ log: () => { tables.log_entries.push({ id: "matrix-entry", user_id: A, local_date: d, slot: "meal-6", deleted_at: null });
    tables.log_items.push({ entry_id: "matrix-entry", grams: 100, ...f }); },
  recipe: () => { tables.plan_days.push({ user_id: A, local_date: d, item_overrides: {}, eaten_slots: { "meal-6": { ...stamp,
    consumed: { baseMealId: "recipe:rev-m", title: "Bowl", components: [{ name: "Bowl", qty: 1 }] } } } });
  tables.recipe_plan_selections.push({ user_id: A, local_date: d, slot_id: "meal-6", recipe_revision_id: "rev-m",
    serving_fraction: 1, ingredient_snapshot: [{ seq: 1, name: KIWI, grams: 100, ...f }] }); },
  tick: () => tables.plan_days.push({ user_id: A, local_date: d, eaten_slots: { "meal-6": stamp }, item_overrides: {
    "meal-6": { baseMealId: "gen", components: [{ name: KIWI, qty: 100, unit: "g", role: "carb", macros: {}, ...f }] } } }),
  shopping: () => tables.shopping_lines.push({ user_id: A, period_id: LIST_A, origin: "manual", name: KIWI, deleted_at: null,
    rev: 1, updated_at: `${d}T10:00:00.000Z`, identity: Object.values(f).every((v) => v === null) ? null : f }),
  mixed: () => { ports.mixedInputs = [...ports.mixedInputs, { ...f, gramsPerGram: 0.1 }]; } })[s](); };
const profile = async (tables: Record<string, Row[]>, ports: FixturePorts) => {
  const h = await readTasteHistory(tasteDb(tables).client, A, TODAY, ports.mixedDishInputs);
  const a = await admitHistory(tasteDb(tables).client, A, h, NOW, ports);
  return { result: tasteProfile({ today: TODAY, items: a.items, choices: a.choices, admitted: a.admitted }),
    repKeys: [...h.reps.keys()].sort() }; };
describe("W3 resolution matrix: 5 sources × 7 states", () => {
  it.each(SOURCES.flatMap((s) => STATES.map((st) => [s, st] as const)))("%s row, %s", async (s, st) => {
    for (const fields of variants(s, st)) {
      const b = setup(st), c = setup(st), before = await profile(b.tables, b.ports);
      addRow(c.tables, c.ports, s, fields); const after = await profile(c.tables, c.ports);
      if (st !== "own valid") expect(after.result).toEqual(before.result);
      else if (s === "shopping") {
        expect(kiwi(after.result)).toMatchObject({ q: 0.5, days180: 0 }); expect(after.result.m).toBe(before.result.m);
      } else if (s === "mixed") {
        expect(kiwi(after.result)).toMatchObject({ days180: 1, h: r4(0.25 * 0.5 ** (12 / H_HALF_LIFE_DAYS)) });
        expect(after.result.episodes).toBe(before.result.episodes);
      } else {
        expect(kiwi(after.result)).toMatchObject({ days180: 1, h: r4(0.5 * 0.5 ** (AGE / H_HALF_LIFE_DAYS)) });
        expect(after.result.episodes).toBe(before.result.episodes + 1);
        expect(after.result.m).toBeCloseTo(before.result.m + 0.5 ** (AGE / M_HALF_LIFE_DAYS), 3); }
      if (UNREADABLE.includes(st) || (st === "absent" && (s === "log" || s === "mixed")))
        expect(after.repKeys).toEqual(before.repKeys);
      else expect(after.repKeys).toContain("f:matrixfruit"); } }); });
describe("W3 resolution positive controls", () => {
  it.each([[{ foodKey: "food:spinach-raw", name: "Spinach" }, "u:spinach-raw", true], [{ name: "Mom's dal" }, "f:mom's dal", false]])(
    "tick %j counts as %s", async (fields, key, checkH) => {
      const { tables, ports } = setup("own valid"), before = await profile(tables, ports);
      addRow(tables, ports, "tick", fields); const after = await profile(tables, ports);
      const cur = after.result.identities.find((r) => r.key === key)!, was = before.result.identities.find((r) => r.key === key)!;
      expect(cur.days180).toBe(was.days180 + 1);
      if (checkH) expect(cur.h).toBe(r4(was.h + 0.5 ** (AGE / H_HALF_LIFE_DAYS)));
      else expect(cur.provenance.sources.tick).toBe(was.provenance.sources.tick + 1); }); });
